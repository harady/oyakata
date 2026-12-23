// Starts a vendor CLI once to read what it prints (a usage reading), hidden, at a low priority, and
// ends it and everything it started on every exit path. Used by agyUsage.ts and claudeUsage.ts.

import { killTree } from '../shared/childEnd'
import { spawnHidden } from '../shared/hiddenChild'
import { endsWithApp, runHidden } from './hiddenRun'
import type { pipeCommand } from './pipeCommand'

export const OUTPUT_LIMIT = 512 * 1024

/** The hidden shell joins a kill-on-close job before it starts the CLI. The job includes helpers
 * even if the CLI exits first or a helper opens its own console. The job handle stays in this shell. */
const WINDOWS_PROBE = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class UsageJob {
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
    public long ProcessTime, JobTime;
    public uint Flags;
    public UIntPtr MinSet, MaxSet;
    public uint Active;
    public UIntPtr Affinity;
    public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
    public BasicLimits Basic;
    public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  public static bool Enter() {
    var job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    if (job == IntPtr.Zero) return false;
    var limits = new ExtendedLimits();
    limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    var size = Marshal.SizeOf(limits);
    var buffer = Marshal.AllocHGlobal(size);
    bool assigned;
    try {
      Marshal.StructureToPtr(limits, buffer, false);
      assigned = SetInformationJobObject(job, 9, buffer, (uint)size) &&
        AssignProcessToJobObject(job, GetCurrentProcess());
    } finally {
      Marshal.FreeHGlobal(buffer);
    }
    if (!assigned) CloseHandle(job);
    return assigned;
  }
}
'@
if (-not [UsageJob]::Enter()) { exit 1 }
$probe = ConvertFrom-Json $env:OYAKATA_PROBE
Remove-Item Env:OYAKATA_PROBE
$probeArgs = @($probe.args)
if ($probe.closeInput) { $null | & $probe.file @probeArgs } else { & $probe.file @probeArgs }
exit $LASTEXITCODE
`
const encodedProbe = Buffer.from(WINDOWS_PROBE, 'utf16le').toString('base64')

export type Program = ReturnType<typeof pipeCommand>

/** Captures bounded UTF-8, then closes the process group/job on every exit path. */
export function probe(program: Program, extra: string[], env: NodeJS.ProcessEnv, timeout: number, options: { cwd?: string; closeInput?: boolean } = {}): Promise<{ text: string; code: number | null }> {
  return new Promise((resolve) => {
    const args = [...program.args, ...extra]
    const chunks: Buffer[] = []
    let bytes = 0
    let settled = false
    let stop: () => void
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      stop()
      resolve({ code, text: Buffer.concat(chunks).toString('utf8') })
    }
    const take = (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > OUTPUT_LIMIT) finish(null)
      else chunks.push(chunk)
    }
    const timer = setTimeout(() => finish(null), timeout)
    if (process.platform === 'win32') {
      const run = runHidden(`powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encodedProbe}`, {
        cwd: options.cwd, env: { ...env, OYAKATA_PROBE: JSON.stringify({ file: program.file, args, closeInput: !!options.closeInput }) }, stderr: true,
      })
      stop = () => run.kill()
      run.onData(take)
      run.onExit((code) => {
        // A normal exit already closed the job. The pseudoconsole is needed only to stop it early.
        if (code !== null) stop = () => {}
        finish(code)
      })
    } else {
      const child = spawnHidden('nice', ['-n', '10', program.file, ...args], { cwd: options.cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      // A reading the app quits before does not stay after it.
      endsWithApp(child, true)
      // The whole process group, which may outlive the program itself.
      stop = () => killTree(child, { group: true })
      child.stdout?.on('data', take)
      child.stderr?.on('data', take)
      child.on('error', () => finish(null))
      child.on('close', finish)
    }
  })
}
