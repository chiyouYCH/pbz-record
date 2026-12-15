using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using SteamToy;

// Isolated actual-EXE renderer check. No game writes, backend or cloud connection.
internal static class VictoryEquipmentSimulation
{
    private const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly List<string> Checks = new List<string>();
    private static IEnumerable<Control> Children(Control parent) { foreach(Control child in parent.Controls) { yield return child; foreach(Control nested in Children(child)) yield return nested; } }
    private static void Check(bool value,string message) { if(!value)throw new Exception(message);Checks.Add(message); }
    private static EquipmentReport Gear(string id,long level) { return new EquipmentReport { mainWeapons=new EquipmentSlot[]{new EquipmentSlot{id=id,level=level},new EquipmentSlot{id=null,level=null}},shadowWeapons=new EquipmentSlot[]{new EquipmentSlot{id="BrutalAxe",level=6}},medicines=new EquipmentSlot[]{new EquipmentSlot{id="KuYe",level=0},new EquipmentSlot{id="Hulu",level=0}},accessories=new EquipmentSlot[]{new EquipmentSlot{id="AC_Attack",level=0}} }; }
    [STAThread] private static int Main(string[] args)
    {
        if(args.Length!=1)return 2;string error=null;
        try {
            Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
            string payload=(string)typeof(MainForm).Assembly.GetType("SteamToy.RuntimePayload").GetMethod("Ensure",BindingFlags.Public|BindingFlags.Static).Invoke(null,null);
            using(MainForm form=new MainForm()) {
                typeof(MainForm).GetMethod("LoadDisplayCatalog",Private).Invoke(form,new object[]{payload});
                BossReport boss=new BossReport {id="BP_Monster_AHua_GuiTouDao",attempts=8,kills=2,bestTimeMs=90000,victories=new VictorySnapshot[]{new VictorySnapshot{kill=1,attempts=3,bestTimeMs=90000,capturedAt="2026-11-01T03:00:00Z",equipment=Gear("GuiTouBlade",3)},new VictorySnapshot{kill=2,attempts=8,bestTimeMs=90000,capturedAt="2026-11-06T03:00:00Z",equipment=Gear("IronBlade",7)}}};
                SaveReport report=new SaveReport{schemaVersion=3,gameId="4115450",source="local-save",slot="TEST_ONLY",cycle="第 1 周目",difficulty="难度代码 3",capturedAt="2026-11-06T04:00:00Z",equipment=Gear("GuiTouBlade",9),bosses=new BossReport[]{boss}};
                typeof(MainForm).GetMethod("RenderReport",Private).Invoke(form,new object[]{report});
                DataGridView grid=(DataGridView)form.Controls.Find("bossGrid",true).Single();
                Check(Convert.ToString(grid.Rows[0].Cells["bossName"].Value).Contains("击败装备 · 2 次记录"),"boss row links its recorded victories");
                Check(grid.Rows[0].Cells["bossName"].ToolTipText.Contains("双击"),"row explains equipment viewer");
                using(Form dialog=(Form)typeof(MainForm).GetMethod("CreateVictoryDialog",Private).Invoke(form,new object[]{boss})) {
                    Check(!dialog.Visible,"dialog renderer tested without opening noninteractive desktop");
                    dialog.Show();dialog.CreateControl();dialog.PerformLayout();Application.DoEvents();
                    ComboBox choices=(ComboBox)dialog.Controls.Find("victoryChoices",true).Single();
                    string[] texts=Children(dialog).OfType<Label>().Select(item=>item.Text).ToArray();
                    Check(choices.Items.Count==2&&choices.SelectedIndex==0,"latest recorded victory selected by default");
                    Check(texts.Contains("残钢刃")&&texts.Contains("+7")&&!texts.Contains("+9"),"victory equipment differs from current equipment");
                    Check(texts.Contains("苦叶露")&&texts.Contains("药葫芦")&&texts.Contains("空槽"),"medicine names and real empty slots preserved");
                    Check(Children(dialog).OfType<PictureBox>().Count(item=>item.Image!=null)==5,"snapshot artwork loaded from actual payload");
                    using(Bitmap image=new Bitmap(dialog.Width,dialog.Height)){dialog.DrawToBitmap(image,new Rectangle(Point.Empty,dialog.Size));image.Save(Path.Combine(args[0],"victory-latest.png"));}
                    choices.SelectedIndex=1;texts=Children(dialog).OfType<Label>().Select(item=>item.Text).ToArray();
                    Check(texts.Contains("红妆鬼斩")&&texts.Contains("+3")&&!texts.Contains("残钢刃"),"switching victory uses earlier frozen equipment");
                    using(Bitmap image=new Bitmap(dialog.Width,dialog.Height)){dialog.DrawToBitmap(image,new Rectangle(Point.Empty,dialog.Size));image.Save(Path.Combine(args[0],"victory-earlier.png"));}
                }
                BossReport currentBoss=new BossReport{id="BP_Monster_PengMeng_Axe",attempts=1,kills=1,bestTimeMs=120000,victories=new VictorySnapshot[0]};
                SaveReport bundle=new SaveReport{schemaVersion=4,gameId="4115450",source="local-save",slot="NightmareRun0",cycle="第 2 周目",difficulty="难度代码 4",capturedAt="2026-11-15T12:00:00Z",equipment=Gear("IronBlade",20),bosses=new BossReport[]{currentBoss},progressId="cycle-second",history=new ProgressReport[]{new ProgressReport{id="cycle-first",report=report}}};
                typeof(MainForm).GetMethod("RenderReport",Private).Invoke(form,new object[]{bundle});
                ComboBox progresses=(ComboBox)form.Controls.Find("progressSelector",true).Single();
                Check(progresses.Items.Count==2&&progresses.SelectedIndex==0&&progresses.Items[0].ToString().Contains("当前"),"current second cycle is selected by default");
                Check(((SaveReport)typeof(MainForm).GetField("latestReport",Private).GetValue(form)).cycle=="第 2 周目"&&Convert.ToString(grid.Rows[0].Cells["bossName"].Value).Contains("彭猛"),"current grid is isolated from first cycle");
                Button equipmentTab=(Button)form.Controls.Find("equipmentSectionButton",true).Single();
                Check(equipmentTab.Text.StartsWith("当前装备 · "),"current progress equipment tab is labeled current with count");
                progresses.SelectedIndex=1;
                Check(equipmentTab.Text.StartsWith("该周目装备 · ")&&!equipmentTab.Text.Contains("当前装备"),"historical equipment tab is labeled for its own cycle with count");
                SaveReport viewed=(SaveReport)typeof(MainForm).GetField("latestReport",Private).GetValue(form);
                Check(viewed.cycle=="第 1 周目"&&Convert.ToString(grid.Rows[0].Cells["attempts"].Value)=="8"&&Convert.ToString(grid.Rows[0].Cells["kills"].Value)=="2","first-cycle counters remain independent");
                Check(viewed.bosses[0].victories.Length==2&&viewed.bosses[0].victories[1].equipment.mainWeapons[0].level==7,"first-cycle equipment snapshots remain available");
                using(Form historical=(Form)typeof(MainForm).GetMethod("CreateVictoryDialog",Private).Invoke(form,new object[]{viewed.bosses[0]})) {
                    Check(Children(historical).OfType<Label>().Any(label=>label.Text=="+7")&&!Children(historical).OfType<Label>().Any(label=>label.Text=="+20"),"historical viewer does not borrow second-cycle equipment");
                }
                typeof(MainForm).GetMethod("RenderReport",Private).Invoke(form,new object[]{bundle});
                Check(progresses.SelectedIndex==1&&((SaveReport)typeof(MainForm).GetField("latestReport",Private).GetValue(form)).cycle=="第 1 周目","live refresh retains the chosen historical view");
                progresses.SelectedIndex=0;
                Check(((SaveReport)typeof(MainForm).GetField("latestReport",Private).GetValue(form)).cycle=="第 2 周目"&&Convert.ToString(grid.Rows[0].Cells["attempts"].Value)=="1","returning to current restores second-cycle counters");
                Check(equipmentTab.Text.StartsWith("当前装备 · "),"returning to current restores the current equipment tab label");
                Check(Object.ReferenceEquals(typeof(MainForm).GetField("latestBundle",Private).GetValue(form),bundle),"browsing never replaces the live source bundle");
                typeof(MainForm).GetMethod("ClearReport",Private).Invoke(form,null);
                Check(progresses.Items.Count==0&&typeof(MainForm).GetField("selectedProgressId",Private).GetValue(form)==null,"clearing or changing the real save resets browsing to current");
                Check(typeof(MainForm).GetField("backend",Private).GetValue(form)==null,"test never starts backend or cloud");
            }
        }catch(Exception ex){error=ex.ToString();}
        File.WriteAllText(Path.Combine(args[0],"victory-simulation.json"),new JavaScriptSerializer().Serialize(new{passed=error==null,checks=Checks,error=error,realCloudUsed=false}),new UTF8Encoding(false));return error==null?0:1;
    }
}
