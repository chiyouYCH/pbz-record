using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

// Own-form layout test only. Never shows a form or starts its Shown/backend flow.
// Font pressure is deliberately labelled separately from the process's actual DPI.
internal static class MetricLayoutChecks
{
    private static readonly string[] ValueNames = { "summaryDeaths", "summaryKills", "summaryAchievements", "summaryTime" };
    private static readonly string[] Values = { "111", "8", "9", "8小时29分" };

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 1) return 2;
        string output = Path.GetFullPath(args[0]);
        Directory.CreateDirectory(output);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        List<MetricCaseResult> cases = new List<MetricCaseResult>();
        foreach (Size size in new[] { new Size(920, 680), new Size(1120, 820) })
            foreach (float factor in new[] { 1F, 1.25F, 1.5F, 2F }) cases.Add(RunCase(output, size, factor));
        MetricCheckResult result = new MetricCheckResult
        {
            passed = cases.All(item => item.passed),
            mode = "96-DPI logical client sizes converted at actual process DPI; independent font-size pressure, without changing system DPI",
            cases = cases.ToArray()
        };
        string json = new JavaScriptSerializer().Serialize(result);
        File.WriteAllText(Path.Combine(output, "metric-layout-result.json"), json, new UTF8Encoding(false));
        Console.WriteLine(json);
        return result.passed ? 0 : 1;
    }

    internal static void AssertFits(MainForm form)
    {
        List<string> failures = Inspect(form, null);
        if (failures.Count > 0) throw new InvalidOperationException("Statistics layout: " + String.Join("; ", failures.ToArray()));
    }

    private static MetricCaseResult RunCase(string output, Size requested, float factor)
    {
        MetricCaseResult result = new MetricCaseResult { requestedWidth = requested.Width, requestedHeight = requested.Height, fontPressure = factor };
        List<Font> ownedFonts = new List<Font>();
        List<string> failures = new List<string>();
        using (MainForm form = new MainForm())
        {
            try
            {
                Control[] controls = new[] { (Control)form }.Concat(Descendants(form)).ToArray();
                // Finish handle creation and normal initial DPI scaling before requesting
                // a test size; otherwise handle creation can scale an already resized tree.
                form.CreateControl();
                IntPtr formHandle = form.Handle;
                foreach (Control control in controls) { IntPtr handle = control.Handle; }
                form.PerformAutoScale();
                LayoutTree(form);
                using (Graphics graphics = form.CreateGraphics()) { result.actualDpiX = graphics.DpiX; result.actualDpiY = graphics.DpiY; }
                result.requestedPixelWidth = (int)Math.Round(requested.Width * result.actualDpiX / 96F);
                result.requestedPixelHeight = (int)Math.Round(requested.Height * result.actualDpiY / 96F);
                form.MinimumSize = Size.Empty;
                form.MaximumSize = new Size(5000, 5000);
                form.ClientSize = new Size(result.requestedPixelWidth, result.requestedPixelHeight);
                for (int i = 0; i < ValueNames.Length; i++) Find<Label>(form, ValueNames[i]).Text = Values[i];
                LayoutTree(form);
                Font[] originalFonts = controls.Select(control => control.Font).ToArray();
                if (factor != 1F)
                {
                    form.SuspendLayout();
                    for (int i = 0; i < controls.Length; i++)
                    {
                        Font font = new Font(originalFonts[i].FontFamily, originalFonts[i].SizeInPoints * factor, originalFonts[i].Style, GraphicsUnit.Point);
                        ownedFonts.Add(font); controls[i].Font = font;
                    }
                    form.ResumeLayout(true);
                }
                LayoutTree(form);
                result.actualClientWidth = form.ClientSize.Width; result.actualClientHeight = form.ClientSize.Height;
                failures.AddRange(Inspect(form, result));
                Control layout = form.Controls[0];
                result.screenshot = String.Format("metrics-{0}x{1}-font-{2}.png", requested.Width, requested.Height, (int)Math.Round(factor * 100));
                using (Bitmap image = new Bitmap(layout.Width, layout.Height))
                {
                    layout.DrawToBitmap(image, new Rectangle(Point.Empty, layout.Size));
                    image.Save(Path.Combine(output, result.screenshot), ImageFormat.Png);
                }
            }
            catch (Exception error) { failures.Add(error.GetType().Name + ": " + error.Message); }
        }
        foreach (Font font in ownedFonts) font.Dispose();
        result.failures = failures.ToArray(); result.passed = failures.Count == 0;
        return result;
    }

    private static List<string> Inspect(MainForm form, MetricCaseResult result)
    {
        List<string> failures = new List<string>();
        TableLayoutPanel root = form.Controls[0] as TableLayoutPanel;
        if (root == null) throw new InvalidOperationException("Main layout is not a TableLayoutPanel");
        if (!form.ClientRectangle.Contains(root.Bounds)) failures.Add("Main layout exceeds client area " + RectText(root.Bounds) + " / " + RectText(form.ClientRectangle));
        Control metrics = root.GetControlFromPosition(0, 2);
        Control sections = Find<Control>(form, "recordSections");
        if (metrics == null) throw new InvalidOperationException("Statistics row is missing");
        Rectangle metricsBounds = RelativeBounds(metrics, root), sectionsBounds = RelativeBounds(sections, root);
        int[] rows = root.GetRowHeights();
        if (rows.Length < 3) throw new InvalidOperationException("Statistics row heights are unavailable");
        Rectangle row = new Rectangle(root.DisplayRectangle.Left, root.DisplayRectangle.Top + rows[0] + rows[1], root.DisplayRectangle.Width, rows[2]);
        if (!row.Contains(metricsBounds)) failures.Add("Statistics container exceeds its allocated row " + RectText(metricsBounds) + " / " + RectText(row));
        if (metricsBounds.Bottom > sectionsBounds.Top) failures.Add("Statistics bottom " + metricsBounds.Bottom + " crosses Boss section top " + sectionsBounds.Top);
        if (result != null) { result.metrics = BoundsValue.From(metricsBounds); result.allocatedRow = BoundsValue.From(row); result.bossSection = BoundsValue.From(sectionsBounds); }
        List<MetricLabelResult> labels = new List<MetricLabelResult>();
        foreach (Control card in metrics.Controls)
        {
            if (!metrics.ClientRectangle.Contains(card.Bounds)) failures.Add("Statistics card exceeds container: " + RectText(card.Bounds));
            foreach (Control child in Descendants(card))
            {
                Rectangle bounds = RelativeBounds(child, metrics);
                if (!metrics.ClientRectangle.Contains(bounds)) failures.Add(ControlName(child) + " extends outside statistics container: " + RectText(bounds));
                for (Control ancestor = child.Parent; ancestor != null && ancestor != metrics; ancestor = ancestor.Parent)
                    if (!ancestor.ClientRectangle.Contains(RelativeBounds(child, ancestor))) failures.Add(ControlName(child) + " is clipped by " + ControlName(ancestor));
                Label label = child as Label;
                if (label == null) continue;
                Size preferred = label.PreferredSize;
                if (preferred.Height > label.ClientSize.Height) failures.Add(ControlName(label) + " needs " + preferred.Height + "px, allocated " + label.ClientSize.Height + "px");
                labels.Add(new MetricLabelResult { name = label.Name, text = label.Text, preferredHeight = preferred.Height, actualHeight = label.ClientSize.Height, bounds = BoundsValue.From(bounds) });
            }
        }
        foreach (string name in ValueNames) if (!labels.Any(label => label.name == name)) failures.Add("Missing statistic label: " + name);
        if (result != null) result.labels = labels.ToArray();
        return failures;
    }

    private static void LayoutTree(Control parent)
    {
        foreach (Control child in parent.Controls) LayoutTree(child);
        parent.PerformLayout();
    }
    private static T Find<T>(Control parent, string name) where T : Control
    {
        Control[] matches = parent.Controls.Find(name, true);
        if (matches.Length != 1 || !(matches[0] is T)) throw new InvalidOperationException("Missing control: " + name);
        return (T)matches[0];
    }
    private static IEnumerable<Control> Descendants(Control parent)
    {
        foreach (Control child in parent.Controls) { yield return child; foreach (Control nested in Descendants(child)) yield return nested; }
    }
    private static Rectangle RelativeBounds(Control child, Control ancestor)
    {
        Point point = Point.Empty; Control current = child;
        while (current != ancestor) { if (current == null) throw new InvalidOperationException("Control is outside expected ancestor"); point.Offset(current.Left, current.Top); current = current.Parent; }
        return new Rectangle(point, child.Size);
    }
    private static string ControlName(Control control) { return String.IsNullOrEmpty(control.Name) ? control.GetType().Name : control.Name; }
    private static string RectText(Rectangle rectangle) { return String.Format("{0},{1} {2}x{3}", rectangle.X, rectangle.Y, rectangle.Width, rectangle.Height); }
}

