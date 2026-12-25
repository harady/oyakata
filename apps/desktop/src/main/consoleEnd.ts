// Ends a program the app started together with everything that runs in its console (Windows).
//
// `taskkill /T` follows which program started which. A shell from Git for Windows breaks that line:
// to run a program it starts a copy of itself, which starts the program and ends, so the program's
// parent is gone and `taskkill /T` passes it over. A Git hook that runs another script (as hook
// managers do) or `sleep` went on running after git was ended, and held git's output open.
//
// Every program started through hiddenChild.ts has a console of its own, with no window, and what it
// starts shares it unless it asks for another. So what is in the console is ended, and the trees of
// those too, for the ones that asked for another. The console's own program (conhost.exe) is left to end
// by itself: without it, nobody could see what is still in the console.
import type { ChildProcess } from 'node:child_process'
import { killTree, killTreesSync } from '../shared/childEnd.ts'
import { spawnHidden, spawnSyncHidden } from '../shared/hiddenChild.ts'

/**
 * Joins the console of each program given and ends what is in it, looking again until it is alone
 * there: a shell ended while it starts a program can leave one more. Being in the console itself, it
 * can go on looking once the program given has ended. A program given can end before it is looked at, and
 * its number go to another: it is opened first, which keeps the number its own, and passed over unless the
 * app started it: that one is not to be ended in another way either. What is found is opened before it is
 * ended for the same reason. It fails, ending nothing, when the app is in that console. It writes the
 * numbers of the app's own it could not end. What it asks of Windows is declared without Add-Type, whose
 * compiler takes a while.
 */
const END_CONSOLES = `$ErrorActionPreference = 'Stop'
$type = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Consoles'), 'Run').DefineDynamicModule('Consoles').DefineType('Consoles', 'Public,Class')
foreach ($call in @(
  @('FreeConsole', 'kernel32.dll', [bool], @()),
  @('AttachConsole', 'kernel32.dll', [bool], @([int])),
  @('GetConsoleProcessList', 'kernel32.dll', [int], @([int[]], [int])),
  @('OpenProcess', 'kernel32.dll', [IntPtr], @([int], [bool], [int])),
  @('NtQueryInformationProcess', 'ntdll.dll', [int], @([IntPtr], [int], [long[]], [int], [IntPtr]))
)) { $type.DefinePInvokeMethod($call[0], $call[1], 'Public,Static,PinvokeImpl', 'Standard', $call[2], [Type[]]$call[3], 'Winapi', 'Auto').SetImplementationFlags('PreserveSig') }
$windows = $type.CreateType()
$left = @()
$clock = [Diagnostics.Stopwatch]::StartNew()
foreach ($id in @(GIVEN)) {
  [void]$windows::FreeConsole()
  # Never closed: held until this script ends.
  $held = $windows::OpenProcess(0x1000, $false, $id)
  $about = New-Object 'long[]' 6
  if ($held -eq [IntPtr]::Zero -or $windows::NtQueryInformationProcess($held, 0, $about, 48, [IntPtr]::Zero) -ne 0 -or $about[5] -ne ASKS) { continue }
  if (-not $windows::AttachConsole($id)) {
    try { [void][Diagnostics.Process]::GetProcessById($id); $left += $id } catch {}
    continue
  }
  while ($true) {
    $list = New-Object 'int[]' 4096
    $count = $windows::GetConsoleProcessList($list, 4096)
    if ($count -lt 1 -or $count -gt 4096) { $left += $id; break }
    $others = @($list[0..($count - 1)] | Where-Object { $_ -ne $PID })
    if ($others -contains ASKS) { throw 'The app is in that console' }
    if (-not $others) { break }
    if ($clock.Elapsed.TotalSeconds -gt 20) { $left += $id; break }
    # Those started first go first: a script whose program ended would go on to its next line.
    [array]::Reverse($others)
    $open = @{}
    foreach ($one in $others) { try { $program = [Diagnostics.Process]::GetProcessById($one); [void]$program.Handle; $open[$one] = $program } catch {} }
    # Opened, a number stays its own: those still in the console are the ones that were found there.
    $count = $windows::GetConsoleProcessList($list, 4096)
    if ($count -lt 1 -or $count -gt 4096) { $left += $id; break }
    $still = @($list[0..($count - 1)])
    $others = @($others | Where-Object { $open.ContainsKey($_) -and $still -contains $_ })
    if (-not $others) { Start-Sleep -Milliseconds 20; continue }
    $all = @{}
    try { Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate | ForEach-Object { $all[[int]$_.ProcessId] = $_ } } catch {}
    $end = New-Object Collections.ArrayList (, $others)
    for ($i = 0; $i -lt $end.Count; $i++) {
      $by = $all[[int]$end[$i]]
      if ($by) { foreach ($one in $all.Values) { if ($one.ParentProcessId -eq $by.ProcessId -and $one.CreationDate -ge $by.CreationDate -and $one.Name -ne 'conhost.exe' -and [int]$one.ProcessId -ne $PID -and -not $end.Contains([int]$one.ProcessId)) { [void]$end.Add([int]$one.ProcessId) } } }
    }
    foreach ($one in $end) {
      if ($open.ContainsKey($one)) { continue }
      try {
        $program = [Diagnostics.Process]::GetProcessById($one)
        [void]$program.Handle
        if ([Math]::Abs(($program.StartTime - $all[$one].CreationDate).TotalMilliseconds) -lt 5) { $open[$one] = $program }
      } catch {}
    }
    foreach ($one in $end) { if ($open.ContainsKey($one)) { try { $open[$one].Kill() } catch {} } }
    Start-Sleep -Milliseconds 20
  }
}
[Console]::Out.Write($left -join ' ')
exit [int]($left.Count -gt 0)`

function endConsolesArgs(pids: readonly number[]): string[] {
  const script = END_CONSOLES.replace('GIVEN', pids.join(', ')).replaceAll('ASKS', String(process.pid))
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
}

/**
 * Ends a program the app started, and what it and its scripts started. Does not wait for it to end.
 * `group`: elsewhere than on Windows it was started `detached` (see killTree).
 */
export function endWithConsole(child: ChildProcess, options: { group?: boolean } = {}): void {
  if (process.platform !== 'win32') {
    killTree(child, options)
    return
  }
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const ends = spawnHidden('powershell', endConsolesArgs([child.pid]), { stdio: 'ignore' })
  // It could not start or do it (killTree leaves alone one that has ended).
  ends.on('error', () => killTree(child, options))
  ends.on('exit', (code) => code !== 0 && killTree(child, options))
}

/** The same for programs still running as the app ends (Windows), waited for. */
export function endWithConsolesSync(pids: readonly number[]): void {
  if (!pids.length) return
  const did = spawnSyncHidden('powershell', endConsolesArgs(pids), { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 30_000 })
  if (did.status === 0) return
  // Those it says, or all when it could not start or go through.
  const left = String(did.stdout ?? '').split(' ').map(Number)
  const said = pids.filter((pid) => left.includes(pid))
  killTreesSync(said.length ? said : pids)
}
