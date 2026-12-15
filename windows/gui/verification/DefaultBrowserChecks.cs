using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

// Development-only checks. Never shows a window, starts the backend, opens a
// browser or invokes a platform SDK. Status fixtures below are synthetic inputs.
internal static class DefaultBrowserChecks
{
    private const BindingFlags PrivateStatic = BindingFlags.Static | BindingFlags.NonPublic;
    private const BindingFlags PrivateInstance = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly List<string> Passed = new List<string>();
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static string failedCheck;

    [STAThread]
    private static int Main()
    {
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            CheckAssemblyDependencies();
            CheckBrowserUrls();
            using (MainForm form = new MainForm()) { CheckStatusRendering(form); CheckCatalogRendering(form); }
            WriteResult(true, null);
            return 0;
        }
        catch (Exception error)
        {
            Exception cause = error is TargetInvocationException && error.InnerException != null ? error.InnerException : error;
            WriteResult(false, cause.GetType().Name);
            return 1;
        }
    }

    private static void Assert(bool condition, string name)
    {
        if (!condition) { failedCheck = name; throw new InvalidOperationException(name); }
        Passed.Add(name);
    }

    private static void CheckAssemblyDependencies()
    {
        foreach (AssemblyName name in typeof(MainForm).Assembly.GetReferencedAssemblies())
            Assert(!name.Name.StartsWith("Microsoft.Web.WebView2", StringComparison.Ordinal), "no-webview-reference-" + name.Name);
    }

    private static bool Allowed(string value)
    {
        MethodInfo method = typeof(MainForm).GetMethod("IsPermittedBrowserUrl", PrivateStatic);
        if (method == null) throw new MissingMethodException("Default browser URL validator");
        return (bool)method.Invoke(null, new object[] { value });
    }

    private static void CheckBrowserUrls()
    {
        string token = "_-" + new String('A', 41);
        foreach (int port in new int[] { 1024, 29384, 54321, 65535 })
            Assert(Allowed("http://127.0.0.1:" + port + "/connect/#" + token), "accept-loopback-port-" + port);

        string origin = "http://127.0.0.1:29384";
        string[] rejected = new string[] {
            null,
            "",
            "not a URL",
            "https://127.0.0.1:29384/connect/#" + token,
            "http://attacker.invalid:29384/connect/#" + token,
            "http://127.0.0.1.attacker.invalid:29384/connect/#" + token,
            "http://localhost:29384/connect/#" + token,
            "http://0.0.0.0:29384/connect/#" + token,
            "http://[::1]:29384/connect/#" + token,
            "http://user@127.0.0.1:29384/connect/#" + token,
            "file:///C:/private/data#" + token,
            "javascript:alert(1)",
            "https://www.bilibili.com/toy/pbz-record/index.html#" + token,
            "http://127.0.0.1:0/connect/#" + token,
            "http://127.0.0.1:80/connect/#" + token,
            "http://127.0.0.1:1023/connect/#" + token,
            "http://127.0.0.1:65536/connect/#" + token,
            origin + "/connect/#" + new String('A', 42),
            origin + "/connect/#" + new String('A', 44),
            origin + "/connect/#" + new String('A', 42) + "+",
            origin + "/connect/#" + new String('A', 42) + "=",
            origin + "/connect/#" + new String('A', 42) + "%41",
            origin + "/connect/",
            origin + "/connect/#",
            origin + "/connect?x=1#" + token,
            origin + "/connect/?x=1#" + token,
            origin + "/other/#" + token,
            origin + "/connect/extra/#" + token,
            origin + "/connect#" + token
        };
        for (int index = 0; index < rejected.Length; index++)
            Assert(!Allowed(rejected[index]), "reject-url-" + index);
    }

    private static T Find<T>(MainForm form, string name) where T : Control
    {
        Control[] matches = form.Controls.Find(name, true);
        if (matches.Length != 1 || !(matches[0] is T)) throw new InvalidOperationException("Missing expected test control");
        return (T)matches[0];
    }

    private static void Receive(MainForm form, BackendMessage message)
    {
        typeof(MainForm).GetMethod("Receive", PrivateInstance).Invoke(form, new object[] { Json.Serialize(message) });
    }

    private static void CheckStatusRendering(MainForm form)
    {
        Label nickname = Find<Label>(form, "profileNickname");
        PictureBox avatar = Find<PictureBox>(form, "profileAvatar");
        Label cloud = Find<Label>(form, "toyStatusText");
        Label deaths = Find<Label>(form, "summaryDeaths");
        string initialDeaths = deaths.Text;
        Assert(Find<Button>(form, "toyConnectButton").Text == "打开默认浏览器", "default-browser-button-label");
        LinkLabel author = Find<LinkLabel>(form, "authorLink");
        Assert(author.Text == "免费工具 · B站作者：Hi_ChiYou", "free-author-visible");
        Assert(author.Links.Count == 1 && Convert.ToString(author.Links[0].LinkData) == "https://space.bilibili.com/435268262", "author-links-to-own-public-profile");

        using (Bitmap staleImage = new Bitmap(2, 2))
        {
            nickname.Text = "旧测试账号"; avatar.Image = staleImage;
            Receive(form, new BackendMessage { type = "browser-status", state = "connected", message = "网页已连接，等待授权。", profile = null });
            Assert(nickname.Text == "尚未关联 B站账号" && avatar.Image == null && avatar.ImageLocation == null, "unlinked-status-clears-identity");
            Assert(cloud.Text == "云同步：网页已连接，等待授权。" && !cloud.Text.Contains("保存成功") && !cloud.Text.Contains("同步成功"), "connected-is-not-cloud-success");

            avatar.Image = staleImage;
            Receive(form, new BackendMessage { type = "browser-status", state = "connected", message = "测试资料已载入，等待授权。",
                profile = new BrowserProfile { nickname = "测试账号（合成）", avatar = "" } });
            Assert(nickname.Text == "测试账号（合成）", "synthetic-profile-nickname-rendered");
            Assert(avatar.Image == null && avatar.ImageLocation == null, "empty-avatar-does-not-reuse-old-image");

            avatar.Image = staleImage;
            Receive(form, new BackendMessage { type = "browser-status", state = "connected", message = "测试资料已载入，等待授权。",
                profile = new BrowserProfile { nickname = "测试账号（合成）", avatar = "file:///C:/private/image" } });
            Assert(avatar.Image == null && avatar.ImageLocation == null, "local-avatar-path-is-not-loaded");

            Receive(form, new BackendMessage { type = "browser-status", state = "disconnected", message = "浏览器连接已断开。", profile = null });
            Assert(nickname.Text == "尚未关联 B站账号" && avatar.Image == null && cloud.Text.Contains("断开"), "disconnect-clears-identity");
            Assert(deaths.Text == initialDeaths, "browser-status-does-not-change-local-report");
            Assert(typeof(MainForm).GetField("backend", PrivateInstance).GetValue(form) == null, "check-does-not-start-backend");
        }
    }

    private static void WriteResult(bool passed, string errorType)
    {
        Console.WriteLine(Json.Serialize(new Result { passed = passed, checks = Passed.ToArray(), failedCheck = failedCheck, errorType = errorType }));
    }

    private static void CheckCatalogRendering(MainForm form)
    {
        Type payload = typeof(MainForm).Assembly.GetType("SteamToy.RuntimePayload", true);
        string root = (string)payload.GetMethod("Ensure", BindingFlags.Static | BindingFlags.Public).Invoke(null, null);
        typeof(MainForm).GetMethod("LoadDisplayCatalog", PrivateInstance).Invoke(form, new object[] { root });
        DisplayCatalog catalog = Json.Deserialize<DisplayCatalog>(File.ReadAllText(Path.Combine(root, "ui-assets", "catalog.json"), System.Text.Encoding.UTF8));
        Assert(catalog.bosses.Length == 86 && catalog.equipment.Length == 133, "complete-web-catalog-bundled");
        EquipmentSlot empty = new EquipmentSlot { id = null, level = null };
        EquipmentSlot weapon = new EquipmentSlot { id = "GuiTouBlade", level = 7 };
        SaveReport report = new SaveReport { schemaVersion = 2, totalDeaths = 0, localAchievementCount = 0, playTimeSeconds = 3725,
            cycle = "第 1 周目", difficulty = "难度代码 3", capturedAt = "2026-10-31T00:00:00Z",
            bosses = catalog.bosses.Select(item => new BossReport { id = item.id, name = "English internal name", attempts = 2, kills = 1, bestTimeMs = 123456 }).ToArray(),
            equipment = new EquipmentReport { mainWeapons = new[] { weapon, empty }, shadowWeapons = new[] { empty, empty }, medicines = new[] { empty, empty }, accessories = new[] { empty, empty, empty, empty, empty, empty } } };
        Receive(form, new BackendMessage { type = "report", report = report });
        DataGridView grid = Find<DataGridView>(form, "bossGrid");
        Assert(grid.Rows.Count == 86, "all-known-boss-records-rendered");
        for (int i = 0; i < catalog.bosses.Length; i++)
        {
            BossDisplay expected = catalog.bosses[catalog.bosses.Length - 1 - i]; DataGridViewRow row = grid.Rows[i];
            Assert((string)row.Tag == expected.id && Convert.ToString(row.Cells["bossName"].Value) == expected.name && row.Cells["bossImage"].Value != null, "boss-chinese-image-order-" + i);
        }
        Assert(Convert.ToString(grid.Rows[0].Cells["bestTime"].Value) == "2:03", "best-time-no-milliseconds");
        Assert(Convert.ToString(grid.Rows[0].Cells["difficulty"].Value) == "逆天者", "official-difficulty-name");
        Assert(Find<Label>(form, "summaryTime").Text == "1小时02分", "chinese-duration-units");
        Assert(Find<Label>(form, "summaryAchievements").Text == "0", "zero-achievements-preserved");
        Label[] equipmentLabels = Descendants(Find<TableLayoutPanel>(form, "equipmentPanel")).OfType<Label>().ToArray();
        Assert(equipmentLabels.Count(label => label.Text == "空槽") == 11, "id-null-equipment-slots-are-empty");
        Assert(equipmentLabels.Any(label => label.Text == "红妆鬼斩") && equipmentLabels.Any(label => label.Text == "+7"), "equipped-name-and-level-rendered");
        Assert(Find<Button>(form, "equipmentSectionButton").Text.Contains("1 件"), "equipment-count-ignores-empty-id");
        Control[] previousEquipment = Descendants(Find<TableLayoutPanel>(form, "equipmentPanel")).ToArray();
        report.equipment = new EquipmentReport { mainWeapons = new EquipmentSlot[0], shadowWeapons = null,
            medicines = new EquipmentSlot[] { null, empty }, accessories = null };
        Receive(form, new BackendMessage { type = "status", state = "ready", message = "空值装备测试" });
        Receive(form, new BackendMessage { type = "report", report = report });
        Assert(Find<Label>(form, "statusText").Text == "空值装备测试", "nullable-equipment-report-not-format-error");
        equipmentLabels = Descendants(Find<TableLayoutPanel>(form, "equipmentPanel")).OfType<Label>().ToArray();
        Assert(equipmentLabels.Count(label => label.Text == "未记录") == 3, "unknown-groups-and-medicine-slot-stay-unknown");
        Assert(equipmentLabels.Count(label => label.Text == "未装备") == 1 && equipmentLabels.Count(label => label.Text == "空槽") == 1, "empty-group-and-empty-slot-remain-distinct");
        Assert(!equipmentLabels.Any(label => label.Text == "红妆鬼斩" || label.Text == "+7") && previousEquipment.All(control => control.IsDisposed), "new-equipment-report-removes-previous-cards");
        Assert(Find<Button>(form, "equipmentSectionButton").Text == "当前装备", "partial-equipment-does-not-invent-total");
        report.equipment = new EquipmentReport { mainWeapons = null, shadowWeapons = null, medicines = null, accessories = null };
        Receive(form, new BackendMessage { type = "report", report = report });
        equipmentLabels = Descendants(Find<TableLayoutPanel>(form, "equipmentPanel")).OfType<Label>().ToArray();
        Assert(Find<Label>(form, "statusText").Text == "空值装备测试" && equipmentLabels.Count(label => label.Text == "未记录") == 4 && Find<Button>(form, "equipmentSectionButton").Text == "当前装备", "all-null-equipment-groups-render-without-invented-zero");
        report.bosses = new[] { new BossReport { id = "UncataloguedInternalBoss", name = "English internal name", attempts = null, kills = null, bestTimeMs = null } };
        report.totalDeaths = report.playTimeSeconds = report.localAchievementCount = null;
        report.equipment = null;
        Receive(form, new BackendMessage { type = "report", report = report });
        Assert(Convert.ToString(grid.Rows[0].Cells["bossName"].Value) == "未知 Boss", "unknown-id-not-raw-english");
        Assert(Find<Label>(form, "summaryDeaths").Text == "—" && Find<Label>(form, "summaryAchievements").Text == "—", "unknown-values-not-zero");
    }

    private static System.Collections.Generic.IEnumerable<Control> Descendants(Control parent)
    {
        foreach (Control child in parent.Controls) { yield return child; foreach (Control nested in Descendants(child)) yield return nested; }
    }

    private sealed class Result
    {
        public bool passed { get; set; }
        public string[] checks { get; set; }
        public string failedCheck { get; set; }
        public string errorType { get; set; }
    }
}
