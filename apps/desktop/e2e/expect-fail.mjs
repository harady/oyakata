// Runs checks that are expected to fail, for a break made on purpose to see that they notice
// (`expect=fail` in .github/workflows/screen-checks.yml). It ends in success only when every one named
// said `FAIL` about itself and ended in failure.
//
//   node e2e/expect-fail.mjs <names...>          each as run-all.mjs runs it, once
//   node e2e/expect-fail.mjs --ssh <names...>    each as the `ssh` job runs it, on every host it runs it on
//
// A check that passed, or was skipped as the machine has not what it needs, showed nothing: the run is
// red. So it is when a check ended some other way, which says nothing about what it looks for: a
// timeout, a crashed app or page, a console window, an uncaught error (the lines run-all.mjs and
// appEnd.mjs add). A check that runs on two hosts has noticed the break when it fails on one of them,
// as a break may be in what only one has. Over SSH, far-windows runs first on each host, as in that
// job: it leaves there the Node the other checks use. If it fails, theirs say nothing.

import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const OTHER_END = /^FAIL (?:.* was still running after |a console window showed|the app had an error nothing caught)|The app crashed|A page of the app crashed/m

/**
 * How a check that was to fail ended.
 * @param {number | null} code
 * @param {string} log
 * @returns {'failed' | 'passed' | 'skipped' | 'other'}
 */
export function howItEnded(code, log) {
  if (code === 0) return /^skipped: /m.test(log) ? 'skipped' : 'passed'
  return code === 1 && /^FAIL/m.test(log) && !OTHER_END.test(log) ? 'failed' : 'other'
}

/**
 * Whether a check noticed the break, by how it ended on each host.
 * @param {string[]} ends
 */
export const noticed = (ends) => ends.includes('failed') && !ends.includes('other')

/**
 * What the `ssh` job runs, in its order, read from the workflow so that a check added there is known
 * here: the check, its host, its arguments, and what the step does to the machine first.
 * @param {{ run?: string }[]} steps
 * @returns {{ name: string; host: string; args: string[]; before: string }[]}
 */
export function sshRuns(steps) {
  return steps.flatMap(({ run = '' }) => {
    const lines = run.trim().split(/\r?\n/)
    const last = lines.pop() ?? ''
    const found = /^node .*\be2e\/(\S+)\.e2e\.mjs (\S+)$/.exec(last)
    return found ? [{ name: found[1], host: found[2], args: last.split(/\s+/).slice(1), before: lines.join('\n') }] : []
  })
}

/** Runs a command with its output shown as it comes, and gives how it ended with what it said. */
function run(file, args, { env = {}, minutes = 0 } = {}) {
  return new Promise((resolve) => {
    let log = ''
    let timer
    const child = spawn(file, args, { cwd: join(here, '..'), env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    const take = (data) => {
      process.stdout.write(data)
      log += data
    }
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', take)
    const end = (code) => {
      clearTimeout(timer)
      resolve({ code, log: log.replace(/\r/g, '') })
    }
    child.once('error', (err) => {
      take(`${err.message}\n`)
      end(null)
    })
    // Not `close`: what a check leaves running may hold its output open. A moment for the last of it.
    child.once('exit', (code) => setTimeout(end, 1000, code))
    if (minutes) timer = setTimeout(() => {
      take(`FAIL ${args.at(-2)} was still running after ${minutes} minutes and was ended\n`)
      child.kill('SIGKILL')
      end(null)
    }, minutes * 60_000)
  })
}

/** The check that leaves on a host over SSH what the others need there. */
const SSH_FIRST = 'far-windows'

async function main() {
  const asked = process.argv.slice(2)
  const overSsh = asked[0] === '--ssh'
  const names = [...new Set((overSsh ? asked.slice(1) : asked).flatMap((a) => a.split(/\s+/)).filter(Boolean))]
  const ends = new Map(names.map((name) => [name, []]))

  if (overSsh) {
    const { load } = await import('js-yaml')
    const flow = load(readFileSync(join(here, '../../../.github/workflows/screen-checks.yml'), 'utf8'))
    const runs = sshRuns(flow.jobs.ssh.steps)
    const ready = new Set()
    for (const { name, host, args, before } of runs) {
      // Done also when that check is not named: the ones after it run on the machine as it is then.
      if (before) {
        const { code } = await run('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'\n${before}`])
        if (code !== 0) throw new Error(`The machine could not be set up (exit ${code})`)
      }
      const first = name === SSH_FIRST && runs.some((r) => r.host === host && r.name !== name && ends.has(r.name))
      if (!ends.has(name) && !first) continue
      console.log(`\n=== ${name} on ${host}`)
      const { code, log } = await run(process.execPath, args, { minutes: 8 })
      if (first && code === 0) ready.add(host)
      ends.get(name)?.push(name === SSH_FIRST || ready.has(host) ? howItEnded(code, log) : 'other')
    }
  } else {
    for (const name of names) {
      // One run only: a second could end in another way, and leave the first FAIL to decide.
      const { code, log } = await run(process.execPath, [join(here, 'run-all.mjs'), name], { env: { OYAKATA_E2E_AGAIN: '0' } })
      ends.get(name).push(howItEnded(code, log))
    }
  }

  let ok = names.length > 0
  const say = (line) => {
    console.log(line)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`)
  }
  console.log('')
  if (!names.length) say('Expected a check to fail, and it did not: none was named')
  for (const [name, how] of ends) {
    if (noticed(how)) say(`Expected: the check failed (${name}: ${how.join(', ')})`)
    else {
      ok = false
      say(`Expected a check to fail, and it did not: ${name} (${how.join(', ') || 'not run here'})`)
    }
  }
  process.exit(ok ? 0 : 1)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
