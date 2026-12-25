// Ends a program the app started together with everything that runs in its console (Windows).
//
// `taskkill /T` follows which program started which. A shell from Git for Windows breaks that line:
// to run a program it starts a copy of itself, which starts the program and ends, so the program's
// parent is gone and `taskkill /T` passes it over. A Git hook that runs another script (as hook
// managers do) or `sleep` went on running after git was ended, and held git's output open.
//
// Every program started through hiddenChild.ts has a console of its own, with no window, and what it
// starts shares it unless it asks for another. So what is in the console is ended, and the trees of
// those too, for the ones that asked for another.
import type { ChildProcess } from 'node:child_process'
import { killTree, killTreesSync } from '../shared/childEnd.ts'
import { spawnHidden, spawnSyncHidden } from '../shared/hiddenChild.ts'

/**
 * Joins the console of each program given and ends what is in it, looking again until it is alone
 * there: a shell ended while it starts a program can leave one more. Being in the console itself, it
 * can go on looking once the program given has ended. It fails, ending nothing, when the app is in that
 * console. What it asks of Windows is declared without Add-Type, whose compiler takes a while.
 */
const END_CONSOLES = `$ErrorActionPreference = 'Stop'
$type = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Consoles'), 'Run').DefineDynamicModule('Consoles').DefineType('Consoles', 'Public,Class')
foreach ($call in @(
  @('FreeConsole', [bool], @()),
  @('AttachConsole', [bool], @([int])),
  @('GetConsoleProcessList', [int], @([int[]], [int]))
)) { $type.DefinePInvokeMethod($call[0], 'kernel32.dll', 'Public,Static,PinvokeImpl', 'Standard', $call[1], [Type[]]$call[2], 'Winapi', 'Auto').SetImplementationFlags('PreserveSig') }
$windows = $type.CreateType()
$left = $false
$clock = [Diagnostics.Stopwatch]::StartNew()
foreach ($id in @(GIVEN)) {
  [void]$windows::FreeConsole()
  if (-not $windows::AttachConsole($id)) { $left = $true; continue }
  while ($true) {
    $list = New-Object 'int[]' 4096
    $count = $windows::GetConsoleProcessList($list, 4096)
    if ($count -lt 1 -or $count -gt 4096) { $left = $true; break }
    $others = @($list[0..($count - 1)] | Where-Object { $_ -ne $PID })
    if ($others -contains ASKS) { throw 'The app is in that console' }
    if (-not $others) { break }
    if ($clock.Elapsed.TotalSeconds -gt 20) { $left = $true; break }
    $end = New-Object Diagnostics.ProcessStartInfo 'taskkill', ('/F /T ' + (($others | ForEach-Object { "/PID $_" }) -join ' '))
    $end.UseShellExecute = $false
    $end.RedirectStandardOutput = $end.RedirectStandardError = $true
    $ending = [Diagnostics.Process]::Start($end)
    [void]$ending.StandardError.ReadToEndAsync()
    [void]$ending.StandardOutput.ReadToEnd()
    $ending.WaitForExit()
    foreach ($one in $others) { try { [Diagnostics.Process]::GetProcessById($one).Kill() } catch {} }
  }
}
exit [int]$left`

function endConsolesArgs(pids: readonly number[]): string[] {
  const script = END_CONSOLES.replace('GIVEN', pids.join(', ')).replace('ASKS', String(process.pid))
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
  const did = spawnSyncHidden('powershell', endConsolesArgs(pids), { stdio: 'ignore', timeout: 30_000 })
  if (did.status !== 0) killTreesSync(pids)
}