internal sealed class MetricCheckResult
{
    public bool passed { get; set; }
    public string mode { get; set; }
    public MetricCaseResult[] cases { get; set; }
}
internal sealed class MetricCaseResult
{
    public bool passed { get; set; }
    public int requestedWidth { get; set; }
    public int requestedHeight { get; set; }
    public int requestedPixelWidth { get; set; }
    public int requestedPixelHeight { get; set; }
    public int actualClientWidth { get; set; }
    public int actualClientHeight { get; set; }
    public float fontPressure { get; set; }
    public float actualDpiX { get; set; }
    public float actualDpiY { get; set; }
    public BoundsValue metrics { get; set; }
    public BoundsValue allocatedRow { get; set; }
    public BoundsValue bossSection { get; set; }
    public MetricLabelResult[] labels { get; set; }
    public string screenshot { get; set; }
    public string[] failures { get; set; }
}
internal sealed class MetricLabelResult
{
    public string name { get; set; }
    public string text { get; set; }
    public int preferredHeight { get; set; }
    public int actualHeight { get; set; }
    public BoundsValue bounds { get; set; }
}
internal sealed class BoundsValue
{
    public int x { get; set; }
    public int y { get; set; }
    public int width { get; set; }
    public int height { get; set; }
    public static BoundsValue From(Rectangle rectangle) { return new BoundsValue { x = rectangle.X, y = rectangle.Y, width = rectangle.Width, height = rectangle.Height }; }
}
