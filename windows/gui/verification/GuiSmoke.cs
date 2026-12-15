using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

internal sealed class ExpectedBoss
{
    public string id { get; set; }
    public long? attempts { get; set; }
    public long? kills { get; set; }
    public long? bestTimeMs { get; set; }
    public VictorySnapshot[] victories { get; set; }
}

internal sealed class ExpectedProgress
{
    public string id { get; set; }
    public ExpectedReport report { get; set; }
}

internal sealed class ExpectedReport
{
    public int schemaVersion { get; set; }
    public long? totalDeaths { get; set; }
    public long? playTimeSeconds { get; set; }
    public long? localAchievementCount { get; set; }
    public EquipmentReport equipment { get; set; }
    public ExpectedBoss[] bosses { get; set; }
    public ExpectedProgress[] history { get; set; }
}

internal sealed class SmokeResult
{
    public bool passed { get; set; }
    public bool actualReportMatched { get; set; }
    public bool pausePassed { get; set; }
    public bool resumePassed { get; set; }
    public bool refreshPassed { get; set; }
    public bool screenshotSaved { get; set; }
    public string deathsText { get; set; }
    public string killsText { get; set; }
    public string timeText { get; set; }
    public string updatedText { get; set; }
    public int bossRows { get; set; }
    public bool bossValuesMatched { get; set; }
    public bool bossNamesMatched { get; set; }
    public bool bossImagesPresent { get; set; }
    public bool reverseOrderMatched { get; set; }
    public bool equipmentNamesMatched { get; set; }
    public bool achievementMatched { get; set; }
    public int layoutScreenshotCount { get; set; }
    public bool equipmentScrollPassed { get; set; }
    public bool initialWindowFits { get; set; }
    public bool metricLayoutPassed { get; set; }
    public bool automaticLocationEntryHidden { get; set; }
    public float actualDpi { get; set; }
    public int sessionId { get; set; }
    public int accountItemCount { get; set; }
    public string accountSelectedLabel { get; set; }
    public int slotItemCount { get; set; }
    public string slotSelectedLabel { get; set; }
    public int elapsedMs { get; set; }
    public string errorCode { get; set; }
}

