# Windows 构建说明

## 生成桌面程序

使用 Windows 10 或 11 x64、Windows PowerShell 5.1 以及系统 .NET Framework 4.6 或更高版本。脚本使用系统 Framework64 目录下的 C# 编译器。

1. 从 [Node.js 发行目录](https://nodejs.org/dist/v22.23.4/) 获取 `node-v22.23.4-win-x64.zip`，保留其中的 `node.exe` 和 `LICENSE`。
2. 解压到 `%LOCALAPPDATA%\SteamToyWorkbench\tools\node\`，使完整路径与下方命令相符。构建脚本会核对版本。
3. 在仓库根目录打开 Windows PowerShell，运行以下命令。

```powershell
$runtime = "$env:LOCALAPPDATA\SteamToyWorkbench\tools\node\node-v22.23.4-win-x64"
& "$runtime\node.exe" --version
Test-Path "$runtime\LICENSE"
.\windows\gui\build-windows.ps1
```

构建产物在 `release\` 下。直接打开 **影之刃零战绩助手.exe** 即可。脚本也生成含使用说明的 ZIP。程序内嵌 Node 运行时，使用系统默认浏览器。终端用户无需另装 Node 或 Python。

## 命令行诊断

在仓库根目录运行以下命令扫描存档。扫描结果可能含账号目录，请勿直接公开。

```powershell
node windows/cli.mjs scan
node windows/cli.mjs inspect --save "D:\Example\PBZSaveGame.sav"
node windows/cli.mjs export --save "D:\Example\PBZSaveGame.sav" --out ".local\report.json"
```

将示例路径改为实际存档路径。输出目录应放在游戏存档目录之外。使用 `watch` 命令可持续观察。GUI 模拟检查脚本位于 [gui/verification](gui/verification)，部分项目需要自行准备样本。

## 重建显示素材

正常编译直接使用仓库里的 WebP 和 PNG。以下步骤仅适用于重新生成图标或替换图片。生成脚本会覆盖同名资源，请先保留自己的修改。需要 Node.js 22、Python 3.9 以上及 Pillow 10 或更高版本。

在仓库根目录运行以下示例。第一条使用本机中文字体生成 WebP 和山景背景。如已在 `dist/assets` 下放入自行授权的同名 WebP，请跳过第一条。

```powershell
python tools/artwork.py "C:\Windows\Fonts\msyh.ttc"
node windows/gui/prepare-display.mjs windows/gui/ui-assets
python windows/gui/prepare-display-images.py windows/gui/ui-assets
```

后两条读取 Toy 图鉴，生成 Windows 目录和缩略图。转换过程的临时清单包含本机路径，无需提交。Boss 图片最大边长为 128 像素，装备为 96 像素。
