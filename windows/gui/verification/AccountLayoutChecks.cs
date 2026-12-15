using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

// Constructs only its own, unshown forms. No backend, browser, network avatar or real account is used.
internal static class AccountLayoutChecks
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 1) return 2;
        string output = Path.GetFullPath(args[0]);
        Directory.CreateDirectory(output);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        List<AccountLayoutCase> cases = new List<AccountLayoutCase>();
        foreach (Size size in new[] { new Size(920, 680), new Size(1120, 820), new Size(1440, 900) })
        {
            cases.Add(RunCase(output, size, "unlinked", null));
            cases.Add(RunCase(output, size, "short", "测试少侠"));
            cases.Add(RunCase(output, size, "long", "测试少侠的影之刃零战绩 PhantomBladeZero-LongNickname-20261031"));
        }
        AccountLayoutResult result = new AccountLayoutResult
        {
            passed = cases.All(item => item.passed),
            mode = "Own-form layout at actual process DPI; 96-DPI logical client sizes converted to physical pixels; fixed normal fonts; synthetic account only",
            cases = cases.ToArray()
        };
        string json = new JavaScriptSerializer().Serialize(result);
        File.WriteAllText(Path.Combine(output, "account-layout-result.json"), json, new UTF8Encoding(false));
        Console.WriteLine(json);
        return result.passed ? 0 : 1;
    }

    internal static void AssertFits(MainForm form)
    {
        AccountLayoutCase result = new AccountLayoutCase { profileCase = "runtime" };
        using (Graphics graphics = form.CreateGraphics()) result.actualDpi = graphics.DpiX;
        List<string> failures = new List<string>();
        Inspect(form, result, failures);
        if (failures.Count > 0) throw new InvalidOperationException("Account/window layout: " + String.Join("; ", failures.ToArray()));
    }

    private static AccountLayoutCase RunCase(string output, Size requested, string profileCase, string nickname)
    {
        AccountLayoutCase result = new AccountLayoutCase { requestedWidth = requested.Width, requestedHeight = requested.Height, profileCase = profileCase };
        List<string> failures = new List<string>();
        using (MainForm form = new MainForm())
        using (Bitmap avatar = MakeAvatar())
        {
            try
            {
                // Match the product's DPI manifest and finish initial scaling before resizing.
                form.CreateControl(); IntPtr formHandle = form.Handle;
                foreach (Control control in Descendants(form)) { IntPtr handle = control.Handle; }
                form.PerformAutoScale(); LayoutTree(form);
                using (Graphics graphics = form.CreateGraphics()) result.actualDpi = graphics.DpiX;
                result.requestedPixelWidth = (int)Math.Round(requested.Width * result.actualDpi / 96F);
                result.requestedPixelHeight = (int)Math.Round(requested.Height * result.actualDpi / 96F);
                form.MinimumSize = Size.Empty;
                form.MaximumSize = new Size(6000, 6000);
                form.ClientSize = new Size(result.requestedPixelWidth, result.requestedPixelHeight);

                MethodInfo render = typeof(MainForm).GetMethod("RenderBrowserStatus", BindingFlags.Instance | BindingFlags.NonPublic);
                if (render == null) throw new InvalidOperationException("Missing browser status renderer");
                render.Invoke(form, new object[] { new BackendMessage
                {
                    state = nickname == null ? "disconnected" : "connected",
                    message = nickname == null ? "尚未关联 B站账号" : "已关联 B站账号",
                    profile = nickname == null ? null : new BrowserProfile { nickname = nickname, avatar = null }
                } });
                PictureBox picture = Find<PictureBox>(form, "profileAvatar");
                if (nickname != null) picture.Image = avatar;
                foreach (string button in new[] { "toyConnectButton", "refreshButton", "pauseButton" }) Find<Button>(form, button).Enabled = true;
                FillChoice(Find<ComboBox>(form, "accountSelector"), "Steam 存档 1");
                FillChoice(Find<ComboBox>(form, "slotSelector"), "自动（继续游戏）");
                Find<Label>(form, "summaryDeaths").Text = "111";
                Find<Label>(form, "summaryKills").Text = "8";
                Find<Label>(form, "summaryAchievements").Text = "9";
                Find<Label>(form, "summaryTime").Text = "8小时29分";
                Find<Label>(form, "statusText").Text = "自动更新中";
                Find<Label>(form, "summaryUpdated").Text = "更新于 12:34:56";
                LayoutTree(form);
                result.actualClientWidth = form.ClientSize.Width; result.actualClientHeight = form.ClientSize.Height;
                Inspect(form, result, failures);
                try { MetricLayoutChecks.AssertFits(form); result.metricsPassed = true; }
                catch (InvalidOperationException error) { failures.Add(error.Message); }
                Control layout = Find<Control>(form, "mainLayout");
                result.screenshot = String.Format("account-{0}x{1}-{2}.png", requested.Width, requested.Height, profileCase);
                using (Bitmap image = new Bitmap(layout.Width, layout.Height))
                {
                    layout.DrawToBitmap(image, new Rectangle(Point.Empty, layout.Size));
                    image.Save(Path.Combine(output, result.screenshot), ImageFormat.Png);
                }
                // Avoid leaving the shared test bitmap assigned while the form is disposed.
                picture.Image = null;
            }
            catch (Exception error) { failures.Add(error.GetType().Name + ": " + error.Message); }
        }
        result.failures = failures.ToArray(); result.passed = failures.Count == 0;
        return result;
    }

    private static void Inspect(MainForm form, AccountLayoutCase result, List<string> failures)
    {
        Control root = Find<Control>(form, "mainLayout");
        CheckContained(root, form, failures);
        foreach (Control row in root.Controls) CheckContained(row, root, failures);
        Control header = Find<Control>(form, "mainHeader");
        Control brand = Find<Control>(form, "brandHeader");
        Control identity = Find<Control>(form, "accountIdentity");
        CheckContained(brand, header, failures); CheckContained(identity, header, failures);
        if (brand.Bounds.IntersectsWith(identity.Bounds)) failures.Add("Brand and account overlap");
        foreach (Control control in brand.Controls) { CheckContained(control, brand, failures); CheckTextHeight(control as Label, failures); }
        Control[] brandChildren = brand.Controls.Cast<Control>().ToArray();
        for (int i = 0; i < brandChildren.Length; i++)
            for (int j = i + 1; j < brandChildren.Length; j++)
                if (brandChildren[i].Bounds.IntersectsWith(brandChildren[j].Bounds)) failures.Add("Brand contents overlap");
        foreach (Control control in identity.Controls) { CheckContained(control, identity, failures); CheckTextHeight(control as Label, failures); }

        PictureBox avatar = Find<PictureBox>(form, "profileAvatar");
        Label name = Find<Label>(form, "profileNickname");
        if (name.AutoSize || !name.AutoEllipsis || name.TextAlign != ContentAlignment.MiddleLeft) failures.Add("Nickname must be left aligned with single-line ellipsis");
        if (name.Text.IndexOfAny(new[] { '\r', '\n' }) >= 0) failures.Add("Test nickname is not single line");
        Rectangle imageBounds = ZoomBounds(avatar);
        Rectangle nameBounds = RelativeBounds(name, identity);
        int textLeft = nameBounds.Left + name.Padding.Left;
        result.avatarToNameGap = textLeft - imageBounds.Right;
        float scale = result.actualDpi / 96F;
        if (result.avatarToNameGap < 4 * scale || result.avatarToNameGap > 24 * scale) failures.Add("Avatar/name gap is not compact: " + result.avatarToNameGap);
        float textCentre = nameBounds.Top + name.Padding.Top + (nameBounds.Height - name.Padding.Vertical) / 2F;
        float imageCentre = imageBounds.Top + imageBounds.Height / 2F;
        result.avatarNameCentreDifference = Math.Abs(textCentre - imageCentre);
        if (result.avatarNameCentreDifference > 4 * scale) failures.Add("Avatar and nickname are not vertically aligned");
        int measuredNameWidth = TextRenderer.MeasureText(name.Text, name.Font, Size.Empty, TextFormatFlags.SingleLine | TextFormatFlags.NoPadding).Width;
        result.nicknameNeedsEllipsis = measuredNameWidth > name.ClientSize.Width - name.Padding.Horizontal;
        if (result.profileCase == "long" && !result.nicknameNeedsEllipsis) failures.Add("Long-name case did not exercise ellipsis");
        result.header = BoundsValue.From(RelativeBounds(header, root));
        result.brand = BoundsValue.From(RelativeBounds(brand, root));
        result.identity = BoundsValue.From(RelativeBounds(identity, root));
        result.avatarImage = BoundsValue.From(imageBounds);
        result.nickname = BoundsValue.From(nameBounds);

        Control selectors = Find<Control>(form, "saveSelectors");
        Control toolbar = Find<Control>(form, "syncActions");
        CheckContained(toolbar, selectors, failures);
        CheckNoOverlap(selectors.Controls.Cast<Control>().ToArray(), selectors, failures);
        foreach (string fieldName in new[] { "saveAccountField", "saveSlotField" })
        {
            Control field = Find<Control>(form, fieldName); CheckContained(field, selectors, failures);
            foreach (Control control in field.Controls)
            {
                CheckContained(control, field, failures); CheckTextHeight(control as Label, failures);
                ComboBox combo = control as ComboBox;
                if (combo != null && combo.ClientSize.Height < combo.Font.Height) failures.Add(combo.Name + " text is clipped");
            }
        }
        Button[] buttons = new[] { "toyConnectButton", "refreshButton", "pauseButton" }.Select(button => Find<Button>(form, button)).ToArray();
        foreach (Button button in buttons)
        {
            if (button.Parent != toolbar) failures.Add(button.Name + " is outside the toolbar");
            CheckContained(button, toolbar, failures);
            Size text = TextRenderer.MeasureText(button.Text, button.Font, Size.Empty, TextFormatFlags.SingleLine);
            if (text.Width > button.ClientSize.Width - 4 || text.Height > button.ClientSize.Height - 4) failures.Add(button.Name + " text is clipped");
            if (button.Top != buttons[0].Top || button.Height != buttons[0].Height) failures.Add(button.Name + " is not aligned with the other actions");
        }
        for (int i = 0; i < buttons.Length; i++)
            for (int j = i + 1; j < buttons.Length; j++)
                if (buttons[i].Bounds.IntersectsWith(buttons[j].Bounds)) failures.Add("Toolbar actions overlap");
        result.toolbar = BoundsValue.From(RelativeBounds(toolbar, root));
        result.buttons = buttons.Select(button => new AccountButtonBounds { name = button.Name, bounds = BoundsValue.From(button.Bounds) }).ToArray();

        Control sections = Find<Control>(form, "recordSections");
        foreach (Control container in sections.Controls) CheckContained(container, sections, failures);
        CheckNoOverlap(sections.Controls.Cast<Control>().ToArray(), sections, failures);
        Control bossPage = Find<Control>(form, "bossPage");
        Control equipmentPage = Find<Control>(form, "equipmentPage");
        Control progressRow = Find<Control>(form, "progressRow");
        CheckContained(progressRow, bossPage, failures);
        Label progressLabel = Find<Label>(form, "progressText"); CheckContained(progressLabel, progressRow, failures); CheckTextHeight(progressLabel, failures);
        ComboBox progressSelector = Find<ComboBox>(form, "progressSelector");
        if (progressSelector.Items.Count > 1) {
            CheckContained(progressSelector, progressRow, failures);
            if (progressLabel.Bounds.IntersectsWith(progressSelector.Bounds)) failures.Add("Progress label and selector overlap");
            if (progressSelector.ClientSize.Height < progressSelector.Font.Height) failures.Add("Progress selector text is clipped");
        }
        Control body = bossPage.Parent;
        if (equipmentPage.Parent != body || body.Parent != sections) failures.Add("Record pages have unexpected parents");
        Control[] visiblePages = body.Controls.Cast<Control>().Where(page => page.Visible).ToArray();
        // The independent harness never shows its form, so effective Visible is false for
        // every descendant; it leaves the product's initial Boss page selected.
        if (!form.Visible) visiblePages = new[] { bossPage };
        if (visiblePages.Length != 1) failures.Add("Expected exactly one visible record page");
        foreach (Control page in visiblePages) CheckContained(page, body, failures);
        result.recordSections = BoundsValue.From(RelativeBounds(sections, root));
        if (visiblePages.Length == 1)
        {
            result.visiblePageName = visiblePages[0].Name;
            result.visiblePage = BoundsValue.From(RelativeBounds(visiblePages[0], root));
        }
        foreach (string labelName in new[] { "statusText", "summaryUpdated", "toyStatusText" })
        {
            Label label = Find<Label>(form, labelName);
            CheckContained(label, label.Parent, failures); CheckTextHeight(label, failures);
        }
        LinkLabel author = Find<LinkLabel>(form, "authorLink");
        CheckContained(author, author.Parent, failures); CheckTextHeight(author, failures);
        CheckNoOverlap(author.Parent.Controls.Cast<Control>().ToArray(), author.Parent, failures);
        if (TextRenderer.MeasureText(author.Text, author.Font).Width > author.ClientSize.Width) failures.Add("Free author text is clipped");
    }

    private static Rectangle ZoomBounds(PictureBox picture)
    {
        Rectangle client = picture.ClientRectangle;
        Size image = picture.Image == null ? new Size(64, 64) : picture.Image.Size;
        float scale = Math.Min((float)client.Width / image.Width, (float)client.Height / image.Height);
        Size fitted = new Size((int)Math.Round(image.Width * scale), (int)Math.Round(image.Height * scale));
        return new Rectangle(picture.Left + (client.Width - fitted.Width) / 2, picture.Top + (client.Height - fitted.Height) / 2, fitted.Width, fitted.Height);
    }
    private static void CheckTextHeight(Label label, List<string> failures)
    {
        if (label == null) return;
        int needed = TextRenderer.MeasureText("测Ag", label.Font, Size.Empty, TextFormatFlags.SingleLine | TextFormatFlags.NoPadding).Height;
        if (needed > label.ClientSize.Height - label.Padding.Vertical) failures.Add(ControlName(label) + " text height is clipped");
    }
    private static void CheckContained(Control child, Control parent, List<string> failures)
    {
        Rectangle bounds = RelativeBounds(child, parent);
        if (!parent.ClientRectangle.Contains(bounds)) failures.Add(ControlName(child) + " exceeds " + ControlName(parent) + ": " + bounds + " / " + parent.ClientRectangle);
    }
    private static void CheckNoOverlap(Control[] controls, Control ancestor, List<string> failures)
    {
        for (int i = 0; i < controls.Length; i++)
            for (int j = i + 1; j < controls.Length; j++)
                if (RelativeBounds(controls[i], ancestor).IntersectsWith(RelativeBounds(controls[j], ancestor)))
                    failures.Add(ControlName(controls[i]) + " overlaps " + ControlName(controls[j]));
    }
    private static Bitmap MakeAvatar()
    {
        Bitmap image = new Bitmap(64, 64);
        using (Graphics graphics = Graphics.FromImage(image))
        {
            graphics.Clear(Color.FromArgb(25, 30, 33));
            using (Brush fill = new SolidBrush(Color.FromArgb(206, 179, 127))) graphics.FillEllipse(fill, 4, 4, 56, 56);
            using (Brush ink = new SolidBrush(Color.FromArgb(25, 30, 33))) { graphics.FillEllipse(ink, 25, 16, 14, 14); graphics.FillEllipse(ink, 17, 33, 30, 22); }
        }
        return image;
    }
    private static void FillChoice(ComboBox combo, string text) { combo.Items.Add(text); combo.SelectedIndex = 0; combo.Enabled = true; }
    private static void LayoutTree(Control parent) { foreach (Control child in parent.Controls) LayoutTree(child); parent.PerformLayout(); }
    private static T Find<T>(Control parent, string name) where T : Control
    {
        Control[] matches = parent.Controls.Find(name, true);
        if (matches.Length != 1 || !(matches[0] is T)) throw new InvalidOperationException("Missing control: " + name);
        return (T)matches[0];
    }
    private static IEnumerable<Control> Descendants(Control parent) { foreach (Control child in parent.Controls) { yield return child; foreach (Control nested in Descendants(child)) yield return nested; } }
    private static Rectangle RelativeBounds(Control child, Control ancestor)
    {
        Point point = Point.Empty; Control current = child;
        while (current != ancestor) { if (current == null) throw new InvalidOperationException("Unexpected control parent"); point.Offset(current.Left, current.Top); current = current.Parent; }
        return new Rectangle(point, child.Size);
    }
    private static string ControlName(Control control) { return String.IsNullOrEmpty(control.Name) ? control.GetType().Name : control.Name; }
}