internal static class GuiSmoke
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly Stopwatch Elapsed = Stopwatch.StartNew();
    private static readonly SmokeResult Result = new SmokeResult();
    private static MainForm form;
    private static Timer timer;
    private static string reportFile;
    private static string outputDirectory;
    private static DisplayCatalog catalog;
    private static int stage;
    private static long stageStarted;

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 3) return 2;
        reportFile = args[0];
        outputDirectory = args[1];
        Directory.CreateDirectory(outputDirectory);
        catalog = Json.Deserialize<DisplayCatalog>(File.ReadAllText(args[2], Encoding.UTF8));
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e)
            {
                Fail("UI_THREAD_EXCEPTION", e.Exception);
            };
            form = new MainForm();
            timer = new Timer();
            timer.Interval = 120;
            timer.Tick += Tick;
            form.Shown += delegate { timer.Start(); };
            Application.Run(form);
        }
        catch (Exception error)
        {
            Result.errorCode = "HARNESS_EXCEPTION";
            File.WriteAllText(Path.Combine(outputDirectory, "failure.private.txt"), error.ToString(), new UTF8Encoding(false));
        }
        finally
        {
            if (timer != null) { timer.Stop(); timer.Dispose(); }
            if (form != null) form.Dispose();
            Result.elapsedMs = (int)Elapsed.ElapsedMilliseconds;
            File.WriteAllText(Path.Combine(outputDirectory, "result.json"), Json.Serialize(Result), new UTF8Encoding(false));
        }
        return Result.passed ? 0 : 1;
    }

    private static T Find<T>(string name) where T : Control
    {
        Control[] controls = form.Controls.Find(name, true);
        if (controls.Length != 1 || !(controls[0] is T)) throw new InvalidOperationException("Required control missing: " + name);
        return (T)controls[0];
    }

    private static bool ReportMatches()
    {
        if (!File.Exists(reportFile)) return false;
        ExpectedReport expected;
        try { expected = Json.Deserialize<ExpectedReport>(File.ReadAllText(reportFile, Encoding.UTF8)); }
        catch (IOException) { return false; }
        if (expected == null || expected.bosses == null || expected.bosses.Length == 0) return false;
        Label deaths = Find<Label>("summaryDeaths");
        Label kills = Find<Label>("summaryKills");
        DataGridView grid = Find<DataGridView>("bossGrid");
        int actualRows = grid.Rows.Cast<DataGridViewRow>().Count(row => !row.IsNewRow);
        string expectedDeaths = expected.totalDeaths.HasValue ? expected.totalDeaths.Value.ToString("N0") : "—";
        bool hasDragonTotal = expected.bosses.Any(boss => boss.id == "BP_Monster_MoTian_LongZhu_01");
        string expectedKills = expected.bosses.Count(boss => boss.kills.HasValue && boss.kills.Value > 0 && (!hasDragonTotal || !Regex.IsMatch(boss.id, "^steamtoy_longzhu_point_[1-5]$"))).ToString();
        if (deaths.Text.Trim() != expectedDeaths || kills.Text.Trim() != expectedKills || actualRows != expected.bosses.Length) return false;
        if (expected.schemaVersion == 4) {
            ComboBox progress = Find<ComboBox>("progressSelector");
            if (progress.SelectedIndex != 0 || progress.Items.Count != 1 + (expected.history == null ? 0 : expected.history.Length) || !progress.Items[0].ToString().Contains("当前")) return false;
        }
        ComboBox account = Find<ComboBox>("accountSelector");
        ComboBox slot = Find<ComboBox>("slotSelector");
        if (account.SelectedItem == null || slot.SelectedItem == null ||
            String.IsNullOrWhiteSpace(account.SelectedItem.ToString()) ||
            String.IsNullOrWhiteSpace(slot.SelectedItem.ToString())) return false;
        foreach (DataGridViewRow row in grid.Rows)
        {
            if (row.IsNewRow) continue;
            string id = row.Tag as string;
            ExpectedBoss boss = expected.bosses.SingleOrDefault(value => value.id == id);
            if (boss == null) return false;
            BossDisplay item = catalog.bosses.SingleOrDefault(value => value.id == id);
            if (item == null || Convert.ToString(row.Cells["bossName"].FormattedValue) != item.name + (boss.victories != null && boss.victories.Length > 0 ? "\n击败装备 · " + boss.victories.Length.ToString() + " 次记录" : "") + (Regex.IsMatch(id, "^steamtoy_longzhu_point_[1-5]$") ? "\n需保持助手运行" : "") || row.Cells["bossImage"].Value == null) return false;
            string expectedAttempts = boss.attempts.HasValue ? boss.attempts.Value.ToString("N0") : "";
            string expectedBossKills = boss.kills.HasValue ? boss.kills.Value.ToString("N0") : "";
            string expectedBest = "";
            if (boss.bestTimeMs.HasValue)
            {
                long ms = boss.bestTimeMs.Value;
                long seconds = ms / 1000;
                expectedBest = String.Format("{0}:{1:00}", seconds / 60, seconds % 60);
            }
            if (Convert.ToString(row.Cells["attempts"].FormattedValue) != expectedAttempts ||
                Convert.ToString(row.Cells["kills"].FormattedValue) != expectedBossKills ||
                Convert.ToString(row.Cells["bestTime"].FormattedValue) != expectedBest) return false;
        }
        if (!grid.Rows.Cast<DataGridViewRow>().Select(row => row.Tag as string).SequenceEqual(expected.bosses.Reverse().Select(boss => boss.id))) return false;
        string achievement = expected.schemaVersion == 1 ? "未同步" : expected.localAchievementCount.HasValue ? expected.localAchievementCount.Value.ToString("N0") : "—";
        if (Find<Label>("summaryAchievements").Text != achievement) return false;
        string[] equipmentNames = Descendants(Find<TableLayoutPanel>("equipmentPanel")).OfType<Label>().Select(label => label.Text).ToArray();
        if (expected.equipment != null)
        {
            foreach (EquipmentSlot[] group in new EquipmentSlot[][] { expected.equipment.mainWeapons, expected.equipment.shadowWeapons, expected.equipment.medicines, expected.equipment.accessories })
                foreach (EquipmentSlot equipped in group)
                {
                    bool empty = equipped == null || equipped.id == null;
                    // 原生存档存在 NiTouche/NiTouChe 等大小写差异；与正式界面的查找规则一致。
                    EquipmentDisplay item = empty ? null : catalog.equipment.FirstOrDefault(value => String.Equals(value.id, equipped.id, StringComparison.OrdinalIgnoreCase));
                    if (!equipmentNames.Contains(empty ? "空槽" : item == null ? "未识别装备" : item.name)) return false;
                }
        }
        Result.bossNamesMatched = Result.bossImagesPresent = Result.reverseOrderMatched = Result.equipmentNamesMatched = Result.achievementMatched = true;
        string actualTime = Find<Label>("summaryTime").Text.Replace(" ", "").Trim();
        if (expected.playTimeSeconds.HasValue)
        {
            long seconds = expected.playTimeSeconds.Value;
            string expectedTime = (seconds / 3600).ToString() + "小时" + ((seconds % 3600) / 60).ToString("00") + "分";
            if (actualTime != expectedTime) return false;
        }
        Result.deathsText = deaths.Text;
        Result.killsText = kills.Text;
        Result.timeText = Find<Label>("summaryTime").Text;
        Result.updatedText = Find<Label>("summaryUpdated").Text;
        Result.bossRows = actualRows;
        Result.bossValuesMatched = true;
        Result.accountItemCount = account.Items.Count;
        Result.accountSelectedLabel = account.SelectedItem.ToString();
        Result.slotItemCount = slot.Items.Count;
        Result.slotSelectedLabel = slot.SelectedItem.ToString();
        return true;
    }

    private static System.Collections.Generic.IEnumerable<Control> Descendants(Control parent)
    {
        foreach (Control child in parent.Controls) { yield return child; foreach (Control nested in Descendants(child)) yield return nested; }
    }

    private static void CaptureLayouts()
    {
        form.MaximumSize = new Size(5000, 5000);
        float scale;
        using (Graphics graphics = form.CreateGraphics()) scale = graphics.DpiX / 96F;
        Size[] sizes = { new Size(1120, 820), new Size(920, 680), new Size(1440, 900) };
        foreach (Size size in sizes)
        {
            form.ClientSize = new Size((int)Math.Ceiling(size.Width * scale), (int)Math.Ceiling(size.Height * scale));
            for (int section = 0; section < 2; section++)
            {
                Find<Button>(section == 0 ? "bossSectionButton" : "equipmentSectionButton").PerformClick(); form.PerformLayout(); form.Refresh(); Application.DoEvents();
                MetricLayoutChecks.AssertFits(form); AccountLayoutChecks.AssertFits(form);
                Control layout = form.Controls[0];
                using (Bitmap image = new Bitmap(layout.Width, layout.Height))
                {
                    layout.DrawToBitmap(image, new Rectangle(Point.Empty, layout.Size));
                    image.Save(Path.Combine(outputDirectory, (section == 0 ? "boss-" : "equipment-") + size.Width + "x" + size.Height + ".png"), ImageFormat.Png);
                }
                Result.layoutScreenshotCount++;
                if (section == 1 && size.Width == 920)
                {
                    Panel page = Find<Panel>("equipmentPage");
                    if (!page.VerticalScroll.Visible || page.DisplayRectangle.Height <= page.ClientSize.Height) throw new InvalidOperationException("Small equipment page is not scrollable");
                    Control last = Find<TableLayoutPanel>("equipmentPanel").Controls.Cast<Control>().Last();
                    page.ScrollControlIntoView(last); Application.DoEvents();
                    if (page.AutoScrollPosition.Y >= 0) throw new InvalidOperationException("Equipment page did not scroll to accessories");
                    using (Bitmap image = new Bitmap(form.Width, form.Height)) { form.DrawToBitmap(image, new Rectangle(Point.Empty, form.Size)); image.Save(Path.Combine(outputDirectory, "equipment-920x680-scrolled.png"), ImageFormat.Png); }
                    Result.equipmentScrollPassed = true;
                    page.AutoScrollPosition = Point.Empty;
                }
            }
        }
        Find<Button>("bossSectionButton").PerformClick();
    }

    private static void Tick(object sender, EventArgs args)
    {
        try
        {
            if (Elapsed.ElapsedMilliseconds > 20000) { Fail("UI_SMOKE_TIMEOUT", null); return; }
            Label status = Find<Label>("statusText");
            Button pause = Find<Button>("pauseButton");
            if (stage == 0)
            {
                Find<ComboBox>("accountSelector");
                Find<ComboBox>("slotSelector");
                if (Find<Label>("summaryDeaths").Text.Trim() == "—" || !ReportMatches()) return;
                Result.actualReportMatched = true;
                Result.automaticLocationEntryHidden = !Find<Button>("gameDirectoryButton").Visible;
                if (!Result.automaticLocationEntryHidden) throw new InvalidOperationException("Manual location entry must stay hidden when automatic discovery succeeds");
                MetricLayoutChecks.AssertFits(form); AccountLayoutChecks.AssertFits(form);
                Result.metricLayoutPassed = true;
                using (Graphics graphics = form.CreateGraphics()) Result.actualDpi = graphics.DpiX;
                Result.sessionId = Process.GetCurrentProcess().SessionId;
                Result.initialWindowFits = form.Width <= Screen.PrimaryScreen.WorkingArea.Width && form.Height <= Screen.PrimaryScreen.WorkingArea.Height;
                if (!Result.initialWindowFits) throw new InvalidOperationException("Initial window exceeds working area");
                pause.PerformClick();
                stage = 1;
            }
            else if (stage == 1)
            {
                if (!status.Text.Contains("暂停")) return;
                Result.pausePassed = true;
                pause.PerformClick();
                stage = 2;
            }
            else if (stage == 2)
            {
                if (status.Text.Contains("暂停") || !status.Text.Contains("自动更新")) return;
                Result.resumePassed = true;
                Button refresh = Find<Button>("refreshButton");
                if (!refresh.Enabled) return;
                refresh.PerformClick();
                stageStarted = Elapsed.ElapsedMilliseconds;
                stage = 3;
            }
            else if (stage == 3)
            {
                if (Elapsed.ElapsedMilliseconds - stageStarted < 1000 || !status.Text.Contains("自动更新") || !ReportMatches()) return;
                Result.refreshPassed = true;
                timer.Stop();
                CaptureLayouts();
                form.Refresh();
                using (Bitmap image = new Bitmap(form.Width, form.Height))
                {
                    form.DrawToBitmap(image, new Rectangle(Point.Empty, form.Size));
                    image.Save(Path.Combine(outputDirectory, "window.png"), ImageFormat.Png);
                }
                Result.screenshotSaved = true;
                Result.passed = true;
                timer.Stop();
                form.Close();
            }
        }
        catch (Exception error) { Fail("UI_ASSERTION_EXCEPTION", error); }
    }

    private static void Fail(string code, Exception error)
    {
        Result.passed = false;
        Result.errorCode = code;
        if (error != null) File.WriteAllText(Path.Combine(outputDirectory, "failure.private.txt"), error.ToString(), new UTF8Encoding(false));
        if (form != null && !form.IsDisposed)
        {
            File.WriteAllText(Path.Combine(outputDirectory, "ui-state.private.json"), Json.Serialize(Descendants(form).Where(control => control is Label).Select(control => new { name = control.Name, text = control.Text }).ToArray()), new UTF8Encoding(false));
            DataGridView grid = Find<DataGridView>("bossGrid");
            File.WriteAllText(Path.Combine(outputDirectory, "grid-state.private.json"), Json.Serialize(grid.Rows.Cast<DataGridViewRow>().Select(row => new { id = row.Tag as string, name = Convert.ToString(row.Cells["bossName"].FormattedValue), image = row.Cells["bossImage"].Value != null }).ToArray()), new UTF8Encoding(false));
            using (Bitmap image = new Bitmap(form.Width, form.Height)) { form.DrawToBitmap(image, new Rectangle(Point.Empty, form.Size)); image.Save(Path.Combine(outputDirectory, "failure-window.png"), ImageFormat.Png); }
        }
        if (timer != null) timer.Stop();
        if (form != null && !form.IsDisposed) form.Close();
    }
}
