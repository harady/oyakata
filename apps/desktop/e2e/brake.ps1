# The brake for heavy runs on Windows (started by turn.mjs once a run has its turn). While the
# run's processes drive the computer so hard that the person at it cannot use it (the taskbar
# does not answer, or the processors stay above 90 percent for 10 seconds), they are paused;
# they go on once the computer is calm again. It ends with the run, and never leaves one paused.
# A pause lasts at most MaxPauseSeconds, even if the computer stays busy (something else may be the
# cause: the run is not to stand still for that), and the next one waits CooldownSeconds. All pauses of
# a run together last at most TotalBudgetSeconds; after that the run is left alone.
param([int]$RootPid, [int]$HighPercent = 90, [int]$HighSeconds = 10, [int]$CalmPercent = 75, [int]$CalmSeconds = 5,
  [int]$MaxPauseSeconds = 30, [int]$CooldownSeconds = 60, [int]$TotalBudgetSeconds = 300)
Add-Type -Namespace Oyakata -Name Suspend -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
'@
function Get-Tree([int]$id) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $out = New-Object System.Collections.Generic.List[int]; $out.Add($id)
  for ($i = 0; $i -lt $out.Count; $i++) { foreach ($c in $all) { if ($c.ParentProcessId -eq $out[$i] -and -not $out.Contains([int]$c.ProcessId)) { $out.Add([int]$c.ProcessId) } } }
  return $out
}
function Set-Paused([int[]]$ids, [bool]$pause) {
  foreach ($id in $ids) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    try { if ($pause) { [void][Oyakata.Suspend]::NtSuspendProcess($p.Handle) } else { [void][Oyakata.Suspend]::NtResumeProcess($p.Handle) } } catch { }
  }
}
function Get-Busy {
  $load = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
  $stuck = $false
  foreach ($e in (Get-Process explorer -ErrorAction SilentlyContinue)) { if (-not $e.Responding) { $stuck = $true } }
  return @{ Load = [double]$load; Stuck = $stuck }
}
$paused = @(); $highFor = 0; $calmFor = 0
$clock = [Diagnostics.Stopwatch]::StartNew(); $pausedAt = 0.0; $pausedTotal = 0.0; $restedAt = -1e9
function Resume-Run($why) {
  Set-Paused $script:paused $false
  $held = $clock.Elapsed.TotalSeconds - $script:pausedAt
  $script:pausedTotal += $held; $script:restedAt = $clock.Elapsed.TotalSeconds
  $script:paused = @(); $script:highFor = 0
  Write-Output "brake: resumed ($why, held $([int]$held)s, $([int]$script:pausedTotal)s in all)"
}
try {
  while (Get-Process -Id $RootPid -ErrorAction SilentlyContinue) {
    Start-Sleep -Seconds 1
    $s = Get-Busy
    $now = $clock.Elapsed.TotalSeconds
    if ($paused.Count -eq 0) {
      if ($pausedTotal -ge $TotalBudgetSeconds -or ($now - $restedAt) -lt $CooldownSeconds) { $highFor = 0; continue }
      if ($s.Stuck -or $s.Load -ge $HighPercent) { $highFor++ } else { $highFor = 0 }
      if ($highFor -ge $HighSeconds) {
        $paused = @(Get-Tree $RootPid | Where-Object { $_ -ne $PID }); Set-Paused $paused $true; $calmFor = 0; $pausedAt = $now
        Write-Output "brake: paused $($paused.Count) processes (load $([int]$s.Load)%, taskbar stuck: $($s.Stuck))"
      }
    } else {
      if ((-not $s.Stuck) -and $s.Load -lt $CalmPercent) { $calmFor++ } else { $calmFor = 0 }
      if ($calmFor -ge $CalmSeconds) { Resume-Run 'calm' }
      elseif (($now - $pausedAt) -ge $MaxPauseSeconds -or $pausedTotal + ($now - $pausedAt) -ge $TotalBudgetSeconds) { Resume-Run 'limit' }
    }
  }
} finally { if ($paused.Count) { Set-Paused $paused $false } }
