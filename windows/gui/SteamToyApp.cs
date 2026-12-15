using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("影之刃零战绩助手")]
[assembly: AssemblyProduct("影之刃零战绩助手")]
[assembly: AssemblyDescription("自动读取影之刃零战绩并同步至 B站 Toy")]
[assembly: AssemblyVersion("1.1.21.0")]
[assembly: AssemblyFileVersion("1.1.21.0")]

namespace SteamToy
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            bool first;
            using (Mutex instance = new Mutex(true, "Local\\SteamToyDesktop", out first))
            {
                if (!first) { MessageBox.Show("战绩助手已经在运行，请切换到已打开的窗口。", "影之刃零战绩助手"); return; }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate { MessageBox.Show("界面遇到问题，请关闭后重新打开。存档不会被修改。", "影之刃零战绩"); };
                Application.Run(new MainForm());
            }
        }

    }

    internal static class RuntimePayload
    {
        public static string Ensure()
        {
            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("SteamToy.Payload.zip"))
            {
                if (resource == null) throw new InvalidDataException("Missing application payload");
                string hash;
                using (SHA256 sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(resource)).Replace("-", "").ToLowerInvariant();
                string parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SteamToyWorkbench", "app");
                string root = Path.Combine(parent, hash.Substring(0, 20));
                if (File.Exists(Path.Combine(root, ".complete")) && File.Exists(Path.Combine(root, "runtime", "node.exe")) &&
                    File.Exists(Path.Combine(root, "windows", "gui", "backend.mjs"))) return root;
                Directory.CreateDirectory(parent);
                string temp = root + ".extract-" + Guid.NewGuid().ToString("N");
                Directory.CreateDirectory(temp);
                try
                {
                    resource.Position = 0;
                    using (ZipArchive archive = new ZipArchive(resource, ZipArchiveMode.Read, true))
                    {
                        string allowed = Path.GetFullPath(temp) + Path.DirectorySeparatorChar;
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            string target = Path.GetFullPath(Path.Combine(temp, entry.FullName));
                            if (!target.StartsWith(allowed, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid payload path");
                            if (String.IsNullOrEmpty(entry.Name)) { Directory.CreateDirectory(target); continue; }
                            Directory.CreateDirectory(Path.GetDirectoryName(target));
                            using (Stream input = entry.Open())
                            using (FileStream output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
                        }
                    }
                    File.WriteAllText(Path.Combine(temp, ".complete"), hash, Encoding.ASCII);
                    if (Directory.Exists(root)) Directory.Delete(root, true); // This exact application-version cache only.
                    Directory.Move(temp, root);
                    return root;
                }
                finally { if (Directory.Exists(temp)) Directory.Delete(temp, true); }
            }
        }
    }

    public sealed class Choice
    {
        public string id { get; set; }
        public string label { get; set; }
        public override string ToString() { return label; }
    }
    public sealed class BossReport
    {
        public string id { get; set; }
        public string name { get; set; }
        public long? attempts { get; set; }
        public long? kills { get; set; }
        public long? bestTimeMs { get; set; }
        public VictorySnapshot[] victories { get; set; }
    }
    public sealed class VictorySnapshot
    {
        public long kill { get; set; }
        public long? attempts { get; set; }
        public long? bestTimeMs { get; set; }
        public string capturedAt { get; set; }
        public EquipmentReport equipment { get; set; }
    }
    public sealed class EquipmentSlot
    {
        public string id { get; set; }
        public long? level { get; set; }
    }
    public sealed class EquipmentReport
    {
        public EquipmentSlot[] mainWeapons { get; set; }
        public EquipmentSlot[] shadowWeapons { get; set; }
        public EquipmentSlot[] medicines { get; set; }
        public EquipmentSlot[] accessories { get; set; }
    }
    public sealed class ProgressReport
    {
        public string id { get; set; }
        public SaveReport report { get; set; }
    }
    public sealed class SaveReport
    {
        public int schemaVersion { get; set; }
        public string gameId { get; set; }
        public string source { get; set; }
        public string slot { get; set; }
        public string cycle { get; set; }
        public string difficulty { get; set; }
        public string gameVersion { get; set; }
        public string capturedAt { get; set; }
        public long? totalDeaths { get; set; }
        public long? playTimeSeconds { get; set; }
        public long? localAchievementCount { get; set; }
        public EquipmentReport equipment { get; set; }
        public BossReport[] bosses { get; set; }
        // Version 4 keeps the live progress at the root and archived progresses separate.
        public string progressId { get; set; }
        public ProgressReport[] history { get; set; }
    }
    public sealed class BrowserProfile
    {
        public string nickname { get; set; }
        public string avatar { get; set; }
    }
    public sealed class BackendMessage
    {
        public string type { get; set; }
        public string state { get; set; }
        public string message { get; set; }
        public string code { get; set; }
        public string url { get; set; }
        public BrowserProfile profile { get; set; }
        public Choice[] accounts { get; set; }
        public string selectedAccount { get; set; }
        public Choice[] slots { get; set; }
        public string selectedSlot { get; set; }
        public SaveReport report { get; set; }
        // 仅在本机传递的游戏根目录；自动查找时为 null，不进入战绩或云存档。
        public string gameDirectory { get; set; }
    }
    public sealed class Command
    {
        public string type { get; set; }
        public string id { get; set; }
        // set-game-directory 必填绝对目录，其它命令为 null。
        public string gameDirectory { get; set; }
    }

    public sealed class BossDisplay
    {
        public string id { get; set; }
        public string name { get; set; }
        public string image { get; set; }
    }
    public sealed class EquipmentDisplay
    {
        public string id { get; set; }
        public string name { get; set; }
        public string image { get; set; }
        public string kind { get; set; }
    }
    public sealed class DisplayCatalog
    {
        public BossDisplay[] bosses { get; set; }
        public EquipmentDisplay[] equipment { get; set; }
    }

    internal sealed class Surface : Panel
    {
        public Surface() { DoubleBuffered = true; BackColor = Color.FromArgb(24, 26, 28); Padding = new Padding(16, 10, 16, 10); }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen pen = new Pen(Color.FromArgb(62, 58, 48))) e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
        }
    }
    internal sealed class SectionButton : Button
    {
        private bool selected;
        public bool Selected { get { return selected; } set { selected = value; Invalidate(); } }
        public SectionButton() { FlatStyle = FlatStyle.Flat; TabStop = true; Cursor = Cursors.Hand; Size = new Size(174, 40); Margin = new Padding(0, 0, 6, 0); }
        protected override void OnPaint(PaintEventArgs e)
        {
            Color foreground = selected ? Color.FromArgb(234, 225, 205) : Color.FromArgb(165, 158, 141);
            using (Brush fill = new SolidBrush(selected ? Color.FromArgb(37, 37, 33) : Parent.BackColor)) e.Graphics.FillRectangle(fill, ClientRectangle);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, foreground, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            if (selected) using (Pen line = new Pen(Color.FromArgb(206, 179, 127), 2)) e.Graphics.DrawLine(line, 14, Height - 2, Width - 14, Height - 2);
            if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics, new Rectangle(5, 5, Width - 10, Height - 10), foreground, BackColor);
        }
    }
    public sealed class MainForm : Form
    {
        private static readonly Color Background = Color.FromArgb(14, 17, 20);
        private static readonly Color TextMain = Color.FromArgb(234, 225, 205);
        private static readonly Color Muted = Color.FromArgb(165, 158, 141);
        private static readonly Color Accent = Color.FromArgb(206, 179, 127);
        private const string AuthorUrl = "https://space.bilibili.com/435268262";
        private Label statusText, summaryDeaths, summaryKills, summaryTime, summaryAchievements, summaryUpdated, progressText, statusBadge, profileName, toyStatusText;
        private ComboBox accountSelector, slotSelector, progressSelector;
        private Button refreshButton, pauseButton, toyButton;
        private Button gameDirectoryButton;
        private TableLayoutPanel saveLocationHelp;
        private GameDirectoryDialog directoryDialog;
        private Form victoryDialog;
        private string manualGameDirectory;
        private PictureBox profileAvatar;
        private DataGridView bossGrid;
        private TableLayoutPanel equipmentPanel;
        private SaveReport latestReport, latestBundle;
        private string selectedProgressId, viewedProgressId;
        private bool renderingProgress;
        private TableLayoutPanel progressRow;
        private Panel bossPage, equipmentPage;
        private SectionButton bossSectionButton, equipmentSectionButton;
        private Process backend;
        private bool closing, renderingSelection, paused, missingGameLocation, hasValidReport;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly Dictionary<string, BossDisplay> bossCatalog = new Dictionary<string, BossDisplay>(StringComparer.Ordinal);
        private readonly Dictionary<string, EquipmentDisplay> equipmentCatalog = new Dictionary<string, EquipmentDisplay>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Image> artwork = new Dictionary<string, Image>(StringComparer.Ordinal);
        private string artworkRoot;

        public MainForm()
        {
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = "影之刃零战绩助手";
            Name = "SteamToyMainWindow";
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(1120, 820);
            MinimumSize = new Size(920, 680);
            BackColor = Background;
            ForeColor = TextMain;
            Font = new Font("Microsoft YaHei UI", 10F);
            try { Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch (ArgumentException) { }
            BuildInterface();
            ResumeLayout(true);
            PerformAutoScale();
            Rectangle workArea = Screen.PrimaryScreen.WorkingArea;
            Size available = new Size(workArea.Width - 32, workArea.Height - 32);
            MinimumSize = new Size(Math.Min(MinimumSize.Width, available.Width), Math.Min(MinimumSize.Height, available.Height));
            Size = new Size(Math.Max(MinimumSize.Width, Math.Min(Width, available.Width)), Math.Max(MinimumSize.Height, Math.Min(Height, available.Height)));
            Shown += delegate { PrepareBackend(); };
            FormClosing += delegate { StopBackend(); };
            FormClosed += delegate { foreach (Image image in artwork.Values) image.Dispose(); };
        }

        private static Label LabelText(string value, float size, Color color, FontStyle style)
        {
            return new Label { Text = value, ForeColor = color, Font = new Font("Microsoft YaHei UI", size, style), AutoSize = true, BackColor = Color.Transparent };
        }
        private static Button ActionButton(string name, string text, bool primary)
        {
            Button button = new Button { Name = name, Text = text, FlatStyle = FlatStyle.Flat, Size = new Size(112, 36),
                Margin = new Padding(10, 10, 0, 0), Cursor = Cursors.Hand, TabStop = true,
                BackColor = primary ? Accent : Color.FromArgb(30, 31, 31), ForeColor = primary ? Background : TextMain };
            button.FlatAppearance.BorderSize = primary ? 0 : 1;
            button.FlatAppearance.BorderColor = Color.FromArgb(74, 68, 56);
            return button;
        }
        private ComboBox Selector(string name)
        {
            ComboBox selector = new ComboBox { Name = name, DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(30, 31, 31), ForeColor = TextMain, Width = 210,
                Margin = new Padding(0, 2, 12, 0), Enabled = false, DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = 22 };
            selector.DrawItem += delegate(object sender, DrawItemEventArgs e)
            {
                using (Brush fill = new SolidBrush(selector.BackColor)) e.Graphics.FillRectangle(fill, e.Bounds);
                string label = e.Index >= 0 ? selector.Items[e.Index].ToString() : "等待自动识别";
                TextRenderer.DrawText(e.Graphics, label, selector.Font, e.Bounds, selector.ForeColor,
                    TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
                e.DrawFocusRectangle();
            };
            return selector;
        }
        private Control Metric(string title, string name, Color valueColor, out Label value)
        {
            TableLayoutPanel card = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 1, RowCount = 2, BackColor = Color.FromArgb(24, 26, 28), Padding = new Padding(16, 10, 16, 10), Margin = new Padding(0, 0, 12, 0) };
            card.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            card.RowStyles.Add(new RowStyle(SizeType.AutoSize)); card.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            card.Paint += delegate(object sender, PaintEventArgs e) { using (Pen pen = new Pen(Color.FromArgb(62, 58, 48))) e.Graphics.DrawRectangle(pen, 0, 0, card.Width - 1, card.Height - 1); };
            Label caption = LabelText(title, 10, Muted, FontStyle.Regular); caption.Dock = DockStyle.Fill; caption.Margin = new Padding(0, 0, 0, 2);
            value = LabelText("—", 28, valueColor, FontStyle.Bold); value.Name = name; value.Dock = DockStyle.Fill; value.Margin = Padding.Empty; value.TextAlign = ContentAlignment.MiddleLeft;
            card.Controls.Add(caption, 0, 0); card.Controls.Add(value, 0, 1); return card;
        }
        private void BuildInterface()
        {
            TableLayoutPanel root = new TableLayoutPanel { Name = "mainLayout", Dock = DockStyle.Fill, Padding = new Padding(24, 18, 24, 16), ColumnCount = 1, RowCount = 6 };
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 94));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 68));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 36));
            root.RowStyles.Add(new RowStyle(SizeType.Absolute, 28));
            Controls.Add(root);

            TableLayoutPanel header = new TableLayoutPanel { Name = "mainHeader", Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
            header.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); header.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 260));
            Panel brand = new Panel { Name = "brandHeader", Dock = DockStyle.Fill };
            PictureBox mark = new PictureBox { Size = new Size(52, 52), Location = new Point(0, 6), SizeMode = PictureBoxSizeMode.Zoom };
            if (Icon != null) mark.Image = Icon.ToBitmap();
            brand.Controls.Add(mark);
            Label title = LabelText("影之刃零战绩助手", 22, TextMain, FontStyle.Bold); title.Location = new Point(66, 2); brand.Controls.Add(title);
            Label subtitle = LabelText("自动读取存档 · 同步 B站战绩", 10, Muted, FontStyle.Regular); subtitle.Location = new Point(68, 45); brand.Controls.Add(subtitle);
            header.Controls.Add(brand, 0, 0);
            TableLayoutPanel identity = new TableLayoutPanel { Name = "accountIdentity", Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 2, Margin = Padding.Empty };
            identity.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 38)); identity.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            identity.RowStyles.Add(new RowStyle(SizeType.Absolute, 38)); identity.RowStyles.Add(new RowStyle(SizeType.Absolute, 38));
            statusBadge = LabelText("正在启动", 10, Accent, FontStyle.Regular); statusBadge.Dock = DockStyle.Fill; statusBadge.AutoSize = false; statusBadge.TextAlign = ContentAlignment.MiddleRight;
            identity.Controls.Add(statusBadge, 0, 0); identity.SetColumnSpan(statusBadge, 2);
            profileAvatar = new PictureBox { Name = "profileAvatar", Dock = DockStyle.Fill, Margin = new Padding(4), SizeMode = PictureBoxSizeMode.Zoom };
            identity.Controls.Add(profileAvatar, 0, 1);
            profileName = LabelText("尚未关联 B站账号", 9, Muted, FontStyle.Regular); profileName.Name = "profileNickname"; profileName.AutoSize = false; profileName.AutoEllipsis = true;
            profileName.Anchor = AnchorStyles.Left | AnchorStyles.Right; profileName.Height = 24; profileName.TextAlign = ContentAlignment.MiddleLeft; profileName.Padding = new Padding(8, 0, 0, 0); identity.Controls.Add(profileName, 1, 1);
            header.Controls.Add(identity, 1, 0); root.Controls.Add(header, 0, 0);

            TableLayoutPanel selectors = new TableLayoutPanel { Name = "saveSelectors", Dock = DockStyle.Fill, ColumnCount = 3, RowCount = 1, Margin = Padding.Empty };
            selectors.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            selectors.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 46)); selectors.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 54)); selectors.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 390));
            Panel accounts = new Panel { Name = "saveAccountField", Dock = DockStyle.Fill };
            Label accountCaption = LabelText("存档账号", 9, Muted, FontStyle.Regular); accountCaption.Dock = DockStyle.Top; accounts.Controls.Add(accountCaption);
            accountSelector = Selector("accountSelector"); accountSelector.Location = new Point(0, 25); accountSelector.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right; accounts.Controls.Add(accountSelector);
            accounts.Resize += delegate { accountSelector.Width = Math.Max(120, accounts.ClientSize.Width - 16); };
            accountSelector.SelectedIndexChanged += delegate { Choice choice = accountSelector.SelectedItem as Choice; if (!renderingSelection && choice != null) Send("select-account", choice.id); };
            selectors.Controls.Add(accounts, 0, 0);
            Panel slots = new Panel { Name = "saveSlotField", Dock = DockStyle.Fill };
            Label slotCaption = LabelText("游戏进度", 9, Muted, FontStyle.Regular); slotCaption.Dock = DockStyle.Top; slots.Controls.Add(slotCaption);
            slotSelector = Selector("slotSelector"); slotSelector.Location = new Point(0, 25); slotSelector.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right; slots.Controls.Add(slotSelector);
            slots.Resize += delegate { slotSelector.Width = Math.Max(120, slots.ClientSize.Width - 16); };
            slotSelector.SelectedIndexChanged += delegate { Choice choice = slotSelector.SelectedItem as Choice; if (!renderingSelection && choice != null) Send("select-slot", choice.id); };
            selectors.Controls.Add(slots, 1, 0);
            FlowLayoutPanel actions = new FlowLayoutPanel { Name = "syncActions", Dock = DockStyle.Fill, WrapContents = false, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(0, 15, 0, 0) };
            toyButton = ActionButton("toyConnectButton", "打开默认浏览器", false); toyButton.Enabled = false;
            toyButton.Click += delegate { Send("open-browser", null); };
            refreshButton = ActionButton("refreshButton", "立即读取", false); refreshButton.Enabled = false; refreshButton.Click += delegate { Send("refresh", null); };
            pauseButton = ActionButton("pauseButton", "暂停更新", false); pauseButton.Enabled = false; pauseButton.Click += delegate { Send(paused ? "resume" : "pause", null); };
            actions.Controls.Add(toyButton); actions.Controls.Add(refreshButton); actions.Controls.Add(pauseButton); selectors.Controls.Add(actions, 2, 0); root.Controls.Add(selectors, 0, 1);

            TableLayoutPanel metrics = new TableLayoutPanel { Name = "summaryMetrics", Dock = DockStyle.Fill, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, ColumnCount = 4, RowCount = 1, Margin = new Padding(0, 6, 0, 10) };
            metrics.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            for (int i = 0; i < 4; i++) metrics.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
            metrics.Controls.Add(Metric("累计身陨", "summaryDeaths", Color.FromArgb(222, 158, 135), out summaryDeaths), 0, 0);
            metrics.Controls.Add(Metric("Boss击败数", "summaryKills", TextMain, out summaryKills), 1, 0);
            metrics.Controls.Add(Metric("本地成就", "summaryAchievements", TextMain, out summaryAchievements), 2, 0);
            summaryAchievements.Font = new Font("Microsoft YaHei UI", 24F, FontStyle.Bold);
            metrics.Controls.Add(Metric("时长", "summaryTime", Accent, out summaryTime), 3, 0); summaryTime.Font = new Font("Microsoft YaHei UI", 21F, FontStyle.Bold);
            metrics.Controls[3].Margin = Padding.Empty; root.Controls.Add(metrics, 0, 2);
            // Keep the four-column row within the window when larger text changes its preferred width.
            root.SizeChanged += delegate { metrics.MaximumSize = new Size(Math.Max(1, root.ClientSize.Width - root.Padding.Horizontal), 0); };
            metrics.MaximumSize = new Size(Math.Max(1, root.ClientSize.Width - root.Padding.Horizontal), 0);

            TableLayoutPanel sections = new TableLayoutPanel { Name = "recordSections", Dock = DockStyle.Fill, Margin = Padding.Empty, ColumnCount = 1, RowCount = 2, BackColor = Background };
            sections.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            sections.RowStyles.Add(new RowStyle(SizeType.Absolute, 44)); sections.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            FlowLayoutPanel sectionButtons = new FlowLayoutPanel { Dock = DockStyle.Fill, Margin = Padding.Empty, WrapContents = false, BackColor = Background };
            bossSectionButton = new SectionButton { Name = "bossSectionButton", Text = "Boss 战绩", Selected = true, Font = Font };
            equipmentSectionButton = new SectionButton { Name = "equipmentSectionButton", Text = "当前装备", Font = Font };
            bossSectionButton.Click += delegate { SwitchSection(false); }; equipmentSectionButton.Click += delegate { SwitchSection(true); };
            sectionButtons.Controls.Add(bossSectionButton); sectionButtons.Controls.Add(equipmentSectionButton); sections.Controls.Add(sectionButtons, 0, 0);
            Panel sectionBody = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty, BackColor = Background };
            bossPage = new Panel { Name = "bossPage", Dock = DockStyle.Fill, BackColor = Background, Padding = new Padding(0, 4, 0, 0) };
            equipmentPage = new Panel { Name = "equipmentPage", Dock = DockStyle.Fill, BackColor = Background, Padding = new Padding(0, 8, 0, 0), AutoScroll = true, Visible = false };
            sectionBody.Controls.Add(equipmentPage); sectionBody.Controls.Add(bossPage); sections.Controls.Add(sectionBody, 0, 1); root.Controls.Add(sections, 0, 3);
            progressText = LabelText("等待自动识别游戏存档", 10, Muted, FontStyle.Regular); progressText.Name = "progressText"; progressText.Dock = DockStyle.Top; progressText.Height = 34; progressText.AutoSize = false; progressText.TextAlign = ContentAlignment.MiddleLeft;
            progressRow = new TableLayoutPanel { Name = "progressRow", Dock = DockStyle.Top, Height = 40, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
            progressRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); progressRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 0)); progressRow.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            progressText.Dock = DockStyle.Fill; progressText.Margin = Padding.Empty; progressRow.Controls.Add(progressText, 0, 0);
            progressSelector = Selector("progressSelector"); progressSelector.AccessibleName = "选择查看的周目"; progressSelector.Dock = DockStyle.Fill; progressSelector.Margin = new Padding(8, 3, 0, 3); progressSelector.Visible = false;
            progressSelector.SelectedIndexChanged += delegate {
                if (renderingProgress || latestBundle == null) return;
                Choice choice = progressSelector.SelectedItem as Choice;
                if (choice == null) return;
                selectedProgressId = String.IsNullOrEmpty(choice.id) ? null : choice.id;
                RenderReport(latestBundle);
            };
            progressRow.Controls.Add(progressSelector, 1, 0);
            bossGrid = new DataGridView { Name = "bossGrid", Dock = DockStyle.Fill, Margin = Padding.Empty,
                ReadOnly = true, AllowUserToAddRows = false, AllowUserToDeleteRows = false, AllowUserToResizeRows = false,
                AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill, RowHeadersVisible = false, SelectionMode = DataGridViewSelectionMode.FullRowSelect,
                MultiSelect = false, BackgroundColor = Color.FromArgb(20, 23, 26), BorderStyle = BorderStyle.None,
                CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal, ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.Single, GridColor = Color.FromArgb(49, 48, 43), EnableHeadersVisualStyles = false };
            bossGrid.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Color.FromArgb(28, 30, 31), ForeColor = Muted, Font = new Font("Microsoft YaHei UI", 9F), Padding = new Padding(8, 0, 0, 0), SelectionBackColor = Color.FromArgb(28, 30, 31) };
            bossGrid.ColumnHeadersHeight = 36; bossGrid.ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.DisableResizing;
            bossGrid.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Color.FromArgb(20, 23, 26), ForeColor = TextMain, Padding = new Padding(8, 0, 0, 0), SelectionBackColor = Color.FromArgb(49, 47, 39), SelectionForeColor = TextMain, WrapMode = DataGridViewTriState.True };
            bossGrid.AlternatingRowsDefaultCellStyle.BackColor = Color.FromArgb(24, 26, 28); bossGrid.RowTemplate.Height = 88;
            bossGrid.Columns.Add(new DataGridViewImageColumn { Name = "bossImage", HeaderText = "", Width = 94, MinimumWidth = 74, AutoSizeMode = DataGridViewAutoSizeColumnMode.None, ImageLayout = DataGridViewImageCellLayout.Zoom, DefaultCellStyle = new DataGridViewCellStyle { NullValue = null, Padding = new Padding(3) } });
            bossGrid.Columns.Add(new DataGridViewTextBoxColumn { Name = "bossName", HeaderText = "Boss", FillWeight = 38, MinimumWidth = 160, SortMode = DataGridViewColumnSortMode.NotSortable });
            bossGrid.Columns.Add(new DataGridViewTextBoxColumn { Name = "difficulty", HeaderText = "挑战难度", FillWeight = 17, MinimumWidth = 86, SortMode = DataGridViewColumnSortMode.NotSortable });
            bossGrid.Columns.Add(new DataGridViewTextBoxColumn { Name = "attempts", HeaderText = "尝试次数", FillWeight = 14, MinimumWidth = 76, SortMode = DataGridViewColumnSortMode.NotSortable });
            bossGrid.Columns.Add(new DataGridViewTextBoxColumn { Name = "kills", HeaderText = "击败次数", FillWeight = 14, MinimumWidth = 76, SortMode = DataGridViewColumnSortMode.NotSortable });
            bossGrid.Columns.Add(new DataGridViewTextBoxColumn { Name = "bestTime", HeaderText = "最佳用时", FillWeight = 17, MinimumWidth = 84, SortMode = DataGridViewColumnSortMode.NotSortable });
            bossGrid.CellDoubleClick += delegate(object sender, DataGridViewCellEventArgs e) {
                if(e.RowIndex < 0 || latestReport == null) return;
                string id = bossGrid.Rows[e.RowIndex].Tag as string;
                BossReport boss = Array.Find(latestReport.bosses, item => item.id == id);
                if(boss != null && boss.victories != null && boss.victories.Length > 0) ShowVictoryEquipment(boss);
            };
            saveLocationHelp = new TableLayoutPanel { Name = "saveLocationHelp", Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 4, Padding = new Padding(24), Margin = Padding.Empty, Visible = false };
            saveLocationHelp.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            saveLocationHelp.RowStyles.Add(new RowStyle(SizeType.AutoSize)); saveLocationHelp.RowStyles.Add(new RowStyle(SizeType.AutoSize)); saveLocationHelp.RowStyles.Add(new RowStyle(SizeType.Absolute, 48)); saveLocationHelp.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            Label missingTitle = LabelText("找不到游戏存档？", 16, TextMain, FontStyle.Bold); missingTitle.Margin = new Padding(0, 0, 0, 12); saveLocationHelp.Controls.Add(missingTitle, 0, 0);
            Label missingGuide = LabelText("先进入游戏并保存一次；仍未识别时，选择游戏目录或存档文件夹。\nSteam：管理 → 浏览本地文件；Epic：管理 → 文件夹图标。\nWeGame：打开游戏安装目录；也可选择 PBZSaveGame.sav 所在文件夹。", 10, Muted, FontStyle.Regular); missingGuide.Margin = new Padding(0, 0, 0, 12); saveLocationHelp.Controls.Add(missingGuide, 0, 1);
            gameDirectoryButton = ActionButton("gameDirectoryButton", "选择游戏目录", true); gameDirectoryButton.Size = new Size(164, 36); gameDirectoryButton.Margin = Padding.Empty; gameDirectoryButton.Enabled = false;
            gameDirectoryButton.Click += delegate { using (GameDirectoryDialog dialog = new GameDirectoryDialog(manualGameDirectory, delegate(string value) { Send("set-game-directory", null, value); }, delegate { Send("use-auto-directory", null); })) { directoryDialog = dialog; dialog.ShowDialog(this); directoryDialog = null; } };
            saveLocationHelp.Controls.Add(gameDirectoryButton, 0, 2);
            sectionBody.Controls.Add(saveLocationHelp); bossPage.Controls.Add(bossGrid); bossPage.Controls.Add(progressRow);
            equipmentPanel = new TableLayoutPanel { Name = "equipmentPanel", Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3, RowCount = 2, Margin = Padding.Empty };
            for (int i = 0; i < 3; i++) equipmentPanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 33.333F));
            equipmentPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize)); equipmentPanel.RowStyles.Add(new RowStyle(SizeType.AutoSize)); equipmentPage.Controls.Add(equipmentPanel);
            equipmentPanel.SizeChanged += delegate { equipmentPage.AutoScrollMinSize = new Size(0, equipmentPanel.Height + equipmentPage.Padding.Vertical); };
            RenderEquipment(null);

            TableLayoutPanel status = new TableLayoutPanel { Name = "footerStatus", Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = new Padding(0, 6, 0, 0) };
            status.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            status.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); status.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 240));
            statusText = LabelText("正在启动，首次打开需要几秒钟…", 9, Muted, FontStyle.Regular); statusText.Name = "statusText"; statusText.Dock = DockStyle.Fill; statusText.AutoSize = false; statusText.TextAlign = ContentAlignment.MiddleLeft; status.Controls.Add(statusText, 0, 0);
            summaryUpdated = LabelText("", 9, Muted, FontStyle.Regular); summaryUpdated.Name = "summaryUpdated"; summaryUpdated.Dock = DockStyle.Fill; summaryUpdated.AutoSize = false; summaryUpdated.TextAlign = ContentAlignment.MiddleRight; status.Controls.Add(summaryUpdated, 1, 0); root.Controls.Add(status, 0, 4);
            TableLayoutPanel cloudFooter = new TableLayoutPanel { Name = "cloudFooter", Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
            cloudFooter.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); cloudFooter.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); cloudFooter.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            toyStatusText = LabelText("云同步：尚未关联 B站账号", 9, Muted, FontStyle.Regular); toyStatusText.Name = "toyStatusText"; toyStatusText.Dock = DockStyle.Fill; toyStatusText.AutoSize = false; toyStatusText.AutoEllipsis = true; toyStatusText.TextAlign = ContentAlignment.MiddleLeft; cloudFooter.Controls.Add(toyStatusText, 0, 0);
            LinkLabel author = new LinkLabel { Name = "authorLink", Text = "免费工具 · B站作者：Hi_ChiYou", AutoSize = true, Dock = DockStyle.Fill, Font = new Font("Microsoft YaHei UI", 9F), ForeColor = Muted, BackColor = Color.Transparent, LinkColor = Accent, ActiveLinkColor = TextMain, VisitedLinkColor = Accent, TextAlign = ContentAlignment.MiddleRight, LinkBehavior = LinkBehavior.HoverUnderline, Margin = new Padding(12, 0, 3, 0), TabStop = true };
            author.Links.Add(7, author.Text.Length - 7, AuthorUrl);
            author.LinkClicked += delegate { try { Process.Start(new ProcessStartInfo(AuthorUrl) { UseShellExecute = true }); } catch { MessageBox.Show("无法打开浏览器，请检查系统默认浏览器设置。", "影之刃零战绩助手"); } };
            cloudFooter.Controls.Add(author, 1, 0); root.Controls.Add(cloudFooter, 0, 5);
        }

        private void SwitchSection(bool equipment)
        {
            bossPage.Visible = !missingGameLocation && !equipment; equipmentPage.Visible = !missingGameLocation && equipment;
            bossSectionButton.Selected = !equipment; equipmentSectionButton.Selected = equipment;
            if (missingGameLocation) saveLocationHelp.BringToFront();
            else if (equipment) equipmentPage.BringToFront(); else bossPage.BringToFront();
        }

        private void PrepareBackend()
        {
            Task.Factory.StartNew<string>(RuntimePayload.Ensure).ContinueWith(delegate(Task<string> task)
            {
                if (closing) return;
                if (task.IsFaulted) { SetStatus("error", "运行环境准备失败。请关闭后重新打开；存档未被修改。"); return; }
                try { LoadDisplayCatalog(task.Result); }
                catch { SetStatus("error", "界面资源加载失败，请重新下载完整助手。"); return; }
                StartBackend(task.Result);
            }, TaskScheduler.FromCurrentSynchronizationContext());
        }
        private void StartBackend(string root)
        {
            try
            {
                ProcessStartInfo start = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"), "\"" + Path.Combine(root, "windows", "gui", "backend.mjs") + "\"");
                start.UseShellExecute = false; start.CreateNoWindow = true; start.WindowStyle = ProcessWindowStyle.Hidden;
                start.RedirectStandardInput = true; start.RedirectStandardOutput = true; start.RedirectStandardError = true;
                start.StandardOutputEncoding = Encoding.UTF8; start.StandardErrorEncoding = Encoding.UTF8;
                start.WorkingDirectory = root;
                backend = new Process { StartInfo = start, EnableRaisingEvents = true };
                backend.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data == null || closing) return;
                    string line = e.Data;
                    OnUi(delegate { Receive(line); });
                };
                backend.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) OnUi(delegate { SetStatus("error", "读取进程遇到问题，上一份有效战绩已保留。"); });
                };
                backend.Exited += delegate { OnUi(delegate { refreshButton.Enabled = false; pauseButton.Enabled = false; toyButton.Enabled = false; gameDirectoryButton.Enabled = false; RenderBrowserStatus(new BackendMessage { state = "disconnected", message = "本机服务已停止，浏览器连接已断开。" }); SetStatus("error", "读取服务已停止，请重新打开助手。"); }); };
                backend.Start(); backend.BeginOutputReadLine(); backend.BeginErrorReadLine();
                refreshButton.Enabled = true; pauseButton.Enabled = true; toyButton.Enabled = true; gameDirectoryButton.Enabled = true;
            }
            catch { SetStatus("error", "无法启动读取服务。请关闭后重新打开；存档未被修改。"); }
        }
        private void OnUi(Action action)
        {
            if (closing || IsDisposed || !IsHandleCreated) return;
            try { BeginInvoke(action); } catch (InvalidOperationException) { }
        }
        private void Send(string type, string id, string gameDirectory = null)
        {
            if (backend == null || closing) return;
            try { backend.StandardInput.WriteLine(json.Serialize(new Command { type = type, id = id ?? "", gameDirectory = gameDirectory })); backend.StandardInput.Flush(); }
            catch { SetStatus("error", "读取服务连接已断开，请重新打开助手。"); }
        }
        private void Receive(string line)
        {
            try
            {
                BackendMessage value = json.Deserialize<BackendMessage>(line);
                if (value.type == "accounts") FillChoices(accountSelector, value.accounts, value.selectedAccount);
                else if (value.type == "slots") FillChoices(slotSelector, value.slots, value.selectedSlot);
                else if (value.type == "status") SetStatus(value.state, value.message, value.code);
                else if (value.type == "game-directory-state") manualGameDirectory = value.gameDirectory;
                else if (value.type == "game-directory-result")
                {
                    if (value.state == "error") { if (directoryDialog != null) directoryDialog.ShowError(value.message); }
                    else { manualGameDirectory = value.gameDirectory; paused = false; pauseButton.Text = "暂停更新"; if (directoryDialog != null) directoryDialog.DialogResult = DialogResult.OK; }
                }
                else if (value.type == "clear") ClearReport();
                else if (value.type == "browser-link") OpenDefaultBrowser(value.url);
                else if (value.type == "browser-status") RenderBrowserStatus(value);
                else if (value.type == "report" && value.report != null)
                {
                    FillChoices(slotSelector, value.slots, value.selectedSlot);
                    RenderReport(value.report);
                }
            }
            catch { SetStatus("error", "读取结果格式异常，上一份有效战绩已保留。"); }
        }
        private void FillChoices(ComboBox box, Choice[] choices, string selected)
        {
            if (choices == null) return;
            renderingSelection = true;
            try
            {
                box.Items.Clear(); int index = -1;
                for (int i = 0; i < choices.Length; i++) { box.Items.Add(choices[i]); if (choices[i].id == selected) index = i; }
                box.SelectedIndex = index; box.Enabled = choices.Length > 0;
                if (index < 0 && choices.Length > 1) box.Text = "请选择存档账号";
            }
            finally { renderingSelection = false; }
        }
        private void SetStatus(string state, string message, string code = null)
        {
            statusText.Text = message ?? "正在读取";
            bool unsupported = code == "PBZ_INVALID_CONTAINER" || code == "PBZ_AUTH_FAILED" || code == "PBZ_UNSUPPORTED_COMPRESSION";
            bool missing = state == "no-save" || code == "ENOENT" || code == "PBZ_GAME_DIRECTORY_INVALID" || code == "PBZ_SETTINGS_READ_FAILED" || code == "PBZ_DISCOVERY_FAILED" || (unsupported && !hasValidReport);
            missingGameLocation = missing;
            saveLocationHelp.Visible = missing; bossGrid.Visible = !missing; progressRow.Visible = !missing;
            SwitchSection(equipmentSectionButton.Selected);
            if (state == "paused") paused = true;
            else if (state == "ready") paused = false;
            pauseButton.Text = paused ? "继续更新" : "暂停更新";
            statusBadge.Text = paused ? "●  已暂停" : state == "ready" ? "●  自动更新中" : state == "error" ? "●  需要处理" : state == "no-save" ? "●  等待游戏存档" : state == "select-account" ? "●  请选择账号" : "●  正在读取";
            statusBadge.ForeColor = state == "ready" ? Color.FromArgb(137, 213, 185) : state == "error" ? Color.FromArgb(240, 150, 143) : Accent;
        }
        private void ClearReport()
        {
            hasValidReport = false;
            summaryDeaths.Text = summaryKills.Text = summaryTime.Text = summaryAchievements.Text = "—";
            summaryUpdated.Text = "";
            if (victoryDialog != null) victoryDialog.Close();
            latestReport = latestBundle = null; selectedProgressId = viewedProgressId = null;
            renderingProgress = true; try { progressSelector.Items.Clear(); progressSelector.Visible = false; progressRow.ColumnStyles[1].Width = 0; } finally { renderingProgress = false; }
            bossGrid.Rows.Clear(); progressText.Text = "等待读取所选进度";
            bossSectionButton.Text = "Boss 战绩";
            RenderEquipment(null);
        }
        private static string Number(long? value) { return value.HasValue ? value.Value.ToString("N0") : "—"; }
        private static string BestTime(long? ms)
        {
            if (!ms.HasValue) return "—";
            long seconds = ms.Value / 1000;
            return String.Format("{0}:{1:00}", seconds / 60, seconds % 60);
        }
        private static bool IsObservedDragon(string id) { return id != null && Regex.IsMatch(id, "^steamtoy_longzhu_point_[1-5]$"); }
        private string BossName(BossReport boss)
        {
            BossDisplay item;
            if (boss.id != null && bossCatalog.TryGetValue(boss.id, out item)) return item.name;
            return !String.IsNullOrEmpty(boss.name) && Regex.IsMatch(boss.name, "[\\u3400-\\u9fff]") ? boss.name : "未知 Boss";
        }
        private static string Difficulty(string value)
        {
            switch (value)
            {
                case "难度代码 1": return "入阵者";
                case "难度代码 2": return "破局者";
                case "难度代码 3": return "逆天者";
                case "难度代码 4": return "六十六天";
                case null: return "难度未知";
                default: return value.StartsWith("难度代码 ", StringComparison.Ordinal) ? "难度未识别" : value;
            }
        }
        private void LoadDisplayCatalog(string root)
        {
            artworkRoot = Path.Combine(root, "ui-assets");
            DisplayCatalog catalog = json.Deserialize<DisplayCatalog>(File.ReadAllText(Path.Combine(artworkRoot, "catalog.json"), Encoding.UTF8));
            if (catalog == null || catalog.bosses == null || catalog.equipment == null) throw new InvalidDataException("Invalid display catalog");
            foreach (BossDisplay item in catalog.bosses) bossCatalog.Add(item.id, item);
            // FName IDs are case-insensitive; the published KuYe/Kuye entries describe the same item.
            foreach (EquipmentDisplay item in catalog.equipment)
            {
                EquipmentDisplay existing;
                if (equipmentCatalog.TryGetValue(item.id, out existing))
                {
                    if (existing.name != item.name || existing.image != item.image || existing.kind != item.kind)
                        throw new InvalidDataException("Conflicting equipment ID: " + item.id);
                }
                else equipmentCatalog.Add(item.id, item);
            }
        }
        private Image Artwork(string relative)
        {
            if (String.IsNullOrEmpty(relative) || artworkRoot == null) return null;
            Image image;
            if (artwork.TryGetValue(relative, out image)) return image;
            string file = Path.GetFullPath(Path.Combine(artworkRoot, relative));
            if (!file.StartsWith(artworkRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid artwork path");
            using (Image input = Image.FromFile(file)) image = new Bitmap(input);
            artwork.Add(relative, image);
            return image;
        }
        private Control EquipmentGroup(string title, EquipmentSlot[] items, int columns, bool medicines, bool showLevel)
        {
            TableLayoutPanel group = new TableLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, ColumnCount = 1, RowCount = 2, Margin = new Padding(0, 0, 10, 14) };
            group.RowStyles.Add(new RowStyle(SizeType.Absolute, 28)); group.RowStyles.Add(new RowStyle(SizeType.Absolute, 174));
            Label caption = LabelText(title, 10, Accent, FontStyle.Bold); caption.Dock = DockStyle.Fill; group.Controls.Add(caption, 0, 0);
            TableLayoutPanel cells = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = columns, RowCount = 1, Margin = Padding.Empty };
            for (int i = 0; i < columns; i++) cells.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F / columns));
            if (items == null || items.Length == 0)
            {
                Label state = LabelText(items == null ? "未记录" : "未装备", 9, Muted, FontStyle.Regular);
                state.Dock = DockStyle.Fill; state.AutoSize = false; state.TextAlign = ContentAlignment.MiddleCenter;
                cells.Controls.Add(state, 0, 0); cells.SetColumnSpan(state, columns);
                group.Controls.Add(cells, 0, 1);
                return group;
            }
            for (int i = 0; i < items.Length; i++)
            {
                EquipmentSlot slot = items[i]; EquipmentDisplay item = null;
                bool empty = slot == null || slot.id == null;
                if (!empty) equipmentCatalog.TryGetValue(slot.id, out item);
                Surface card = new Surface { Dock = DockStyle.Fill, Padding = new Padding(6), Margin = new Padding(0, 0, i == columns - 1 ? 0 : 6, 0) };
                PictureBox image = new PictureBox { Dock = DockStyle.Top, Height = 88, SizeMode = PictureBoxSizeMode.Zoom, Image = item == null ? null : Artwork(item.image) };
                string name = slot == null ? "未记录" : empty ? "空槽" : item == null ? "未识别装备" : item.name;
                Label label = LabelText(name, 9, empty ? Muted : TextMain, FontStyle.Regular); label.Dock = DockStyle.Fill; label.AutoSize = false; label.TextAlign = ContentAlignment.MiddleCenter;
                Label detail = LabelText(medicines ? (i == 0 ? "上栏" : "下栏") : showLevel && !empty && slot.level.HasValue ? "+" + slot.level.Value.ToString() : "", 9, Accent, FontStyle.Regular); detail.Dock = DockStyle.Bottom; detail.AutoSize = false; detail.Height = 22; detail.TextAlign = ContentAlignment.MiddleCenter;
                card.Controls.Add(label); card.Controls.Add(detail); card.Controls.Add(image); cells.Controls.Add(card, i, 0);
            }
            group.Controls.Add(cells, 0, 1);
            return group;
        }
        private void RenderEquipment(EquipmentReport equipment)
        {
            Control[] old = new Control[equipmentPanel.Controls.Count]; equipmentPanel.Controls.CopyTo(old, 0); equipmentPanel.Controls.Clear();
            foreach (Control control in old) control.Dispose();
            string heading = selectedProgressId == null ? "当前装备" : "该周目装备";
            equipmentSectionButton.Text = heading;
            if (equipment == null)
            {
                Label empty = LabelText(heading + "尚未同步", 11, Muted, FontStyle.Regular); empty.Margin = new Padding(12, 20, 12, 20); equipmentPanel.Controls.Add(empty, 0, 0); equipmentPanel.SetColumnSpan(empty, 3); return;
            }
            equipmentPanel.Controls.Add(EquipmentGroup("主武器", equipment.mainWeapons, 2, false, true), 0, 0);
            equipmentPanel.Controls.Add(EquipmentGroup("影之武装", equipment.shadowWeapons, 2, false, true), 1, 0);
            equipmentPanel.Controls.Add(EquipmentGroup("药瓶", equipment.medicines, 2, true, false), 2, 0);
            Control accessories = EquipmentGroup("饰品", equipment.accessories, 6, false, false); equipmentPanel.Controls.Add(accessories, 0, 1); equipmentPanel.SetColumnSpan(accessories, 3);
            int count = 0; bool complete = true;
            foreach (EquipmentSlot[] group in new EquipmentSlot[][] { equipment.mainWeapons, equipment.shadowWeapons, equipment.medicines, equipment.accessories })
            {
                if (group == null) { complete = false; continue; }
                foreach (EquipmentSlot slot in group) { if (slot == null) complete = false; else if (slot.id != null) count++; }
            }
            equipmentSectionButton.Text = complete ? heading + " · " + count.ToString() + " 件" : heading;
        }
        private void ShowVictoryEquipment(BossReport boss)
        {
            using(Form dialog = CreateVictoryDialog(boss)) { victoryDialog = dialog; try { dialog.ShowDialog(this); } finally { victoryDialog = null; } }
        }
        private Form CreateVictoryDialog(BossReport boss)
        {
            Form dialog = new Form { Name = "victoryDialog", Text = BossName(boss) + " · 击败装备", StartPosition = FormStartPosition.CenterParent, Size = new Size(950,640), MinimumSize = new Size(760,460), BackColor = Background, ForeColor = TextMain, Font = Font, AutoScaleMode = AutoScaleMode.Dpi };
            {
                TableLayoutPanel root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 2 };
                root.RowStyles.Add(new RowStyle(SizeType.Absolute,52)); root.RowStyles.Add(new RowStyle(SizeType.Percent,100));
                ComboBox choices = new ComboBox { Name = "victoryChoices", Dock = DockStyle.Top, DropDownStyle = ComboBoxStyle.DropDownList, Font = Font };
                for(int i=boss.victories.Length-1;i>=0;i--) {
                    VictorySnapshot victory = boss.victories[i]; DateTimeOffset stamp;
                    string date = DateTimeOffset.TryParse(victory.capturedAt,out stamp) ? stamp.LocalDateTime.ToString("yyyy-MM-dd HH:mm:ss") : "";
                    choices.Items.Add("第 " + victory.kill.ToString() + " 次击败 · " + date);
                }
                Panel scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true };
                TableLayoutPanel equipment = new TableLayoutPanel { Name = "victoryEquipment", Dock = DockStyle.Top, AutoSize = true, ColumnCount = 3, RowCount = 2 };
                for(int i=0;i<3;i++)equipment.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,33.333F));
                scroll.Controls.Add(equipment); equipment.SizeChanged += delegate { scroll.AutoScrollMinSize = new Size(0,equipment.Height); };
                choices.SelectedIndexChanged += delegate {
                    if(choices.SelectedIndex<0)return;
                    while(equipment.Controls.Count>0){Control old=equipment.Controls[0];equipment.Controls.Remove(old);old.Dispose();}
                    EquipmentReport snapshot = boss.victories[boss.victories.Length-1-choices.SelectedIndex].equipment;
                    equipment.Controls.Add(EquipmentGroup("主武器",snapshot.mainWeapons,2,false,true),0,0);
                    equipment.Controls.Add(EquipmentGroup("影之武装",snapshot.shadowWeapons,2,false,true),1,0);
                    equipment.Controls.Add(EquipmentGroup("药瓶",snapshot.medicines,2,true,false),2,0);
                    Control accessories = EquipmentGroup("饰品",snapshot.accessories,6,false,false);equipment.Controls.Add(accessories,0,1);equipment.SetColumnSpan(accessories,3);
                };
                root.Controls.Add(choices,0,0);root.Controls.Add(scroll,0,1);dialog.Controls.Add(root);choices.SelectedIndex=0;return dialog;
            }
        }
        private static string ProgressLabel(SaveReport report)
        {
            return (report.cycle ?? "周目未知") + " · " + Difficulty(report.difficulty);
        }
        private static string ProgressSlotLabel(string slot)
        {
            Match match = Regex.Match(slot ?? "", "^(AutoSave|ManualSave|NightmareRun)([0-9]+)$");
            if (!match.Success) return "存档";
            string kind = match.Groups[1].Value == "NightmareRun" ? "六十六天存档" : match.Groups[1].Value == "ManualSave" ? "手动存档" : "自动存档";
            return kind + " " + (Int32.Parse(match.Groups[2].Value) + 1).ToString();
        }
        private SaveReport SelectProgress(SaveReport report)
        {
            latestBundle = report;
            List<ProgressReport> entries = new List<ProgressReport>();
            entries.Add(new ProgressReport { id = "", report = report });
            if (report.schemaVersion == 4 && report.history != null)
                foreach (ProgressReport saved in report.history) entries.Add(saved);
            if (selectedProgressId == report.progressId || !entries.Exists(item => item.id == selectedProgressId)) selectedProgressId = null;
            renderingProgress = true;
            try
            {
                progressSelector.Items.Clear(); int selected = 0;
                for (int i = 0; i < entries.Count; i++)
                {
                    ProgressReport entry = entries[i]; string label = ProgressLabel(entry.report);
                    if (entries.FindAll(item => ProgressLabel(item.report) == label).Count > 1) label += " · " + ProgressSlotLabel(entry.report.slot);
                    if (i == 0) label += " · 当前";
                    progressSelector.Items.Add(new Choice { id = entry.id, label = label });
                    if (entry.id == selectedProgressId) selected = i;
                }
                progressSelector.SelectedIndex = selected; progressSelector.Enabled = entries.Count > 1;
                progressSelector.Visible = entries.Count > 1;
                using (Graphics graphics = CreateGraphics()) progressRow.ColumnStyles[1].Width = entries.Count > 1 ? 340 * graphics.DpiX / 96F : 0;
                return entries[selected].report;
            }
            finally { renderingProgress = false; }
        }
        private void RenderReport(SaveReport report)
        {
            report = SelectProgress(report);
            string nextViewedId = selectedProgressId ?? latestBundle.progressId;
            if (victoryDialog != null && latestReport != null && (viewedProgressId != nextViewedId || latestReport.slot != report.slot || latestReport.cycle != report.cycle || latestReport.difficulty != report.difficulty)) victoryDialog.Close();
            viewedProgressId = nextViewedId;
            hasValidReport = true;
            latestReport = report;
            summaryDeaths.Text = Number(report.totalDeaths);
            BossReport[] bosses = report.bosses ?? new BossReport[0];
            bool hasDragonTotal = Array.Exists(bosses, boss => boss.id == "BP_Monster_MoTian_LongZhu_01");
            long killed = 0; foreach (BossReport boss in bosses) if (boss.kills.GetValueOrDefault() > 0 && (!hasDragonTotal || !IsObservedDragon(boss.id))) killed++;
            summaryKills.Text = killed.ToString();
            summaryAchievements.Text = report.schemaVersion == 1 ? "未同步" : Number(report.localAchievementCount);
            summaryTime.Text = report.playTimeSeconds.HasValue ? String.Format("{0}小时{1:00}分", report.playTimeSeconds.Value / 3600, report.playTimeSeconds.Value % 3600 / 60) : "—";
            DateTimeOffset captured;
            summaryUpdated.Text = DateTimeOffset.TryParse(report.capturedAt, out captured) ? "更新于 " + captured.LocalDateTime.ToString("HH:mm:ss") : "";
            progressText.Text = (report.cycle ?? "周目未知") + " · " + Difficulty(report.difficulty);
            string selectedId = bossGrid.CurrentRow == null ? null : bossGrid.CurrentRow.Tag as string;
            bossGrid.Rows.Clear();
            for (int i = bosses.Length - 1; i >= 0; i--)
            {
                BossReport boss = bosses[i]; BossDisplay item = null;
                if (boss.id != null) bossCatalog.TryGetValue(boss.id, out item);
                int index = bossGrid.Rows.Add(item == null ? null : Artwork(item.image), BossName(boss) + (boss.victories != null && boss.victories.Length > 0 ? "\n击败装备 · " + boss.victories.Length.ToString() + " 次记录" : "") + (IsObservedDragon(boss.id) ? "\n需保持助手运行" : ""), Difficulty(report.difficulty), boss.attempts.HasValue ? Number(boss.attempts) : "", boss.kills.HasValue ? Number(boss.kills) : "", boss.bestTimeMs.HasValue ? BestTime(boss.bestTimeMs) : "");
                bossGrid.Rows[index].Tag = boss.id; bossGrid.Rows[index].Cells["bossName"].ToolTipText = IsObservedDragon(boss.id) ? "选择“自动（继续游戏）”，挑战时保持助手运行，才会记录分地区战绩。" : BossName(boss);
                if(boss.victories != null && boss.victories.Length > 0) bossGrid.Rows[index].Cells["bossName"].ToolTipText += "\n双击查看每次击败时的装备。";
                if (boss.id == selectedId) bossGrid.Rows[index].Selected = true;
            }
            bossSectionButton.Text = "Boss 战绩 · " + bosses.Length.ToString() + " 项";
            if (selectedId == null) bossGrid.ClearSelection();
            RenderEquipment(report.equipment);
        }
        private void StopBackend()
        {
            closing = true;
            if (backend == null) return;
            try
            {
                if (!backend.HasExited)
                {
                    backend.StandardInput.WriteLine("{\"type\":\"shutdown\"}"); backend.StandardInput.Close();
                    if (!backend.WaitForExit(1600)) backend.Kill();
                    backend.WaitForExit(1200);
                }
            }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
            finally { backend.Dispose(); }
        }

        private static bool IsPermittedBrowserUrl(string value)
        {
            Uri target;
            return Uri.TryCreate(value, UriKind.Absolute, out target) &&
                target.Scheme == Uri.UriSchemeHttp && target.Port >= 1024 && target.Port <= 65535 &&
                String.IsNullOrEmpty(target.UserInfo) && String.IsNullOrEmpty(target.Query) &&
                target.Host == "127.0.0.1" && target.AbsolutePath == "/connect/" &&
                Regex.IsMatch(target.Fragment, "^#[A-Za-z0-9_-]{43}$", RegexOptions.CultureInvariant);
        }

        private void OpenDefaultBrowser(string value)
        {
            if (!IsPermittedBrowserUrl(value))
            {
                toyStatusText.Text = "云同步：浏览器连接地址未通过校验，未打开。";
                return;
            }
            try
            {
                Process.Start(new ProcessStartInfo(new Uri(value).AbsoluteUri) { UseShellExecute = true });
            }
            catch { toyStatusText.Text = "云同步：无法打开系统默认浏览器，请检查默认浏览器设置后重试。"; }
        }

        private sealed class GameDirectoryDialog : Form
        {
            private readonly TextBox directoryPath;
            private readonly Label feedback;
            private readonly Button confirm, automatic, browse;
            private bool busy;

            public GameDirectoryDialog(string currentDirectory, Action<string> useDirectory, Action useAutomatic)
            {
                SuspendLayout();
                Name = "gameDirectoryDialog"; Text = "选择游戏目录"; ClientSize = new Size(680, 460);
                AutoScaleDimensions = new SizeF(96F, 96F); AutoScaleMode = AutoScaleMode.Dpi;
                Font = new Font("Microsoft YaHei UI", 10F); BackColor = Background; ForeColor = TextMain;
                FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
                StartPosition = FormStartPosition.CenterParent; ShowInTaskbar = false; ShowIcon = false;
                TableLayoutPanel layout = new TableLayoutPanel { Name = "directoryDialogLayout", Dock = DockStyle.Fill, Padding = new Padding(24), ColumnCount = 1, RowCount = 6 };
                layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
                layout.RowStyles.Add(new RowStyle(SizeType.AutoSize)); layout.RowStyles.Add(new RowStyle(SizeType.AutoSize)); layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
                layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 36)); layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
                Controls.Add(layout);
                Label title = LabelText("找到游戏或存档文件夹", 15, TextMain, FontStyle.Bold); title.Margin = new Padding(0, 0, 0, 14); layout.Controls.Add(title, 0, 0);
                Label guide = LabelText("Steam：库 → 右键游戏 → 管理 → 浏览本地文件。\nEpic：游戏库 → 游戏旁的“…” → 管理 → 文件夹图标。\nWeGame：在客户端打开游戏安装目录。\n复制文件夹路径并粘贴；也可选择 PBZSaveGame.sav 所在文件夹。", 10, Muted, FontStyle.Regular); guide.Margin = new Padding(0, 0, 0, 18); layout.Controls.Add(guide, 0, 1);
                Label caption = LabelText("游戏或存档文件夹", 10, TextMain, FontStyle.Regular); caption.Margin = new Padding(0, 0, 0, 8); layout.Controls.Add(caption, 0, 2);
                TableLayoutPanel input = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
                input.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); input.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 96)); input.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
                directoryPath = new TextBox { Name = "directoryPath", Text = currentDirectory ?? "", MaxLength = 800, AutoSize = false, Dock = DockStyle.Fill, BackColor = Color.FromArgb(30, 31, 31), ForeColor = TextMain, BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(0, 0, 10, 0) };
                input.Controls.Add(directoryPath, 0, 0);
                browse = ActionButton("browseDirectoryButton", "浏览…", false); browse.Dock = DockStyle.Fill; browse.Margin = Padding.Empty; input.Controls.Add(browse, 1, 0); layout.Controls.Add(input, 0, 3);
                feedback = LabelText("选择后，游戏保存时会自动更新，无需反复导入。", 9, Muted, FontStyle.Regular); feedback.Name = "directoryFeedback"; feedback.AutoSize = false; feedback.Dock = DockStyle.Fill; feedback.Margin = new Padding(0, 12, 0, 8); layout.Controls.Add(feedback, 0, 4);
                FlowLayoutPanel actions = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft, WrapContents = false, Margin = Padding.Empty };
                confirm = ActionButton("confirmDirectoryButton", "确认并自动读取", true); confirm.Width = 144; confirm.Margin = new Padding(8, 4, 0, 0);
                Button cancel = ActionButton("cancelDirectoryButton", "取消", false); cancel.Width = 88; cancel.Margin = new Padding(8, 4, 0, 0); cancel.DialogResult = DialogResult.Cancel;
                automatic = ActionButton("automaticDirectoryButton", "恢复自动查找", false); automatic.Width = 136; automatic.Margin = new Padding(8, 4, 0, 0);
                actions.Controls.Add(confirm); actions.Controls.Add(cancel); actions.Controls.Add(automatic); layout.Controls.Add(actions, 0, 5);
                confirm.Enabled = !String.IsNullOrWhiteSpace(directoryPath.Text);
                directoryPath.TextChanged += delegate { confirm.Enabled = !busy && !String.IsNullOrWhiteSpace(directoryPath.Text); };
                confirm.Click += delegate { SetBusy(true); useDirectory(directoryPath.Text); };
                automatic.Click += delegate { SetBusy(true); useAutomatic(); };
                browse.Click += delegate
                {
                    using (FolderBrowserDialog picker = new FolderBrowserDialog { Description = "选择《影之刃零》游戏目录或包含 PBZSaveGame.sav 的存档文件夹", ShowNewFolderButton = false })
                    {
                        string selected = directoryPath.Text.Trim().Trim('"');
                        if (Directory.Exists(selected)) picker.SelectedPath = selected;
                        if (picker.ShowDialog(this) == DialogResult.OK) directoryPath.Text = picker.SelectedPath;
                    }
                };
                AcceptButton = confirm; CancelButton = cancel;
                Shown += delegate { directoryPath.Focus(); directoryPath.SelectAll(); };
                ResumeLayout(true); PerformAutoScale();
            }

            private void SetBusy(bool value)
            {
                busy = value; directoryPath.Enabled = browse.Enabled = automatic.Enabled = !value;
                confirm.Enabled = !value && !String.IsNullOrWhiteSpace(directoryPath.Text);
                feedback.ForeColor = Muted; feedback.Text = value ? "正在检查游戏目录…" : "选择后，游戏保存时会自动更新，无需反复导入。";
            }
            public void ShowError(string message) { SetBusy(false); feedback.ForeColor = Color.FromArgb(240, 150, 143); feedback.Text = message; }
        }

        private void RenderBrowserStatus(BackendMessage value)
        {
            toyStatusText.Text = "云同步：" + (value.message ?? "等待浏览器连接");
            if (value.profile == null || String.IsNullOrEmpty(value.profile.nickname))
            {
                profileName.Text = "尚未关联 B站账号";
                profileAvatar.ImageLocation = null;
                profileAvatar.Image = null;
                return;
            }
            profileName.Text = value.profile.nickname;
            Uri avatar;
            if (!Uri.TryCreate(value.profile.avatar, UriKind.Absolute, out avatar) ||
                avatar.Scheme != Uri.UriSchemeHttps || !avatar.IsDefaultPort || !String.IsNullOrEmpty(avatar.UserInfo))
            {
                profileAvatar.ImageLocation = null;
                profileAvatar.Image = null;
            }
            else if (profileAvatar.ImageLocation != avatar.AbsoluteUri)
            {
                profileAvatar.ImageLocation = avatar.AbsoluteUri;
                profileAvatar.LoadAsync();
            }
        }
    }
}
