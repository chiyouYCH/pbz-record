using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

// Loads the actual EXE payload and injects a synthetic report into its renderer.
// Never calls Show, starts the backend, opens a browser or contacts Toy.
internal static class DragonPillarSimulation
{
    private const BindingFlags PrivateInstance = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly List<string> Checks = new List<string>();
    private static readonly List<string> Errors = new List<string>();

    private static void Assert(bool condition, string check)
    {
        if (!condition) throw new InvalidOperationException(check);
        Checks.Add(check);
    }

    private static T Find<T>(MainForm form, string name) where T : Control
    {
        Control[] matches = form.Controls.Find(name, true);
        if (matches.Length != 1 || !(matches[0] is T)) throw new InvalidOperationException("missing-control-" + name);
        return (T)matches[0];
    }

    private static string PixelHash(Image source)
    {
        using (Bitmap image = new Bitmap(source))
        using (MemoryStream bytes = new MemoryStream())
        using (SHA256 sha = SHA256.Create())
        {
            byte[] width = BitConverter.GetBytes(image.Width), height = BitConverter.GetBytes(image.Height);
            bytes.Write(width, 0, width.Length); bytes.Write(height, 0, height.Length);
            for (int y = 0; y < image.Height; y++)
                for (int x = 0; x < image.Width; x++)
                {
                    Color pixel = image.GetPixel(x, y);
                    bytes.WriteByte(pixel.A); bytes.WriteByte(pixel.R); bytes.WriteByte(pixel.G); bytes.WriteByte(pixel.B);
                }
            return BitConverter.ToString(sha.ComputeHash(bytes.ToArray())).Replace("-", "").ToLowerInvariant();
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 1) return 2;
        int rowsChecked = 0;
        string expectedImageHash = null;
        string assemblyVersion = typeof(MainForm).Assembly.GetName().Version.ToString();
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Type payloadType = typeof(MainForm).Assembly.GetType("SteamToy.RuntimePayload", true);
            string payload = (string)payloadType.GetMethod("Ensure", BindingFlags.Public | BindingFlags.Static).Invoke(null, null);
            DisplayCatalog catalog = Json.Deserialize<DisplayCatalog>(File.ReadAllText(Path.Combine(payload, "ui-assets", "catalog.json"), Encoding.UTF8));
            BossDisplay source = catalog.bosses.Single(item => item.id == "BP_Monster_MoTian_LongZhu_01");
            // Match Artwork's Bitmap materialization before both sides enter PixelHash.
            using (Image sourceImage = Image.FromFile(Path.Combine(payload, "ui-assets", source.image)))
            using (Bitmap image = new Bitmap(sourceImage)) expectedImageHash = PixelHash(image);
            string[] expectedNames = new string[] {
                "金面具黑衣人 · 溪谷龙柱", "金面具黑衣人 · 森林龙柱",
                "金面具黑衣人 · 龙柱点位 3", "金面具黑衣人 · 龙柱点位 4", "金面具黑衣人 · 龙柱点位 5"
            };
            using (MainForm form = new MainForm())
            {
                Assert(!form.Visible, "form-never-shown");
                Assert(typeof(MainForm).GetField("backend", PrivateInstance).GetValue(form) == null, "backend-not-started-before-report");
                typeof(MainForm).GetMethod("LoadDisplayCatalog", PrivateInstance).Invoke(form, new object[] { payload });
                BossReport[] bosses = Enumerable.Range(1, 5).Select(point => new BossReport {
                    id = "steamtoy_longzhu_point_" + point, name = null,
                    attempts = point == 3 ? (long?)null : point,
                    kills = point == 3 ? (long?)1 : null, bestTimeMs = point == 3 ? (long?)90000 : null
                }).ToArray();
                SaveReport report = new SaveReport {
                    schemaVersion = 2, gameId = "4115450", source = "local-save", slot = "SIMULATED_ONLY",
                    cycle = "第 1 周目", difficulty = "难度代码 3", gameVersion = "simulation",
                    capturedAt = "2026-10-31T12:00:00Z", totalDeaths = 0, playTimeSeconds = 3600,
                    localAchievementCount = 0, equipment = null, bosses = bosses
                };
                typeof(MainForm).GetMethod("Receive", PrivateInstance).Invoke(form, new object[] { Json.Serialize(new BackendMessage { type = "report", report = report }) });
                DataGridView grid = Find<DataGridView>(form, "bossGrid");
                Assert(grid.Rows.Count == 5, "five-observed-points-rendered");
                for (int rowIndex = 0; rowIndex < grid.Rows.Count; rowIndex++)
                {
                    int point = 5 - rowIndex;
                    string id = "steamtoy_longzhu_point_" + point;
                    DataGridViewRow row = grid.Rows[rowIndex];
                    BossDisplay entry = catalog.bosses.Single(item => item.id == id);
                    Assert(Convert.ToString(row.Tag) == id, "point-id-descending-" + point);
                    Assert(row.Cells["bossName"].ToolTipText.Contains("自动（继续游戏）"), "point-recording-tip-" + point);
                    Assert(entry.name == expectedNames[point - 1] && Convert.ToString(row.Cells["bossName"].Value) == expectedNames[point - 1] + "\n需保持助手运行", "point-name-" + point);
                    Assert(Convert.ToString(row.Cells["attempts"].Value) == (point == 3 ? "" : point.ToString()), "point-observed-or-unknown-attempts-" + point);
                    Assert(Convert.ToString(row.Cells["difficulty"].Value) == "逆天者", "point-difficulty-" + point);
                    Image rendered = row.Cells["bossImage"].Value as Image;
                    Assert(rendered != null, "point-image-present-" + point);
                    Assert(entry.image == source.image && PixelHash(rendered) == expectedImageHash, "point-image-matches-native-pixels-" + point);
                    Assert(Convert.ToString(row.Cells["kills"].Value) == (point == 3 ? "1" : ""), "point-confirmed-or-unknown-kills-" + point);
                    Assert(Convert.ToString(row.Cells["bestTime"].Value) == (point == 3 ? "1:30" : ""), "point-confirmed-or-unknown-time-" + point);
                    rowsChecked++;
                }
                Assert(Find<Label>(form, "summaryKills").Text == "1", "only-confirmed-kills-count-in-summary");
                BossReport total = new BossReport { id = "BP_Monster_MoTian_LongZhu_01", attempts = 100, kills = 8, bestTimeMs = 60000 };
                report.bosses = new BossReport[] { total }.Concat(bosses).ToArray();
                typeof(MainForm).GetMethod("Receive", PrivateInstance).Invoke(form, new object[] { Json.Serialize(new BackendMessage { type = "report", report = report }) });
                Assert(grid.Rows.Count == 6, "native-total-and-five-locations-rendered");
                DataGridViewRow totalRow = grid.Rows.Cast<DataGridViewRow>().Single(row => Convert.ToString(row.Tag) == total.id);
                Assert(Convert.ToString(totalRow.Cells["bossName"].Value) == "金面具黑衣人 · 总计", "native-total-label-without-operational-tip");
                Assert(Convert.ToString(totalRow.Cells["attempts"].Value) == "100" && Convert.ToString(totalRow.Cells["kills"].Value) == "8" && Convert.ToString(totalRow.Cells["bestTime"].Value) == "1:00", "native-total-measurements-preserved");
                Assert(Find<Label>(form, "summaryKills").Text == "1", "total-and-locations-count-once");
                form.ClientSize = new Size(1180, 740); form.CreateControl(); form.PerformLayout();
                using (Bitmap screenshot = new Bitmap(form.Width, form.Height)) {
                    form.DrawToBitmap(screenshot, new Rectangle(Point.Empty, form.Size));
                    screenshot.Save(Path.ChangeExtension(args[0], ".png"), System.Drawing.Imaging.ImageFormat.Png);
                }
                Assert(typeof(MainForm).GetField("backend", PrivateInstance).GetValue(form) == null && !form.Visible, "simulation-has-no-backend-or-window");
            }
        }
        catch (Exception error)
        {
            Exception cause = error is TargetInvocationException && error.InnerException != null ? error.InnerException : error;
            Errors.Add(cause.ToString());
        }
        string output = Json.Serialize(new {
            passed = Errors.Count == 0, assemblyVersion = assemblyVersion, rows = rowsChecked,
            expectedImagePixelHash = expectedImageHash, checks = Checks.ToArray(), errors = Errors.ToArray(),
            syntheticReportOnly = true, backendStarted = false, browserOpened = false, realCloudUsed = false, gameSaveTouched = false
        });
        File.WriteAllText(args[0], output, new UTF8Encoding(false));
        Console.WriteLine(output);
        return Errors.Count == 0 ? 0 : 1;
    }
}
