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
public sealed class ExpectedCard { public string id { get; set; } public string name { get; set; } public string windowsImage { get; set; } public long? level { get; set; } }
public sealed class EquipmentCase { public string label { get; set; } public SaveReport report { get; set; } public ExpectedCard[][] expectedCards { get; set; } }
internal static class EquipmentSimulation {
 static readonly BindingFlags Private=BindingFlags.Instance|BindingFlags.NonPublic;
 static readonly Dictionary<Image,string> ActualHashes=new Dictionary<Image,string>();
 static readonly Dictionary<string,string> ExpectedHashes=new Dictionary<string,string>();
 static string Hash(Image image) {
  string value;if(ActualHashes.TryGetValue(image,out value))return value;
  using(Bitmap bitmap=new Bitmap(image))using(MemoryStream bytes=new MemoryStream())using(SHA256 sha=SHA256.Create()){
   for(int y=0;y<bitmap.Height;y++)for(int x=0;x<bitmap.Width;x++){Color pixel=bitmap.GetPixel(x,y);bytes.WriteByte(pixel.A);bytes.WriteByte(pixel.R);bytes.WriteByte(pixel.G);bytes.WriteByte(pixel.B);}
   value=BitConverter.ToString(sha.ComputeHash(bytes.ToArray()));
  }ActualHashes.Add(image,value);return value;
 }
 static string ExpectedHash(string file) {string value;if(ExpectedHashes.TryGetValue(file,out value))return value;using(Image source=Image.FromFile(file))using(Bitmap image=new Bitmap(source)){value=Hash(image);ActualHashes.Remove(image);}ExpectedHashes.Add(file,value);return value;}
 static IEnumerable<Control> Children(Control p){foreach(Control c in p.Controls){yield return c;foreach(Control d in Children(c))yield return d;}}
 [STAThread]static int Main(string[] args){
  if(args.Length!=2)return 2;JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=16000000};
  List<string> errors=new List<string>();int checkedCases=0,checkedCards=0;
  try{
   Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
   string payload=(string)typeof(MainForm).Assembly.GetType("SteamToy.RuntimePayload").GetMethod("Ensure",BindingFlags.Static|BindingFlags.Public).Invoke(null,null);
   EquipmentCase[] cases=json.Deserialize<EquipmentCase[]>(File.ReadAllText(args[0],Encoding.UTF8));
   using(MainForm form=new MainForm()){
    typeof(MainForm).GetMethod("LoadDisplayCatalog",Private).Invoke(form,new object[]{payload});
    TableLayoutPanel panel=(TableLayoutPanel)form.Controls.Find("equipmentPanel",true).Single();
    MethodInfo render=typeof(MainForm).GetMethod("RenderEquipment",Private);
    foreach(EquipmentCase item in cases){
     render.Invoke(form,new object[]{item.report.equipment});
     for(int g=0;g<4;g++){
      TableLayoutPanel group=(TableLayoutPanel)panel.GetControlFromPosition(g==3?0:g,g==3?1:0);
      TableLayoutPanel cells=(TableLayoutPanel)group.GetControlFromPosition(0,1);
      for(int s=0;s<item.expectedCards[g].Length;s++){
       ExpectedCard expected=item.expectedCards[g][s];Control card=cells.GetControlFromPosition(s,0);
       string[] texts=Children(card).OfType<Label>().Select(c=>c.Text).ToArray();
       if(!texts.Contains(expected.name))throw new Exception(item.label+": wrong/missing name "+expected.name+"; actual="+String.Join("/",texts));
       PictureBox picture=Children(card).OfType<PictureBox>().Single();
       if(picture.Image==null)throw new Exception(item.label+": missing image "+expected.name);
       if(Hash(picture.Image)!=ExpectedHash(Path.Combine(payload,"ui-assets",expected.windowsImage)))throw new Exception(item.label+": wrong pixels "+expected.name);
       string detail=g==2?(s==0?"上栏":"下栏"):(g<2&&expected.level.HasValue?"+"+expected.level.Value:"");
       if(!texts.Contains(detail))throw new Exception(item.label+": wrong level or medicine slot "+expected.name);
       checkedCards++;
      }
     }checkedCases++;
    }
   }
  }catch(Exception e){errors.Add((e is TargetInvocationException&&e.InnerException!=null?e.InnerException:e).ToString());}
  var result=new {passed=errors.Count==0,cases=checkedCases,cards=checkedCards,distinctRenderedImages=ExpectedHashes.Count,backendStarted=false,realCloudUsed=false,gameSaveTouched=false,errors=errors};
  string output=json.Serialize(result);File.WriteAllText(args[1],output,new UTF8Encoding(false));Console.WriteLine(output);return errors.Count==0?0:1;
 }
}
