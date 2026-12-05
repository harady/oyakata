# The brake for heavy runs on Windows (started by turn.mjs once a run has its turn). While the
# run's processes drive the computer so hard that the person at it cannot use it (the taskbar
# does not answer, or the processors stay above 90 percent for 10 seconds), they are paused;
# they go on once the computer is calm again. It ends with the run, and never leaves one paused.
param([int]$RootPid, [int]$HighPercent = 90, [int]$HighSeconds = 10, [int]$CalmPercent = 75, [int]$CalmSeconds = 5)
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
try {
  while (Get-Process -Id $RootPid -ErrorAction SilentlyContinue) {
    Start-Sleep -Seconds 1
    $s = Get-Busy
    if ($paused.Count -eq 0) {
      if ($s.Stuck -or $s.Load -ge $HighPercent) { $highFor++ } else { $highFor = 0 }
      if ($highFor -ge $HighSeconds) {
        $paused = @(Get-Tree $RootPid | Where-Object { $_ -ne $PID }); Set-Paused $paused $true; $calmFor = 0
        Write-Output "brake: paused $($paused.Count) processes (load $([int]$s.Load)%, taskbar stuck: $($s.Stuck))"
      }
    } else {
      if ((-not $s.Stuck) -and $s.Load -lt $CalmPercent) { $calmFor++ } else { $calmFor = 0 }
      if ($calmFor -ge $CalmSeconds) { Set-Paused $paused $false; $paused = @(); $highFor = 0; Write-Output 'brake: resumed' }
    }
  }
} finally { if ($paused.Count) { Set-Paused $paused $false } }