internal sealed class AccountLayoutResult
{
    public bool passed { get; set; }
    public string mode { get; set; }
    public AccountLayoutCase[] cases { get; set; }
}
internal sealed class AccountLayoutCase
{
    public bool passed { get; set; }
    public string profileCase { get; set; }
    public float actualDpi { get; set; }
    public int requestedWidth { get; set; }
    public int requestedHeight { get; set; }
    public int requestedPixelWidth { get; set; }
    public int requestedPixelHeight { get; set; }
    public int actualClientWidth { get; set; }
    public int actualClientHeight { get; set; }
    public int avatarToNameGap { get; set; }
    public float avatarNameCentreDifference { get; set; }
    public bool nicknameNeedsEllipsis { get; set; }
    public bool metricsPassed { get; set; }
    public BoundsValue header { get; set; }
    public BoundsValue brand { get; set; }
    public BoundsValue identity { get; set; }
    public BoundsValue avatarImage { get; set; }
    public BoundsValue nickname { get; set; }
    public BoundsValue toolbar { get; set; }
    public AccountButtonBounds[] buttons { get; set; }
    public BoundsValue recordSections { get; set; }
    public string visiblePageName { get; set; }
    public BoundsValue visiblePage { get; set; }
    public string screenshot { get; set; }
    public string[] failures { get; set; }
}
internal sealed class AccountButtonBounds
{
    public string name { get; set; }
    public BoundsValue bounds { get; set; }
}
