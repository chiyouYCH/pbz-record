param([Parameter(Mandatory=$true)][string]$ProjectRoot,[Parameter(Mandatory=$true)][string]$FixturePath,[Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=[IO.Path]::GetFullPath($ProjectRoot)
$out=[IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $out|Out-Null
Copy-Item -LiteralPath (Join-Path $root 'release\SteamToy.exe') -Destination (Join-Path $out 'SteamToy.exe') -Force
$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$args2=@('/nologo','/target:exe','/platform:x64','/utf8output',('/out:'+(Join-Path $out 'EquipmentSimulation.exe')),('/r:'+(Join-Path $out 'SteamToy.exe')))
foreach($ref in @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll')){$args2+=('/r:'+(Join-Path (Split-Path $csc) $ref))}
$args2+=(Join-Path $PSScriptRoot 'EquipmentSimulation.cs')
& $csc @args2
if($LASTEXITCODE -ne 0){throw 'Simulation harness compile failed'}
& (Join-Path $out 'EquipmentSimulation.exe') $FixturePath (Join-Path $out 'result.json')
exit $LASTEXITCODE
