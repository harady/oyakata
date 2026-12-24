// End-to-end check that what `oyakata session send` holds for an agent at work outlives a restart:
// kept when the app goes (the session host left running, as an update leaves it), typed in once
// the agent, run on by the host and not taken up by any window yet, is at rest (however long ago
// it was sent: the app was gone a moment); one kept while the app was closed long ago dropped, its
// sender told; and kept as well when quitting stops the agents, typed in once the
// agent is started again. Drives a build of the app with Playwright.
//
//   pnpm build && node e2e/held-mail.e2e.mjs
//
// Runs hidden like layout.e2e.mjs. One pane, its tabs a shell (in front), a stand-in for Claude
// Code ("Lead", its turns told through the app's real hooks) and a stand-in for Codex ("Codex
// lane", the sender), the two behind. Each stand-in writes down what is pasted into it.

import { _electron as electron, chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { giveCue, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('held-')
const out = (who, what) => join(userData, `${who}.${what}.txt`)
const read = (who, what) => (existsSync(out(who, what)) ? readFileSync(out(who, what), 'utf8').replace(/\r\n?/g, '\n') : '')
const heldFile = join(userData, 'held-messages.json')
const heldNow = () => {
  try {
    return JSON.parse(readFileSync(heldFile, 'utf8')).messages
  } catch {
    return null
  }
}

// The stand-in. As Claude Code ('claude'): draws its input box, tells its turns through the hooks
// the app passes with --settings, and works on while a file says so. As Codex ('codex'): at rest
// except for the short turns started by notices received in its terminal.
// Each writes its address for the oyakata command when it starts.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [who, ...args] = process.argv.slice(2)
// The app also runs the command to ask about sign-in: no start of a session, so it leaves no trace.
// The usage reading starts it too (--version, -p /usage), and so does reading Codex's models (debug models):
// none must take the cue meant for a session, nor write over the address a session wrote.
if (args[0] === 'auth' || args[0] === 'login' || args[0] === 'debug' || args[0] === '--version' || args.includes('-p')) process.exit(0)
const out = (what) => join(process.env.OYAKATA_E2E_OUT, who + '.' + what + '.txt')
writeFileSync(out('url'), process.env.OYAKATA_CLI_URL ?? '')
appendFileSync(out('started'), 'started\\n')
const settingsAt = args.indexOf('--settings')
const hooks = settingsAt >= 0 ? JSON.parse(readFileSync(args[settingsAt + 1], 'utf8')).hooks ?? {} : {}
const relay = join(process.env.OYAKATA_E2E_OUT, 'session-hooks', process.env.OYAKATA_SESSION_ID ?? '', process.platform === 'win32' ? 'codex-hook.cmd' : 'codex-hook.sh')
const codexHookUrl = who === 'codex' && existsSync(relay) ? /["'](http:[^"']+)["']/.exec((readFileSync(relay, 'utf8') + (existsSync(relay.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(relay.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
const hook = (name) => {
  const url = codexHookUrl ?? hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: 'stand-in-' + who }) }).catch(() => {}) : Promise.resolve()
}
const box = () => {
  const width = process.stdout.columns || 80
  const rule = '\\u2500'.repeat(width)
  process.stdout.write('\\r\\n' + rule + '\\u276f ' + '\\x1b[2mTry "fix typecheck errors"\\x1b[22m' + '\\r\\n' + rule + '  [model]\\r\\n')
}
process.stdout.write('\\x1b[?2004h' + who + ' stand-in ready\\r\\n')
if (who === 'claude') box()
else process.stdout.write('› ')
let buf = ''
let working = false
let pasted = ''
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  if (buf.includes('\\x1b[200~') && !buf.includes('\\x1b[201~')) return
  const end = buf.indexOf('\\x1b[201~')
  if (end >= 0) {
    pasted = buf.slice(0, end).replace(/^[\\s\\S]*\\x1b\\[200~/, '')
    appendFileSync(out('paste'), pasted + '\\n----\\n')
    buf = buf.slice(end + 6)
  }
  if (!buf.includes('\\r')) return
  buf = ''
  if (!pasted) return
  const last = pasted
  pasted = ''
  appendFileSync(out('enter'), 'enter\\n')
  process.stdout.write('\\r\\n(got ' + last.length + ' characters)\\r\\n')
  if (who === 'claude') {
    void hook('UserPromptSubmit').then(() => {
      if (!working) setTimeout(() => void hook('Stop').then((reply) => {
        box()
        if (reply?.ok) appendFileSync(out('settled'), last + '\\n----\\n')
      }), 300)
    })
  } else {
    process.stdout.write('› ')
    // A notice starts a turn too. Report it so the next notice waits for its Stop hook.
    void hook('UserPromptSubmit').then(() => hook('Stop')).then((reply) => {
      if (reply?.ok) appendFileSync(out('settled'), last + '\\n----\\n')
    })
  }
})
// Told by the test through a file: 'work' starts a long turn, 'stop' ends it.
setInterval(() => {
  const cue = out('cue')
  if (!existsSync(cue)) return
  const what = readFileSync(cue, 'utf8').trim()
  rmSync(cue)
  // A long turn, its input box covered meanwhile (a screen of its own over it): what is sent for
  // it waits for the turn's end (session-send checks one going into a turn as it works).
  if (what === 'work') {
    working = true
    process.stdout.write('\\x1b[3J\\x1b[2J\\x1b[Hworking...\\r\\n')
    void hook('UserPromptSubmit')
  }
  if (what === 'stop') {
    working = false
    void hook('Stop').then(box)
  }
}, 100)
`,
)
const cue = (who, what) => giveCue(out(who, 'cue'), what)

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_console', vendor: 'shell', cwd: work, title: 'Console', createdAt: 3 },
      { id: 's_lead', vendor: 'claude', cwd: work, title: 'Lead', createdAt: 2, launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' },
      { id: 's_codex', vendor: 'codex', cwd: work, title: 'Codex lane', createdAt: 1, launch: { permission: 'full-access' }, chosenPermission: 'full-access' },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_console', tabs: ['s_console', 's_lead', 's_codex'] } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${standIn}' claude`, codex: `node '${standIn}' codex` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, timeout = 15_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) if (await fn()) return true
  return false
}
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const hostOf = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'session-host.json'), 'utf8')).pid
  } catch {
    return 0
  }
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_')))
const appEnv = {
  ...env,
  OYAKATA_USER_DATA: userData,
  OYAKATA_HIDDEN: '1',
  OYAKATA_LANGUAGE: 'en',
  CLAUDE_CONFIG_DIR: join(userData, 'claude-home'),
  CODEX_HOME: join(userData, 'codex-home'),
  OYAKATA_E2E_OUT: userData,
}

