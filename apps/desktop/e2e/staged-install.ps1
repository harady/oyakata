$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REF -ne 'refs/heads/try/stage-windows-update' -or !$IsWindows) { throw 'Runner only' }
$folder = Join-Path $env:LOCALAPPDATA 'Programs\oyakata'
$exe = Join-Path $folder 'Oyakata.exe'
$next = "$folder.next"
$prior = "$folder.previous"
$old = Join-Path $env:RUNNER_TEMP 'old.exe'
$new = (Resolve-Path 'dist/Oyakata-Setup-98.0.1.exe').Path
$ready = Join-Path $env:RUNNER_TEMP 'staged.ready'
$env:OYAKATA_USER_DATA = Join-Path $env:RUNNER_TEMP 'trial-data'
if ((Test-Path $folder) -or (Test-Path $next) -or (Test-Path $prior)) { throw 'Expected an empty runner' }
$begin = Get-Date
function Read-Detections {
  $name = 'Microsoft-Windows-Windows Defender/Operational'
  try {
    $log = Get-WinEvent -ListLog $name -ErrorAction Stop
    if (!$log.IsEnabled) { return 'disabled' }
    $observed = Get-WinEvent -FilterHashtable @{ LogName=$name; StartTime=$begin; Id=1116,1117,1121 } -ErrorAction SilentlyContinue
    return @($observed | Where-Object { $_ }).Count
  } catch { return 'unavailable' }
}
function Read-Tree($path) {
  if (!(Test-Path -LiteralPath $path)) { return @{} }
  $data = @{}
  foreach ($file in (Get-ChildItem -LiteralPath $path -File -Recurse)) {
    $data[$file.FullName.Substring($path.Length + 1)] = (Get-FileHash -LiteralPath $file.FullName).Hash
  }
  return $data
}
function Compare-Tree($path, $expected) {
  $tree = Read-Tree $path
  $missing = @($expected.Keys | Where-Object { $tree[$_] -ne $expected[$_] }).Count
  return "$missing/$($expected.Count)"
}
function Read-Registration {
  $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
  $entry = Get-ItemProperty $key | Where-Object { $_.DisplayName -eq 'Oyakata' } | Select-Object -First 1
  $protocol = Get-Item 'HKCU:\Software\Classes\oyakata\shell\open\command' -ErrorAction SilentlyContinue
  $shell = New-Object -ComObject WScript.Shell
  $links = @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'), "$env:APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
  $targets = foreach ($dir in $links) {
    $link = Join-Path $dir 'Oyakata.lnk'
    if (Test-Path -LiteralPath $link) { $shell.CreateShortcut($link).TargetPath -eq $exe } else { 'absent' }
  }
  return [ordered]@{ version=$entry.DisplayVersion; uninstall=($entry.UninstallString -like "*$folder\Uninstall Oyakata.exe*"); protocol=($null -ne $protocol -and $protocol.GetValue('') -eq ('"' + $exe + '" "%1"')); desktop=$targets[0]; start=$targets[1]; pin=$targets[2] }
}
function Invoke-Installer($path, $params) {
  $job = Start-Process -FilePath $path -ArgumentList $params -PassThru -WindowStyle Hidden -Wait
  if ($job.ExitCode) { throw "Unexpected installer exit $($job.ExitCode)" }
}

$payload = Read-Tree (Resolve-Path 'dist/win-unpacked').Path
$bytes = (Get-ChildItem dist/win-unpacked -File -Recurse | Measure-Object Length -Sum).Sum
$oldBytes = (Get-Item $old).Length
$newBytes = (Get-Item $new).Length
$signatures = @($old, $new, 'dist/win-unpacked/Oyakata.exe') | ForEach-Object { (Get-AuthenticodeSignature $_).Status.ToString() }
Write-Output "Inputs: $oldBytes -> $newBytes, unpacked $bytes, signatures $signatures"
function Invoke-Trial([string]$phase) {
  if (Test-Path -LiteralPath $ready) { Remove-Item -LiteralPath $ready }
  $env:TRIAL_POINT = $phase
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $held = $null
  $absent = 0
  $missingAt = -1
  $maxGap = 0
  $killed = $false
  try {
    if ($phase -eq 'held') { $held = [IO.File]::Open($exe, 'Open', 'Read', 'Read') }
    $process = Start-Process -FilePath $new -ArgumentList '/S','--updated' -WindowStyle Hidden -PassThru
    while (!$process.HasExited) {
      $now = $timer.ElapsedMilliseconds
      if (![IO.File]::Exists($exe)) {
        if ($missingAt -eq -1) { $missingAt = $now }
        $absent++
      } elseif ($missingAt -ne -1) {
        $maxGap = [Math]::Max([long]$maxGap, [long]($now - $missingAt))
        $missingAt = -1
      }
      if ([IO.File]::Exists($ready)) {
        $process.Kill($true)
        $process.WaitForExit()
        $killed = $true
        break
      }
      if ($now -gt 240000) { $process.Kill($true); throw "Timeout $phase" }
      Start-Sleep -Milliseconds 10
    }
  } finally {
    if ($held) { $held.Dispose() }
  }
  $timer.Stop()
  Start-Sleep -Milliseconds 750
  $entry = Read-Registration
  $outcome = [ordered]@{phase=$phase; ms=$timer.ElapsedMilliseconds; killed=$killed; exit=$process.ExitCode; canStart=[IO.File]::Exists($exe); missingSamples=$absent; longestObservedGapMs=$maxGap; previous=(Test-Path $prior); staged=(Test-Path $next); oldChanged=(Compare-Tree $folder $baseline); newChanged=(Compare-Tree $folder $payload); registered=$entry; defender=(Read-Detections)}
  Write-Output ($outcome | ConvertTo-Json -Compress)
  if ($phase -in 'expanded','between','swapped' -and !$killed) { throw "Marker not reached: $phase" }
}

foreach ($phase in 'control','normal','incomplete','expanded','between','swapped','rollback','held') {
  Invoke-Installer $old @('/S')
  if (!(Test-Path -LiteralPath $exe)) { throw 'Missing baseline' }
  $baseline = Read-Tree $folder
  Write-Output "Baseline $phase, files $($baseline.Count), defender $(Read-Detections), registration $(Read-Registration | ConvertTo-Json -Compress)"
  Invoke-Trial $phase
  if ($phase -notin 'control','normal') { Invoke-Trial "retry-$phase" }
  if ((Compare-Tree $folder $payload) -ne "0/$($payload.Count)") { throw 'Incomplete new installation' }
  if ((Read-Registration).version -ne '98.0.1') { throw 'Wrong registered version' }
  Invoke-Installer "$folder\Uninstall Oyakata.exe" @('/S')
  for ($i=0; $i -lt 60 -and (Test-Path -LiteralPath $exe); $i++) { Start-Sleep -Seconds 1 }
  Start-Sleep -Seconds 2
  Write-Output "Removed $phase, folder $(Test-Path $folder), next $(Test-Path $next), previous $(Test-Path $prior), registration $(Read-Registration | ConvertTo-Json -Compress)"
  if (Test-Path -LiteralPath $exe) { throw 'Uninstall failed' }
}
Start-Sleep -Seconds 5
Write-Output "Finished with $(Read-Detections) observed Defender events"
