param(
 [Parameter(Mandatory=$true)][string]$ProjectRoot,
 [ValidateSet('Steam','Epic','WeGame')][string]$FixturePlatform='Steam',
 [string]$SampleDirectory=(Join-Path $env:USERPROFILE 'Documents\SteamToyWorkbench\.local\samples')
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$utf8=New-Object Text.UTF8Encoding($false)
$project=[IO.Path]::GetFullPath($ProjectRoot)
$out=Join-Path $project '.local\gui-directory'
New-Item -ItemType Directory -Path $out -Force|Out-Null
$framework=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
Copy-Item -LiteralPath (Join-Path $project 'release\SteamToy.exe') -Destination (Join-Path $out 'SteamToy.exe') -Force
$arguments=@('/nologo','/target:winexe','/platform:x64','/utf8output','/main:GameDirectorySmoke',('/win32manifest:'+(Join-Path $project '.local\gui-build\SteamToy.manifest')),('/out:'+(Join-Path $out 'GameDirectorySmoke.exe')),('/r:'+(Join-Path $out 'SteamToy.exe')))
foreach($reference in @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll')){$arguments+=('/r:'+(Join-Path $framework $reference))}
foreach($name in @('GameDirectorySmoke.cs','MetricLayoutChecks.cs','AccountLayoutChecks.cs')){$arguments+=(Join-Path $project ('windows\gui\verification\'+$name))}
& (Join-Path $framework 'csc.exe') @arguments
if($LASTEXITCODE -ne 0){throw 'Directory GUI compilation failed'}
$id=[Guid]::NewGuid().ToString('N')
$fixture=Join-Path $out ('fixture-'+$id)
$steam=Join-Path $fixture 'empty-steam'
$game=Join-Path $fixture 'manual-game'
$saveFolder=Join-Path $game ('ProjectPBZ\Saved\SaveGames\'+$FixturePlatform+'\fixture-account')
New-Item -ItemType Directory -Path $steam,$saveFolder -Force|Out-Null
$samples=$SampleDirectory
$source=Join-Path $samples 'main.sav';$replacement=Join-Path $samples 'early.sav'
$originalHashes=@((Get-FileHash -LiteralPath $source).Hash,(Get-FileHash -LiteralPath $replacement).Hash)
$save=Join-Path $saveFolder 'PBZSaveGame.sav'
Copy-Item -LiteralPath $source -Destination $save
$env:STEAM_TOY_TEST_ROOTS=ConvertTo-Json -InputObject @($steam) -Compress
$env:STEAM_TOY_DATA_DIR=Join-Path $fixture 'helper-data'
$report=Join-Path $env:STEAM_TOY_DATA_DIR 'report.json'
$argumentValues=@($game,$fixture,$save,$replacement,$report,$out)
$process=Start-Process -FilePath (Join-Path $out 'GameDirectorySmoke.exe') -ArgumentList (($argumentValues|ForEach-Object {'"'+$_+'"'}) -join ' ') -Wait -PassThru
$result=Get-Content -LiteralPath (Join-Path $out 'directory-smoke-result.json') -Raw -Encoding UTF8|ConvertFrom-Json
$result|Add-Member -NotePropertyName sourceSamplesUnchanged -NotePropertyValue (($originalHashes[0] -eq (Get-FileHash -LiteralPath $source).Hash) -and ($originalHashes[1] -eq (Get-FileHash -LiteralPath $replacement).Hash))
$json=$result|ConvertTo-Json -Depth 4
[IO.File]::WriteAllText((Join-Path $out 'verification.json'),$json,$utf8)
$json
if($process.ExitCode -ne 0 -or -not($result.passed -and $result.sourceSamplesUnchanged)){throw 'Directory GUI flow failed'}