// The app is started here and driven over its debugging port (the driver that starts an app ends
// what the app started with it, the host among them). `keep`: quitting leaves the host running.
let nextPort = 9950 + Math.floor(Math.random() * 40)
const launch = async (keep) => {
  const port = nextPort++
  const proc = spawn(electronPath, [appDir, ...rootArgs, `--remote-debugging-port=${port}`], {
    env: { ...appEnv, ...(keep ? { OYAKATA_KEEP_SESSIONS: '1' } : {}) },
    stdio: 'ignore',
  })
  let browser = null
  await until(async () => {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)
    return !!browser
  }, 30_000)
  let page = null
  await until(() => (page = browser?.contexts()[0]?.pages().find((p) => !p.url().endsWith('previous.html')) ?? null), 20_000)
  // Quitting while Lead works asks first: yes.
  page.on('dialog', (d) => void d.accept().catch(() => {}))
  await page.locator('.sidebar').waitFor({ timeout: 20_000 })
  return { proc, browser, page }
}
const quit = async ({ proc, browser, page }) => {
  // Electron can quit before the renderer answers. Wait for this instance to exit and let
  // Playwright disconnect without waiting for the closed browser's reply (as in host.e2e.mjs).
  void page.evaluate(() => window.oyakata.menuAction('quit')).catch(() => {})
  const exited = await until(() => proc.exitCode !== null || proc.signalCode !== null, 30_000)
  void browser.close().catch(() => {})
  if (!exited) throw new Error(`App ${proc.pid} did not quit`)
}
const statusOf = (page, title) => page.locator('.sidebar .session', { hasText: title }).first().locator('.status').getAttribute('title').catch(() => null)
/** `oyakata <args>`, run in the Codex stand-in's session (its own address). */
const asCodex = (...args) =>
  fetch(read('codex', 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_codex', cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
/** The same, run in Lead's session. */
const asLead = (...args) =>
  fetch(read('claude', 'url').trim(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: 's_lead', cwd: work, args }) }).then(
    (r) => r.json(),
    (e) => ({ ok: false, message: String(e) }),
  )
