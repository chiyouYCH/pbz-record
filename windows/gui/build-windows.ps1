param(
    [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$utf8 = New-Object Text.UTF8Encoding($false)
$ProjectRoot = [IO.Path]::GetFullPath($ProjectRoot)
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$nodeFolder = Join-Path $env:LOCALAPPDATA 'SteamToyWorkbench\tools\node\node-v22.23.4-win-x64'
$node = Join-Path $nodeFolder 'node.exe'
$source = Join-Path $ProjectRoot 'windows\gui\SteamToyApp.cs'
$icon = Join-Path $ProjectRoot 'windows\gui\assets\app-icon.ico'
$connectIcon = Join-Path $ProjectRoot 'windows\gui\assets\app-icon-96.png'
$prepareDisplay = Join-Path $ProjectRoot 'windows\gui\prepare-display.mjs'
$displayAssets = Join-Path $ProjectRoot 'windows\gui\ui-assets'
$backend = Join-Path $ProjectRoot 'windows\gui\backend.mjs'
$browserBridge = Join-Path $ProjectRoot 'windows\gui\browser-bridge.mjs'
$connectFiles = @('index.html', 'connect.js', 'style.css') | ForEach-Object { Join-Path $ProjectRoot ('windows\gui\browser-connect\' + $_) }
$buildRoot = Join-Path $ProjectRoot '.local\gui-build'
$payloadRoot = Join-Path $buildRoot 'payload'
$releaseRoot = Join-Path $ProjectRoot 'release'
$runtimeDisplayFiles = @('report.js', 'display.js', 'boss-art.js') | ForEach-Object { Join-Path $ProjectRoot ('dist\' + $_) }
$vendorFiles = @('SaveSmith-LICENSE', 'THIRD_PARTY.md', 'oozextract\LICENSE', 'oozextract\UPSTREAM.md', 'oozextract\oozextract.js', 'oozextract\oozextract_bg.wasm') |
    ForEach-Object { Join-Path $ProjectRoot ('windows\vendor\' + $_) }

foreach ($required in @($compiler, $node, (Join-Path $nodeFolder 'LICENSE'), $source, $backend, $icon, $connectIcon, $prepareDisplay,
    (Join-Path $ProjectRoot 'dist\equipment-catalog.js'), $browserBridge) + $runtimeDisplayFiles + $vendorFiles + $connectFiles) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
        throw ('Missing required build input: ' + [IO.Path]::GetFileName($required))
    }
}
if ((& $node --version) -ne 'v22.23.4') { throw 'Expected the verified Node.js 22.23.4 x64 runtime' }

# This staging directory belongs only to the GUI build; no game or user-data path is touched.
New-Item -ItemType Directory -Path $buildRoot -Force | Out-Null
$generatedDisplay = Join-Path $buildRoot 'display-inputs'
& $node $prepareDisplay $generatedDisplay | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Display catalog generation failed' }
$catalogFile = Join-Path $generatedDisplay 'catalog.json'
$catalog = Get-Content -LiteralPath $catalogFile -Raw -Encoding UTF8 | ConvertFrom-Json
$displayImages = @(@($catalog.bosses) + @($catalog.equipment) | ForEach-Object { $_.image } | Where-Object { $_ } | Sort-Object -Unique)
foreach ($image in $displayImages) {
    if ($image -notmatch '^(bosses|equipment)/[A-Za-z0-9_-]+\.png$' -or -not (Test-Path -LiteralPath (Join-Path $displayAssets $image) -PathType Leaf)) {
        throw ('Missing prepared display thumbnail: ' + $image)
    }
}
if (Test-Path -LiteralPath $payloadRoot) { Remove-Item -LiteralPath $payloadRoot -Recurse -Force }
foreach ($subdir in @('runtime', 'dist', 'windows\gui\assets', 'windows\gui\browser-connect', 'windows\lib', 'windows\vendor\oozextract', 'ui-assets\bosses', 'ui-assets\equipment')) {
    New-Item -ItemType Directory -Path (Join-Path $payloadRoot $subdir) -Force | Out-Null
}
Copy-Item -LiteralPath $node -Destination (Join-Path $payloadRoot 'runtime\node.exe')
Copy-Item -LiteralPath (Join-Path $nodeFolder 'LICENSE') -Destination (Join-Path $payloadRoot 'runtime\Node-LICENSE')
Copy-Item -LiteralPath $backend -Destination (Join-Path $payloadRoot 'windows\gui\backend.mjs')
Copy-Item -LiteralPath $browserBridge -Destination (Join-Path $payloadRoot 'windows\gui\browser-bridge.mjs')
Copy-Item -LiteralPath $connectIcon -Destination (Join-Path $payloadRoot 'windows\gui\assets\app-icon-96.png')
foreach ($file in $connectFiles) { Copy-Item -LiteralPath $file -Destination (Join-Path $payloadRoot 'windows\gui\browser-connect') }
foreach ($file in $runtimeDisplayFiles) { Copy-Item -LiteralPath $file -Destination (Join-Path $payloadRoot 'dist') }
Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'windows\lib') -File -Filter '*.mjs' |
    Copy-Item -Destination (Join-Path $payloadRoot 'windows\lib')
foreach ($file in $vendorFiles) {
    $relativeVendorPath = $file.Substring((Join-Path $ProjectRoot 'windows\vendor').Length + 1)
    Copy-Item -LiteralPath $file -Destination (Join-Path $payloadRoot ('windows\vendor\' + $relativeVendorPath))
}
Copy-Item -LiteralPath $catalogFile -Destination (Join-Path $payloadRoot 'ui-assets\catalog.json')
foreach ($image in $displayImages) { Copy-Item -LiteralPath (Join-Path $displayAssets $image) -Destination (Join-Path $payloadRoot ('ui-assets\' + $image)) }
[IO.File]::WriteAllText((Join-Path $payloadRoot 'package.json'), '{"private":true,"type":"module"}', $utf8)

$payloadFiles = @(Get-ChildItem -LiteralPath $payloadRoot -Recurse -File)
foreach ($file in $payloadFiles) {
    $relativePayloadPath = $file.FullName.Substring($payloadRoot.Length + 1)
    if ($file.Extension -in @('.sav', '.key', '.pem') -or $relativePayloadPath -match '(^|[\\/])\.local[\\/]') {
        throw 'Unexpected private file in the distributable payload'
    }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$payloadZip = Join-Path $buildRoot 'payload.zip'
if (Test-Path -LiteralPath $payloadZip) { Remove-Item -LiteralPath $payloadZip -Force }
[IO.Compression.ZipFile]::CreateFromDirectory($payloadRoot, $payloadZip, [IO.Compression.CompressionLevel]::Optimal, $false)

$manifest = @'
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="1.0.0.0" processorArchitecture="amd64" name="SteamToy" type="win32" />
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false" /></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}" /></application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings><dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware></windowsSettings>
  </application>
</assembly>
'@
$manifestFile = Join-Path $buildRoot 'SteamToy.manifest'
[IO.File]::WriteAllText($manifestFile, $manifest, $utf8)
New-Item -ItemType Directory -Path $releaseRoot -Force | Out-Null
$exe = Join-Path $releaseRoot 'SteamToy.exe'
$references = @('System.dll', 'System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll',
    'System.Web.Extensions.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll')
$compilerArgs = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
    ('/out:' + $exe), ('/win32manifest:' + $manifestFile), ('/win32icon:' + $icon),
    ('/resource:' + $payloadZip + ',SteamToy.Payload.zip'))
foreach ($reference in $references) { $compilerArgs += ('/r:' + (Join-Path $framework $reference)) }
$compilerArgs += $source
& $compiler @compilerArgs
if ($LASTEXITCODE -ne 0) { throw 'WinForms EXE compilation failed' }

$sourceFiles = @($source, $backend, $browserBridge, $prepareDisplay, $icon, $connectIcon, $PSCommandPath, (Join-Path $ProjectRoot 'dist\equipment-catalog.js')) + $runtimeDisplayFiles + $connectFiles + $vendorFiles +
    @($displayImages | ForEach-Object { Join-Path $displayAssets $_ }) +
    @(Get-ChildItem -LiteralPath (Join-Path $ProjectRoot 'windows\lib') -File -Filter '*.mjs' | ForEach-Object { $_.FullName })
$relativeRoot = $ProjectRoot.TrimEnd('\') + '\'
$inputs = @($sourceFiles | ForEach-Object {
    [ordered]@{ file = $_.Substring($relativeRoot.Length).Replace('\', '/'); sha256 = (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash.ToLowerInvariant() }
})
$downloadExe = Join-Path $releaseRoot '影之刃零战绩助手.exe'
Copy-Item -LiteralPath $exe -Destination $downloadExe -Force
$instructions = @'
影之刃零战绩助手

本工具免费。
B站作者：Hi_ChiYou

开始使用

1. 双击“影之刃零战绩助手.exe”。
2. 等待助手自动识别并显示游戏战绩。
3. 点击“打开默认浏览器”。
4. 在连接页点击“使用已登录的B站账号继续”。
5. 战绩页会自动关联并同步。首次如有B站授权提示，按提示确认；看到“已同步”后，即可查看和分享战绩。

如果浏览器尚未登录B站，先按页面提示完成登录，再继续关联。
如果发现多个游戏存档，选择自己想查看的账号和进度。

查看战绩

战绩页可以查看 Boss 记录、尝试次数、击败次数、最佳用时、当前装备和本地成就。
可以切换筛选和排序，找到想展示的记录。

默认显示当前周目。已有多个周目时，可在“周目”中切换查看，各自的次数、装备和击败快照分别保留。切换查看不会停止电脑记录当前战斗；生成的战绩图使用正在查看的周目。

挑战时保持助手运行。助手捕获进战后锁定当时存档中的全套装备，确认击败后关联到该次战绩；击败后换装不会覆盖。未捕获进战时，会以击败次数更新那份存档的装备作保底，可能包含击败后换上的装备。双击带有“击败装备”的 Boss 可查看；单 Boss 战绩图可选择对应的击败记录。历史击败无法补录装备。已有装备快照按原样保留并展示。
黑衣人“总计”直接显示存档保存的累计战绩；分地区记录需在挑战时保持助手运行。各地区已记录的用时会保留，读取到更好成绩时自动更新；暂未取得的用时不展示。
选择“自动（继续游戏）”可按地点记录龙柱；查看指定存档时，显示该存档保存的龙柱合计。

生成战绩图片

1. 点击“生成战绩图”，进入生成页面。
2. 默认展示全部 Boss，也可以切换到“自选 Boss”。
3. 选择一个 Boss，生成单张大图；选择多个，生成合辑。
4. 点击生成，查看图片后点击“保存图片”。
5. 如果生成了多张图片，翻页后逐张保存。

图片中的二维码可以打开战绩工具。

保持自动更新

让助手、连接页和战绩页保持打开，可以放在后台。
游戏保存后，助手会读取新的战绩；关闭助手或连接页后，自动更新会暂停。

手机查看

首次关联在游戏电脑上完成。之后在手机上用同一个B站账号打开本工具，即可查看已同步的战绩。

没有找到存档时

先进入游戏并保存一次，再回到助手点击“立即读取”。

如果仍未识别，助手会显示“选择游戏目录”：
1. 打开《影之刃零》的安装目录：
   Steam：库 → 右键游戏 → 管理 → 浏览本地文件。
   Epic：游戏库 → 游戏旁的“…” → 管理 → 文件夹图标。
   WeGame：在客户端打开游戏安装目录。
2. 在打开的文件夹按 Ctrl+L、Ctrl+C，回到助手粘贴路径，也可点击“浏览…”选择文件夹。若仍未找到，可直接选择包含 PBZSaveGame.sav 的存档文件夹。
3. 点击“确认并自动读取”。定位成功后入口会收起，之后游戏保存时自动更新，下次打开也会记住位置。

正常识别时不会显示此入口。

助手会查找 Steam、Epic 和其他已登记的本地安装，也会在游戏运行时识别安装位置。Epic、WeGame 的实际存档格式尚待对应平台样本验证；若提示格式不支持，不会覆盖上次有效战绩。
'@
$instructionsFile = Join-Path $releaseRoot '使用说明.txt'
[IO.File]::WriteAllText($instructionsFile, $instructions, $utf8)
$downloadRoot = Join-Path $buildRoot 'download'
New-Item -ItemType Directory -Path $downloadRoot -Force | Out-Null
Get-ChildItem -LiteralPath $downloadRoot -File | Remove-Item -Force
Copy-Item -LiteralPath $downloadExe -Destination $downloadRoot
Copy-Item -LiteralPath $instructionsFile -Destination $downloadRoot
$downloadZip = Join-Path $releaseRoot '影之刃零战绩助手-Windows-x64.zip'
if (Test-Path -LiteralPath $downloadZip) { Remove-Item -LiteralPath $downloadZip -Force }
[IO.Compression.ZipFile]::CreateFromDirectory($downloadRoot, $downloadZip, [IO.Compression.CompressionLevel]::Optimal, $false)

$metadata = [ordered]@{
    builtAt = (Get-Date).ToUniversalTime().ToString('o')
    artifact = 'SteamToy.exe'
    displayName = '影之刃零战绩助手'
    downloadArtifact = '影之刃零战绩助手.exe'
    downloadZip = '影之刃零战绩助手-Windows-x64.zip'
    downloadZipBytes = (Get-Item -LiteralPath $downloadZip).Length
    target = 'Windows 10 / 11 x64; system .NET Framework 4.6+ WinForms'
    consoleWindow = $false
    bundledRuntime = 'Node.js 22.23.4 win-x64'
    browser = 'system-default'
    bundledNodeSha256 = (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant()
    payloadSha256 = (Get-FileHash -LiteralPath $payloadZip -Algorithm SHA256).Hash.ToLowerInvariant()
    artifactSha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    artifactBytes = (Get-Item -LiteralPath $exe).Length
    bundledNodeBytes = (Get-Item -LiteralPath $node).Length
    compressedPayloadBytes = (Get-Item -LiteralPath $payloadZip).Length
    displayCatalogBossCount = @($catalog.bosses).Count
    displayCatalogEquipmentCount = @($catalog.equipment).Count
    displayImageCount = $displayImages.Count
    displayImageBytes = ($displayImages | ForEach-Object { (Get-Item -LiteralPath (Join-Path $displayAssets $_)).Length } | Measure-Object -Sum).Sum
    payloadFileCount = $payloadFiles.Count
    inputs = $inputs
}
$json = $metadata | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText((Join-Path $releaseRoot 'SteamToy-build.json'), $json, $utf8)
$json
