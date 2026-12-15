using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

internal sealed class DirectorySmokeResult
{
    public bool passed { get; set; }
    public bool missingEntryVisible { get; set; }
    public bool invalidPathRejected { get; set; }
    public bool unsupportedFormatRecoverable { get; set; }
    public bool manualReadPassed { get; set; }
    public bool entryHiddenAfterRead { get; set; }
    public bool liveUpdatePassed { get; set; }
    public bool directoryRemembered { get; set; }
    public float actualDpi { get; set; }
    public string error { get; set; }
}
internal static class GameDirectorySmoke
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly DirectorySmokeResult Result = new DirectorySmokeResult();
    private static MainForm form;
    private static Timer timer;
    private static string directory, invalid, save, replacement, reportPath, output;
    private static Form dialog;
    private static int stage;
    private static string firstDeaths;
    private static DateTime start;

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 6) return 2;
        directory = args[0]; invalid = args[1]; save = args[2]; replacement = args[3]; reportPath = args[4]; output = args[5];
        Directory.CreateDirectory(output); start = DateTime.UtcNow;
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e) { Fail(e.Exception); };
        try
        {
            form = new MainForm(); timer = new Timer { Interval = 100 }; timer.Tick += Tick;
            form.Shown += delegate { timer.Start(); }; Application.Run(form);
        }
        catch (Exception error) { Result.error = error.ToString(); }
        finally
        {
            if (timer != null) { timer.Stop(); timer.Dispose(); }
            if (form != null) form.Dispose();
            File.WriteAllText(Path.Combine(output, "directory-smoke-result.json"), Json.Serialize(Result), new UTF8Encoding(false));
        }
        return Result.passed ? 0 : 1;
    }
    private static T Find<T>(Control parent, string name) where T : Control
    {
        Control[] matches = parent.Controls.Find(name, true);
        if (matches.Length != 1 || !(matches[0] is T)) throw new InvalidOperationException("Missing control " + name);
        return (T)matches[0];
    }
    private static void Capture(Control control, string name)
    {
        using (Bitmap bitmap = new Bitmap(control.Width, control.Height)) { control.DrawToBitmap(bitmap, new Rectangle(Point.Empty, control.Size)); bitmap.Save(Path.Combine(output, name), ImageFormat.Png); }
    }
    private static void CheckDialog()
    {
        Control layout = Find<Control>(dialog, "directoryDialogLayout");
        if (!dialog.ClientRectangle.Contains(layout.Bounds)) throw new InvalidOperationException("Directory dialog exceeds client");
        foreach (Control row in layout.Controls)
            if (!layout.ClientRectangle.Contains(row.Bounds)) throw new InvalidOperationException("Directory dialog row is clipped");
        foreach (string name in new[] { "confirmDirectoryButton", "automaticDirectoryButton", "cancelDirectoryButton", "browseDirectoryButton" })
        {
            Button button = Find<Button>(dialog, name);
            if (!button.Parent.ClientRectangle.Contains(button.Bounds) || TextRenderer.MeasureText(button.Text, button.Font).Width > button.Width - 4) throw new InvalidOperationException("Directory button is clipped: " + name);
        }
    }
    private static void Tick(object sender, EventArgs args)
    {
        try
        {
            if ((DateTime.UtcNow - start).TotalSeconds > 22) throw new TimeoutException("Directory GUI flow timed out at stage " + stage);
            if (stage == 0)
            {
                if (!Find<Control>(form, "saveLocationHelp").Visible) return;
                Result.missingEntryVisible = Find<Button>(form, "gameDirectoryButton").Visible;
                if (!Result.missingEntryVisible) throw new InvalidOperationException("Missing-game entry is hidden");
                Find<Button>(form, "equipmentSectionButton").PerformClick();
                if (!Find<Button>(form, "gameDirectoryButton").Visible) throw new InvalidOperationException("Missing-game entry is hidden on the equipment tab");
                Find<Button>(form, "bossSectionButton").PerformClick();
                using (Graphics graphics = form.CreateGraphics()) Result.actualDpi = graphics.DpiX;
                Capture(form, "missing-save-window.png"); stage = 1;
                form.BeginInvoke((Action)delegate { Find<Button>(form, "gameDirectoryButton").PerformClick(); });
            }
            else if (stage == 1)
            {
                dialog = Application.OpenForms.Cast<Form>().SingleOrDefault(value => value.Name == "gameDirectoryDialog");
                if (dialog == null) return;
                CheckDialog(); Capture(dialog, "game-directory-dialog.png");
                Find<TextBox>(dialog, "directoryPath").Text = invalid;
                Find<Button>(dialog, "confirmDirectoryButton").PerformClick(); stage = 2;
            }
            else if (stage == 2)
            {
                if (!Find<TextBox>(dialog, "directoryPath").Enabled || !Find<Label>(dialog, "directoryFeedback").Text.Contains("请选择《影之刃零》")) return;
                Result.invalidPathRejected = true;
                string unsupportedFolder = Path.Combine(invalid, "unsupported-save");
                Directory.CreateDirectory(unsupportedFolder);
                File.WriteAllText(Path.Combine(unsupportedFolder, "PBZSaveGame.sav"), "unsupported platform container");
                Find<TextBox>(dialog, "directoryPath").Text = unsupportedFolder;
                Find<Button>(dialog, "confirmDirectoryButton").PerformClick(); stage = 7;
            }
            else if (stage == 7)
            {
                if (Application.OpenForms.Cast<Form>().Any(value => value.Name == "gameDirectoryDialog") || !Find<Label>(form, "statusText").Text.Contains("格式尚未支持")) return;
                Result.unsupportedFormatRecoverable = Find<Button>(form, "gameDirectoryButton").Visible;
                if (!Result.unsupportedFormatRecoverable) throw new InvalidOperationException("Cannot change the source after an unsupported store format");
                stage = 8;
                form.BeginInvoke((Action)delegate { Find<Button>(form, "gameDirectoryButton").PerformClick(); });
            }
            else if (stage == 8)
            {
                dialog = Application.OpenForms.Cast<Form>().SingleOrDefault(value => value.Name == "gameDirectoryDialog");
                if (dialog == null) return;
                Find<TextBox>(dialog, "directoryPath").Text = "\"" + directory + "\"";
                Find<Button>(dialog, "confirmDirectoryButton").PerformClick(); stage = 3;
            }
            else if (stage == 3)
            {
                if (!File.Exists(reportPath) || Find<Control>(form, "saveLocationHelp").Visible || Find<Label>(form, "summaryDeaths").Text == "—") return;
                SaveReport report = Json.Deserialize<SaveReport>(File.ReadAllText(reportPath, Encoding.UTF8));
                if (Find<Label>(form, "summaryDeaths").Text != report.totalDeaths.Value.ToString("N0")) return;
                Result.manualReadPassed = true;
                Result.entryHiddenAfterRead = !Find<Button>(form, "gameDirectoryButton").Visible && Find<DataGridView>(form, "bossGrid").Visible;
                if (!Result.entryHiddenAfterRead) throw new InvalidOperationException("Manual entry remained visible after locating the save");
                Result.directoryRemembered = File.Exists(Path.Combine(Path.GetDirectoryName(reportPath), "game-directory.json"));
                MetricLayoutChecks.AssertFits(form); AccountLayoutChecks.AssertFits(form);
                Capture(form, "manual-game-connected.png"); firstDeaths = Find<Label>(form, "summaryDeaths").Text;
                File.Copy(replacement, save + ".new", true); File.Replace(save + ".new", save, null); stage = 4;
            }
            else if (stage == 4)
            {
                if (Find<Label>(form, "summaryDeaths").Text == firstDeaths) return;
                Result.liveUpdatePassed = true;
                Result.passed = Result.missingEntryVisible && Result.invalidPathRejected && Result.unsupportedFormatRecoverable && Result.manualReadPassed && Result.entryHiddenAfterRead && Result.directoryRemembered && Result.liveUpdatePassed;
                timer.Stop(); form.Close();
            }
        }
        catch (Exception error) { Fail(error); }
    }
    private static void Fail(Exception error)
    {
        Result.error = error.ToString(); Result.passed = false;
        if (timer != null) timer.Stop();
        if (dialog != null && !dialog.IsDisposed) dialog.Close();
        if (form != null && !form.IsDisposed) form.Close();
    }
}
