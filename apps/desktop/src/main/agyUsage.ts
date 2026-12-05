import { homedir } from 'node:os'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileHidden, spawnHidden } from '../shared/hiddenChild'
import { parseAgyUsage, sessionEnv, type VendorUsage } from '@oyakata/core'
import { isTestRun, runHidden } from './hiddenRun'
import { pipeCommand } from './pipeCommand'

const USAGE_ARGS = ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s']
const OUTPUT_LIMIT = 512 * 1024
const CREDENTIAL_NAME = 'gemini:antigravity'
const MIN_GAP = 5 * 60_000
const REFRESH_AGE = 15 * 60_000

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
$probe = ConvertFrom-Json $env:OYAKATA_AGY_PROBE
Remove-Item Env:OYAKATA_AGY_PROBE
$probeArgs = @($probe.args)
& $probe.file @probeArgs
exit $LASTEXITCODE
`
const encodedProbe = Buffer.from(WINDOWS_PROBE, 'utf16le').toString('base64')

function identityQuery(file: string, args: string[], hasItem: (output: string) => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    execFileHidden(file, args, { timeout: 3_000, maxBuffer: 16_384 }, (error, out) => resolve(!error && hasItem(out)))
  })
}

/** Check only the store's metadata. Its secret is left for the CLI to use itself. */
async function hasSignIn(): Promise<boolean> {
  const testHome = process.env.OYAKATA_ANTIGRAVITY_HOME
  if (isTestRun()) return !!testHome && existsSync(join(testHome, 'antigravity-oauth-token'))
  if (existsSync(join(homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token'))) return true
  if (process.platform === 'win32')
    return identityQuery('cmdkey.exe', ['/list:' + CREDENTIAL_NAME], (out) => out.toLowerCase().includes(CREDENTIAL_NAME))
  if (process.platform === 'darwin')
    return identityQuery('/usr/bin/security', ['find-generic-password', '-s', 'gemini', '-a', 'antigravity'], () => true)
  if (process.platform === 'linux')
    return identityQuery('gdbus', ['call', '--session', '--dest', 'org.freedesktop.secrets',
      '--object-path', '/org/freedesktop/secrets', '--method', 'org.freedesktop.Secret.Service.SearchItems',
      "{'service': 'gemini', 'username': 'antigravity'}"], (out) => /^\(\[\s*(?:objectpath )?'\/org\/freedesktop\/secrets\//.test(out))
  return false
}

type Program = ReturnType<typeof pipeCommand>

/** Captures bounded UTF-8, then closes the process group/job on every exit path. */
function probe(program: Program, extra: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<{ text: string; code: number | null }> {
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
        env: { ...env, OYAKATA_AGY_PROBE: JSON.stringify({ file: program.file, args }) }, stderr: true,
      })
      stop = () => run.kill()
      run.onData(take)
      run.onExit((code) => {
        // A normal exit already closed the job. The pseudoconsole is needed only to stop it early.
        if (code !== null) stop = () => {}
        finish(code)
      })
    } else {
      const child = spawnHidden('nice', ['-n', '10', program.file, ...args], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      stop = () => {
        if (!child.pid) return
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // The whole process group has already gone.
        }
      }
      child.stdout?.on('data', take)
      child.stderr?.on('data', take)
      child.on('error', () => finish(null))
      child.on('close', finish)
    }
  })
}

let lastAttempt: { command: string; at: number } | undefined
let active: Promise<VendorUsage | null> | undefined
let checked: { fingerprint: string; supported: boolean } | undefined
let needsSignIn: string | undefined

/** One foreground refresh at a time. The minimum applies to attempts, including failed ones. */
export function readAgyUsage(command: string, force: boolean, inFront: () => boolean): Promise<VendorUsage | null> | undefined {
  if (!inFront()) return
  if (active) return
  const now = Date.now()
  if (lastAttempt?.command === command && now - lastAttempt.at < (force ? MIN_GAP : REFRESH_AGE)) return
  if (needsSignIn === command && !force) return
  lastAttempt = { command, at: now }
  active = ask(command, inFront).finally(() => { active = undefined })
  return active
}

async function ask(command: string, inFront: () => boolean): Promise<VendorUsage | null> {
  const env = { ...sessionEnv(process.env), AGY_CLI_DISABLE_AUTO_UPDATE: 'true', NO_COLOR: '1' }
  const empty = (state: VendorUsage['state']): VendorUsage => ({ vendor: 'antigravity', state, windows: [], readAt: Date.now() })
  try {
    const program = pipeCommand(command, env)
    if (!await hasSignIn()) return empty('signed-out')
    if (!inFront()) return null
    const stat = statSync(program.file)
    const fingerprint = JSON.stringify([command, program.file, stat.size, stat.mtimeMs])
    if (checked?.fingerprint !== fingerprint) {
      const result = await probe(program, ['--version'], env, 12_000)
      const match = /(?:^|\s)v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?=$|\s)/m.exec(result.text)
      const major = Number(match?.[1])
      const minor = Number(match?.[2])
      const patch = Number(match?.[3])
      const supported = result.code === 0 && (major > 1 || (major === 1 && (minor > 1 ||
        (minor === 1 && (patch > 11 || (patch === 11 && !match?.[4]))))))
      // Only a supported version is remembered. The file checked may be Node itself (a script, or an
      // npm shim), which does not change when the CLI is updated, so an older one is asked again on
      // the next attempt (spaced by the gaps above) and an update is seen without a restart.
      checked = supported ? { fingerprint, supported } : undefined
      if (!supported) return null
    }
    if (!checked?.supported || !inFront()) return null
    const result = await probe(program, USAGE_ARGS, env, 30_000)
    const usage = parseAgyUsage(result.text, Date.now())
    if (usage.state === 'signed-out') {
      needsSignIn = command
      return usage
    }
    if (needsSignIn === command && usage.state === 'ok') needsSignIn = undefined
    return result.code === 0 ? usage : empty('unavailable')
  } catch {
    return null
  }
}
