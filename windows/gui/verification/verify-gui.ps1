param(
    [Parameter(Mandatory=$true)][string]$ProjectRoot,
    [string]$ExpectedReportPath = (Join-Path $env:LOCALAPPDATA 'SteamToyWorkbench\data\report.json')
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
$utf8 = New-Object Text.UTF8Encoding($false)
$ProjectRoot = [IO.Path]::GetFullPath($ProjectRoot)
$output = Join-Path $ProjectRoot '.local\gui-smoke'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$source = Join-Path $PSScriptRoot 'GuiSmoke.cs'
$app = Join-Path $ProjectRoot 'release\SteamToy.exe'
$testApp = Join-Path $output 'SteamToy.exe'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$harness = Join-Path $output 'GuiSmoke.exe'
Copy-Item -LiteralPath $app -Destination $testApp -Force
$arguments = @('/nologo', '/target:winexe', '/platform:x64', '/utf8output',
    '/main:GuiSmoke', ('/win32manifest:' + (Join-Path $ProjectRoot '.local\gui-build\SteamToy.manifest')),
    ('/out:' + $harness), ('/r:' + $testApp))
foreach ($reference in @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll')) {
    $arguments += ('/r:' + (Join-Path $framework $reference))
}
$arguments += $source
$arguments += (Join-Path $PSScriptRoot 'MetricLayoutChecks.cs')
$arguments += (Join-Path $PSScriptRoot 'AccountLayoutChecks.cs')
& $compiler @arguments
if ($LASTEXITCODE -ne 0) { throw 'GUI smoke harness compilation failed' }

$resultFile = Join-Path $output 'result.json'
if (Test-Path -LiteralPath $resultFile) { Remove-Item -LiteralPath $resultFile -Force }
$info = New-Object Diagnostics.ProcessStartInfo
$info.FileName = $harness
$info.Arguments = '"' + $ExpectedReportPath + '" "' + $output + '" "' + (Join-Path $ProjectRoot '.local\gui-build\display-inputs\catalog.json') + '"'
$info.WorkingDirectory = $ProjectRoot
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$process = [Diagnostics.Process]::Start($info)
$ownedChildren = @{}
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
    while (-not $process.WaitForExit(200)) {
        foreach ($child in @(Get-CimInstance Win32_Process -Filter ('ParentProcessId = ' + $process.Id + ' AND Name = ''node.exe'''))) {
            $ownedChildren[[int]$child.ProcessId] = $child.CreationDate
        }
        if ($watch.Elapsed.TotalSeconds -gt 26) { throw 'GUI smoke process timed out' }
    }
    if (-not (Test-Path -LiteralPath $resultFile)) { throw 'GUI smoke result file is missing' }
    $result = Get-Content -LiteralPath $resultFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $cleanupWatch = [Diagnostics.Stopwatch]::StartNew()
    do {
        $childrenExited = $true
        foreach ($childId in @($ownedChildren.Keys)) {
            $remaining = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $childId)
            if ($null -ne $remaining -and $remaining.CreationDate -eq $ownedChildren[$childId]) { $childrenExited = $false }
        }
        if (-not $childrenExited) { Start-Sleep -Milliseconds 100 }
    } while (-not $childrenExited -and $cleanupWatch.ElapsedMilliseconds -lt 3000)
    $summary = [ordered]@{
        passed = ($result.passed -and $childrenExited -and $process.ExitCode -eq 0)
        harnessExitCode = $process.ExitCode
        actualReportMatched = $result.actualReportMatched
        pausePassed = $result.pausePassed
        resumePassed = $result.resumePassed
        refreshPassed = $result.refreshPassed
        screenshotSaved = $result.screenshotSaved
        deathsText = $result.deathsText
        killsText = $result.killsText
        timeText = $result.timeText
        updatedText = $result.updatedText
        bossRows = $result.bossRows
        bossNamesMatched = $result.bossNamesMatched
        bossImagesPresent = $result.bossImagesPresent
        reverseOrderMatched = $result.reverseOrderMatched
        equipmentNamesMatched = $result.equipmentNamesMatched
        achievementMatched = $result.achievementMatched
        layoutScreenshotCount = $result.layoutScreenshotCount
        equipmentScrollPassed = $result.equipmentScrollPassed
        initialWindowFits = $result.initialWindowFits
        metricLayoutPassed = $result.metricLayoutPassed
        automaticLocationEntryHidden = $result.automaticLocationEntryHidden
        actualDpi = $result.actualDpi
        sessionId = $result.sessionId
        ownedBackendProcessesObserved = $ownedChildren.Count
        ownedBackendProcessesExited = $childrenExited
        elapsedMs = $result.elapsedMs
        errorCode = $result.errorCode
    }
    $json = $summary | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText((Join-Path $output 'verification.json'), $json, $utf8)
    $json
    if (-not $summary.passed) { throw 'GUI smoke verification failed; inspect private harness evidence' }
}
finally {
    if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit(2000) | Out-Null }
    $process.Dispose()
}