const typedInLead = (text) => (read('claude', 'paste').match(new RegExp(text, 'g')) ?? []).length

let host = 0
try {
  // 1. Held while Lead works; the app goes, leaving the host (and Lead, at work) running.
  {
    const run = await launch(true)
    check('both stand-ins start (tabs behind the shell)', await until(() => read('claude', 'started') && read('codex', 'url'), 40_000))
    check('Lead shows as started', await until(async () => !['Not started', null].includes(await statusOf(run.page, 'Lead')), 20_000), String(await statusOf(run.page, 'Lead')))
    cue('claude', 'work')
    check('Lead works', await until(async () => (await statusOf(run.page, 'Lead')) === 'Working'), String(await statusOf(run.page, 'Lead')))
    const held = await asCodex('session', 'send', '--to', 'Lead', '--message', 'Kept across a restart')
    check('a message to Lead at work is held, no longer saying it is lost if the app quits', held.ok && held.message === 'Held for "Lead": typed in once its input box is free (into the turn it is working on) or its turn is over; this session is told when it is', JSON.stringify(held))
    check(
      'it is kept in the data folder',
      await until(() => heldNow()?.length === 1 && heldNow()[0].to === 's_lead' && heldNow()[0].from?.id === 's_codex' && heldNow()[0].text.endsWith('Kept across a restart')),
      JSON.stringify(heldNow()),
    )
    host = hostOf()
    await quit(run)
  }
  check('the host runs on after the app went', host > 0 && alive(host), String(host))
  check('what is held is still kept: the sessions let go as the app went did not drop it', heldNow()?.length === 1, JSON.stringify(heldNow()))
  check('the sender was not told it was lost', !read('codex', 'paste').includes('not delivered'), read('codex', 'paste').slice(-300))

  // The file says when the app went (written as it went). One sent long before, in it, goes in all
  // the same: the app was gone only a moment, and Lead ran on with the host. One kept beside it by
  // an earlier run that went long ago (the app closed a long while): too old to type in.
  const left = JSON.parse(readFileSync(heldFile, 'utf8'))
  check('the file says when the app went', typeof left.savedAt === 'number' && Date.now() - left.savedAt < 60_000, String(left.savedAt))
  const longAgo = { to: 's_lead', from: { id: 's_codex', title: 'Codex lane' }, text: '[Oyakata: a test message.]\n\nSent long before, the app gone a moment', at: Date.now() - 2 * 60 * 60_000 }
  writeFileSync(heldFile, JSON.stringify({ ...left, messages: [longAgo, ...left.messages] }))
  const tooOld = { to: 's_lead', from: { id: 's_codex', title: 'Codex lane' }, text: '[Oyakata: a test message.]\n\nToo old to deliver', at: Date.now() - 3 * 60 * 60_000 }
  writeFileSync(join(userData, 'held-messages.json.more-1.json'), JSON.stringify({ messages: [tooOld], savedAt: Date.now() - 2 * 60 * 60_000 }))

  // 2. Opened again on the host left running: Lead and Codex run on there, not taken up by any window.
  {
    const run = await launch(false)
    check('the app finds the host it left', await until(() => hostOf() === host, 20_000), `${hostOf()} ${host}`)
    check(
      'the sender of the one too old is told so (typed into Codex, run on by the host)',
      await until(() => read('codex', 'settled').includes('[Oyakata: your message to the session "Lead" was not delivered: Oyakata restarted while it waited, and an hour passed before the session could take it. Send it again if it is still wanted.]'), 30_000),
      read('codex', 'paste').slice(-300),
    )
    const list = await asCodex('session', 'list')
    check('session list counts Lead, run on by the host, as working (not as not running)', list.ok && /"Lead"\s+Claude\s+Working/.test(list.message), JSON.stringify(list))
    const fromLead = await asLead('session', 'list')
    check('Lead, which no window has taken up, can use the command too', fromLead.ok && /\* "Lead"\s+Claude\s+Working/.test(fromLead.message), JSON.stringify(fromLead))
    await sleep(2500)
    check('nothing is typed into Lead while it works', typedInLead('Kept across a restart') === 0, read('claude', 'paste').slice(-300))
    cue('claude', 'stop')
    check('once its turn is over, the message held across the restart is typed in', await until(() => typedInLead('Kept across a restart') === 1, 30_000), read('claude', 'paste').slice(-300))
    check('and sent with Enter', await until(() => read('claude', 'enter').length > 0))
    check('so is the one sent two hours before, the app gone only a moment', await until(() => typedInLead('Sent long before, the app gone a moment') === 1, 30_000), read('claude', 'paste').slice(-400))
    check('the one too old never reaches Lead', !read('claude', 'paste').includes('Too old to deliver'))
    check('nothing is held any more', await until(() => heldNow()?.length === 0), JSON.stringify(heldNow()))
    check('and the file beside it is gone', await until(() => !existsSync(join(userData, 'held-messages.json.more-1.json'))))

    // 3. Held again, and the app quits as usual, stopping the agents.
    // The previous messages can arrive in one batch or in separate turns. Wait for the Stop
    // acknowledgments covering both messages, so one cannot end the next long turn.
    if (!(await until(async () => {
      const settled = read('claude', 'settled').split('\n')
      return settled.includes('Kept across a restart') &&
        settled.includes('Sent long before, the app gone a moment') &&
        (await statusOf(run.page, 'Lead')) === 'Done'
    }, 30_000))) {
      const detail = read('claude', 'settled').slice(-400)
      await quit(run)
      throw new Error(`The previous two deliveries did not finish: ${detail}`)
    }
    cue('claude', 'work')
    check('Lead works again', await until(async () => (await statusOf(run.page, 'Lead')) === 'Working'), String(await statusOf(run.page, 'Lead')))
    const again = await asCodex('session', 'send', '--to', 'Lead', '--message', 'Kept across a quit')
    check('held again', again.ok && again.message.startsWith('Held for "Lead"'), JSON.stringify(again))
    check('and kept', await until(async () => {
      const messages = heldNow()
      return messages?.length === 1 && messages[0].text.endsWith('Kept across a quit') &&
        (await statusOf(run.page, 'Lead')) === 'Working' && typedInLead('Kept across a quit') === 0
    }), JSON.stringify(heldNow()))
    await quit(run)
  }
  check('quitting as usual ends the host', await until(() => !alive(host), 15_000), String(host))
  check('what is held is still kept after the agents stopped', heldNow()?.length === 1 && heldNow()[0].text.endsWith('Kept across a quit'), JSON.stringify(heldNow()))

  // 4. Opened again with nothing running: Lead starts again, and then takes what waited for it.
  {
    const started = read('claude', 'started').split('\n').filter(Boolean).length
    const run = await launch(false)
    check('Lead is started again', await until(() => read('claude', 'started').split('\n').filter(Boolean).length > started, 40_000))
    check('once it runs, the message kept across the quit is typed in', await until(() => typedInLead('Kept across a quit') === 1, 60_000), read('claude', 'paste').slice(-400))
    check('nothing is held any more', await until(() => heldNow()?.length === 0), JSON.stringify(heldNow()))
    host = hostOf()
    await quit(run)
  }

  // 5. The file held open alone by another program as the app starts (a virus scanner, say): a
  // message held then, the app going before the file can be read, is kept in a file of this run's
  // own beside it, and goes in after the one the file held, and after one an earlier run kept
  // beside it, once the app starts again. Windows: PowerShell holds it.
  if (process.platform === 'win32') {
    await until(() => !host || !alive(host), 15_000)
    const kept = (text, ago, id) => ({ to: 's_lead', from: { id: 's_codex', title: 'Codex lane' }, text: `[Oyakata: a test message.]\n\n${text}`, at: Date.now() - ago, id })
    writeFileSync(heldFile, JSON.stringify({ messages: [kept('Kept while unreadable (old)', 60_000, 'e2e-a')] }))
    const earlier = 'held-messages.json.more-1000000000000.json'
    writeFileSync(join(userData, earlier), JSON.stringify({ messages: [kept('Kept beside it by an earlier run', 30_000, 'e2e-b')] }))
    const locker = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [System.IO.File]::Open('${heldFile}', 'Open', 'ReadWrite', 'None'); Write-Output held; Start-Sleep -Seconds 600`], { stdio: ['ignore', 'pipe', 'ignore'] })
    const letGo = new Promise((r) => locker.once('exit', r))
    try {
      await new Promise((r) => locker.stdout.once('data', r))
      const count = (who) => read(who, 'started').split('\n').filter(Boolean).length
      const before = { claude: count('claude'), codex: count('codex') }
      const run = await launch(false)
      check('with the file held open, both stand-ins start again', await until(() => count('claude') > before.claude && count('codex') > before.codex, 40_000))
      await until(async () => !['Not started', null].includes(await statusOf(run.page, 'Lead')), 20_000)
      cue('claude', 'work')
      check('Lead works', await until(async () => (await statusOf(run.page, 'Lead')) === 'Working'), String(await statusOf(run.page, 'Lead')))
      const sent = await asCodex('session', 'send', '--to', 'Lead', '--message', 'Sent while unreadable (new)')
      check('a message to Lead is held, the sender told so', sent.ok && sent.message.startsWith('Held for "Lead"'), JSON.stringify(sent))
      await quit(run)
    } finally {
      locker.kill()
      await letGo
    }
    const beside = () => readdirSync(userData).filter((n) => n.startsWith('held-messages.json.more-'))
    check('gone before the file could be read: the file is left as it was', await until(() => heldNow()?.length === 1 && heldNow()[0].text.endsWith('(old)'), 5_000), JSON.stringify(heldNow()))
    const own = () => beside().filter((n) => n !== earlier)
    check(
      'the earlier run’s file beside it is left too, and the new one is kept in a file of its own',
      beside().includes(earlier) && own().length === 1 && readFileSync(join(userData, own()[0]), 'utf8').includes('Sent while unreadable (new)'),
      JSON.stringify(beside()),
    )
    const run = await launch(false)
    check('started again, the one the file held goes in', await until(() => typedInLead('Kept while unreadable \\(old\\)') === 1, 60_000), read('claude', 'paste').slice(-400))
    const at = (text) => read('claude', 'paste').indexOf(text)
    check(
      'then the earlier run’s, then the new one: each in the order it was held',
      (await until(() => typedInLead('Kept beside it by an earlier run') === 1 && typedInLead('Sent while unreadable \\(new\\)') === 1, 60_000)) &&
        at('Kept while unreadable (old)') < at('Kept beside it by an earlier run') &&
        at('Kept beside it by an earlier run') < at('Sent while unreadable (new)'),
      read('claude', 'paste').slice(-600),
    )
    check('nothing is held any more, and the file beside it is gone', await until(() => heldNow()?.length === 0 && beside().length === 0), `${JSON.stringify(heldNow())} ${JSON.stringify(beside())}`)
    host = hostOf()
    await quit(run)

    // 6. The app gone a little under an hour; the file held open as it starts, read only once the
    // hour has passed: how long the app was gone counts to when it started, so it still goes in.
    await until(() => !host || !alive(host), 15_000)
    const toldTooOld = () => (read('codex', 'paste').match(/was not delivered: Oyakata restarted while it waited/g) ?? []).length
    const toldBefore = toldTooOld()
    const wroteAt = Date.now()
    writeFileSync(heldFile, JSON.stringify({ messages: [kept('Read late, the app gone under an hour', 30_000, 'e2e-c')], savedAt: wroteAt - (60 * 60_000 - 45_000) }))
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'; $f = [System.IO.File]::Open('${heldFile}', 'Open', 'ReadWrite', 'None'); Write-Output held; Start-Sleep -Seconds 600`], { stdio: ['ignore', 'pipe', 'ignore'] })
    const released = new Promise((r) => holder.once('exit', r))
    // This run quits with its host. Use Playwright's main-process connection to move the clock
    // after startup, while the real file is still locked and the app keeps retrying the read.
    let late
    try {
      try {
        await Promise.race([
          new Promise((r) => holder.stdout.once('data', r)),
          released.then((code) => { throw new Error(`Could not lock the held mail file (exit ${code})`) }),
        ])
        late = await electron.launch({ executablePath: electronPath, args: [appDir], env: appEnv })
        const page = await late.firstWindow()
        page.on('dialog', (d) => void d.accept().catch(() => {}))
        check('with the file held open, Lead starts again', await until(async () => !['Not started', null].includes(await statusOf(page, 'Lead')), 40_000))
        await advanceMainTime(late, 60_000)
      } finally {
        holder.kill()
        await released
      }
      check('read past the hour, it goes in all the same', await until(() => typedInLead('Read late, the app gone under an hour') === 1, 60_000), read('claude', 'paste').slice(-400))
      check('its sender is not told it was too old', toldTooOld() === toldBefore, String(toldTooOld()))
      check('nothing is held any more after it', await until(() => heldNow()?.length === 0), JSON.stringify(heldNow()))
      host = hostOf()
    } finally {
      await late?.close()
    }
  }
} finally {
  await until(() => !host || !alive(host), 15_000)
  if (host && alive(host)) process.kill(host)
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
