// End-to-end check of chats a usage limit stopped, chosen to go on by themselves: the choice is kept
// while the app is closed; they go on before the time the limit resets once the usage read since
// shows room, one at a time; one refused again waits for that time; one not chosen is left alone; and
// a message of the person's on its way is not followed by the app's own. Then with the setting that
// has every chat go on: those stopped before it are left alone, and one goes on three times in a row
// at most. Drives a build of the app
// with Playwright.
//
// No real agent is started: Claude Code's command is set to a small stand-in (written below) that
// speaks its stream mode, and says its limit is reached while a file is there.
//
//   pnpm build && pnpm e2e limit-early-reset

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advanceMainTime } from './testClock.mjs'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('limit-early-')
const claudeConfig = join(userData, 'claude')
mkdirSync(claudeConfig)
const roomFile = join(userData, 'room.json')
writeFileSync(roomFile, JSON.stringify({ freeMB: 20_000, totalMB: 60_000, busy: 0.1 }))
/** While it is there, the stand-in refuses what it is asked, for its 5-hour limit. */
const limited = join(userData, 'limited')
/** What a reply says the 5-hour window is used, 0 to 1. */
const used = join(userData, 'used')
/** A message "mine" is not begun on until it is there. */
const begin = join(userData, 'begin')
// While it is not there, 'say nothing' stays on its way; then its turn ends with no reply.
const endSilent = join(userData, 'end-silent')
/** While it is there, a turn asked to go on begins, and the limit stops it again. */
const midTurn = join(userData, 'mid-turn')
const sentLog = join(userData, 'sent.log')
// The least time between two asked to go on (GO_ON_GAP_MS in packages/core/src/goOn.ts).
const GAP_MS = 30_000
const GO_ON = 'Continue where you left off.'

const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args.includes('--version')) console.log('2.1.334 (Claude Code)')
else if (args[0] === 'auth') console.log('{"loggedIn": true}')
else if (args.includes('stream-json')) {
  const who = process.cwd().split(/[\\\\/]/).pop()
  const value = (name) => args[args.indexOf(name) + 1]
  const id = args.includes('--session-id') ? value('--session-id') : value('--resume')
  const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
  const window = (utilization, resetsAt) => ({ utilization, resetsAt })
  const resetsAt = Math.floor(Date.now() / 1000) + 3 * 3600
  let n = 0
  let turn = Promise.resolve()
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const m = JSON.parse(rest.slice(0, i))
      rest = rest.slice(i + 1)
      if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.type !== 'user') continue
      const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text ?? '').join('')
      appendFileSync(${JSON.stringify(sentLog)}, JSON.stringify({ who, text }) + '\\n')
      turn = turn.then(async () => {
        while (text === 'mine' && !existsSync(${JSON.stringify(begin)})) await new Promise((r) => setTimeout(r, 50))
        while (text === 'say nothing' && !existsSync(${JSON.stringify(endSilent)})) await new Promise((r) => setTimeout(r, 50))
        out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
        if (text === 'say nothing') return out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
        if (!text.startsWith('read usage') && existsSync(${JSON.stringify(limited)})) {
          out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt, unifiedWindows: { five_hour: window(1, resetsAt) } } })
          out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
          return
        }
        const message = { id: 'msg_' + ++n, model: 'stand-in', role: 'assistant', content: [{ type: 'text', text: 'Got it: ' + text }], usage: { input_tokens: 1, output_tokens: 1 } }
        out({ type: 'stream_event', event: { type: 'message_start', message: { id: message.id } } })
        out({ type: 'assistant', parent_tool_use_id: null, message })
        if (text === ${JSON.stringify(GO_ON)} && existsSync(${JSON.stringify(midTurn)})) {
          out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: resetsAt + n, unifiedWindows: { five_hour: window(1, resetsAt + n) } } })
          out({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'completed' })
          return
        }
        const five = Number(readFileSync(${JSON.stringify(used)}, 'utf8'))
        out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: resetsAt + 7200, unifiedWindows: { five_hour: window(five, resetsAt + 7200), seven_day: window(0.4, resetsAt + 86400) } } })
        out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
      })
    }
  })
}
`)

const names = ['first', 'second', 'reader', 'unchosen', 'late']
for (const name of names) mkdirSync(join(userData, name))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: names.map((name, i) => ({ id: name, vendor: 'claude', cwd: join(userData, name), title: name, createdAt: i + 1, view: 'chat', chatOnly: true,
    // Chosen before the app was closed, for a reset two days ago.
    ...(name === 'late' ? { limitWait: { resetsAt: Date.now() - 48 * 3600_000, stoppedAt: Date.now() - 50 * 3600_000, window: 'five_hour' } } : {}) })),
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'split', id: 'sp', direction: 'row', sizes: names.map(() => 1), children: names.map((name) => ({ kind: 'pane', id: `p_${name}`, sessionId: name })) } }],
  activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node "${standIn}"` } },
}))

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
let reads = 0
const quiet = (ms) => new Promise((r) => setTimeout(r, ms))
const sent = (who, text) => (existsSync(sentLog) ? readFileSync(sentLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((m) => m.who === who && m.text === text).length
const saved = (id) => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => s.id === id)?.limitWait
const launch = () => electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_TRUST_ALL_FOLDERS: '1', CLAUDE_CONFIG_DIR: claudeConfig, OYAKATA_TEST_SYSTEM_ROOM: roomFile },
})

let app = await launch()
try {
  let page = await app.firstWindow()
  const chat = (id) => page.locator(`.chat[data-session-id="${id}"]`)
  const bar = (id) => page.locator('.pane').nth(names.indexOf(id)).locator('.usage-limit')
  const say = async (id, text) => {
    const before = sent(id, text)
    await chat(id).locator('.composer textarea').fill(text)
    await chat(id).locator('.composer textarea').press('Enter')
    await until(() => sent(id, text) > before)
  }
  // Read at once: one that goes just after it was counted would be waited for.
  const barSays = async (id) => (await bar(id).allInnerTexts()).join(' ')
  const chosen = async (id) => (await barSays(id)).includes('The app will continue then.')

  await chat('late').waitFor({ timeout: 40_000 })
  writeFileSync(used, '1')
  const goOnLate = bar('late').getByRole('button', { name: 'Continue', exact: true })
  check('one whose reset is days past is not gone on with, but asked about', await until(async () => (await goOnLate.count()) === 1 && !saved('late')) && !await chosen('late'), await barSays('late'))
  await quiet(2_000)
  check('and nothing is sent to it unasked', sent('late', GO_ON) === 0)
  await page.evaluate(() => window.oyakata.streamSend('late', 'say nothing'))
  await until(() => sent('late', 'say nothing') === 1)
  await goOnLate.click()
  check('pressed while another message is on its way, it says nothing was sent', await until(async () => (await barSays('late')).includes('The message could not be sent.')) && sent('late', GO_ON) === 0, await barSays('late'))
  writeFileSync(endSilent, '')
  await until(async () => {
    await goOnLate.click()
    await quiet(300)
    return sent('late', GO_ON) > 0
  })
  check('asked to, it goes on once', await until(async () => sent('late', GO_ON) === 1 && !await barSays('late')))
  writeFileSync(limited, '')
  for (const id of ['first', 'second', 'unchosen']) await say(id, 'work')
  check('the limit shows in each chat it stopped', await until(async () => (await page.locator('.usage-limit').count()) === 3), await page.locator('.usage-limit').count())
  for (const id of ['first', 'second']) await bar(id).getByRole('button', { name: 'Continue when it resets' }).click()
  check('the choice is saved with the two it was made for', await until(() => saved('first') && saved('second')) && !saved('unchosen'))
  await app.close()

  app = await launch()
  page = await app.firstWindow()
  check('after the app starts again, the two still say they will go on', await until(async () => await chosen('first') && await chosen('second'), 40_000), `${await barSays('first')} | ${await barSays('second')}`)
  // What a chat says first after a start may be old news to the app; what it says next is not.
  await say('reader', `read usage ${++reads}`)
  await quiet(2_000)
  check('and nothing is sent while the limit holds', names.every((id) => sent(id, GO_ON) === (id === 'late' ? 1 : 0)))

  // The usage read shows room, though the agent still refuses: the first to go on is refused again.
  writeFileSync(used, '0.03')
  await say('reader', `read usage ${++reads}`)
  check('usage read with room has one go on before the reset', await until(() => sent('first', GO_ON) + sent('second', GO_ON) === 1), `${sent('first', GO_ON)} ${sent('second', GO_ON)}`)
  const [one, other] = sent('first', GO_ON) ? ['first', 'second'] : ['second', 'first']
  check('refused, it keeps its choice for the reset itself', await until(async () => saved(one)?.refusedEarly === true && await chosen(one)), JSON.stringify(saved(one)))
  check('the other waits for its turn', sent(other, GO_ON) === 0 && await chosen(other))

  rmSync(limited)
  await advanceMainTime(app, GAP_MS)
  check('a while later the other goes on, and its bar goes', await until(async () => sent(other, GO_ON) === 1 && !await barSays(other) && !saved(other)), `${sent(other, GO_ON)} ${await barSays(other)}`)
  await advanceMainTime(app, GAP_MS)
  writeFileSync(used, '0.02')
  await say('reader', `read usage ${++reads}`)
  await quiet(3_000)
  check('the one refused does not try again before the reset', sent(one, GO_ON) === 1 && await chosen(one))
  check('the one not chosen is left alone', sent('unchosen', GO_ON) === 0 && (await barSays('unchosen')) === '')

  // Stopped again, chosen again, and then the person writes just as the limit is lifted.
  writeFileSync(limited, '')
  await say(other, 'more work')
  await until(async () => (await barSays(other)) !== '')
  check('a later limit asks again', !await chosen(other) && !saved(other))
  await bar(other).getByRole('button', { name: 'Continue when it resets' }).click()
  await until(() => saved(other))
  await say(other, 'try anyway')
  check('a message of the person’s takes the choice back, refused or not', await until(async () => !saved(other) && !await chosen(other) && (await barSays(other)) !== ''), JSON.stringify(saved(other)))
  await bar(other).getByRole('button', { name: 'Continue when it resets' }).click()
  await until(() => saved(other))
  rmSync(limited)
  await say(other, 'mine')
  writeFileSync(used, '0.01')
  await advanceMainTime(app, GAP_MS)
  await say('reader', `read usage ${++reads}`)
  await quiet(3_000)
  check('with a message of the person’s on its way, the app sends none', sent(other, GO_ON) === 1)
  check('nor does the app itself take one then', await page.evaluate(([id, text]) => window.oyakata.streamSend(id, text, [], 'composer', true), [other, GO_ON]) === false && sent(other, GO_ON) === 1)
  writeFileSync(begin, '')
  check('their message goes on with the work, and the choice goes', await until(async () => !await barSays(other) && !saved(other)))
  await advanceMainTime(app, GAP_MS)
  await quiet(3_000)
  check('and nothing more is sent after it', sent(other, GO_ON) === 1 && sent(other, 'mine') === 1)

  // Sent by hand while it waits for the reset, the one refused goes on, once.
  await say(one, 'go on now')
  check('one waiting for the reset goes on by hand too', await until(async () => !await barSays(one) && !saved(one)) && sent(one, GO_ON) === 1)

  // Every chat a limit stops, once that is turned on.
  writeFileSync(limited, '')
  await say('late', 'work before')
  await until(async () => (await barSays('late')) !== '')
  await page.getByRole('button', { name: 'Settings' }).click()
  const modal = page.locator('.modal')
  await modal.getByRole('button', { name: 'Agents', exact: true }).click()
  const setting = modal.getByRole('checkbox', { name: 'Continue chats when the usage limit resets' })
  check('the setting is off at first', !await setting.isChecked())
  await setting.check()
  await until(() => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).settings?.continueLimitedChats === true)
  await page.keyboard.press('Escape')
  await say('unchosen', 'work after')
  check('with it on, a chat the limit stops says it will go on, with nothing pressed', await until(async () => !!saved('unchosen') && await chosen('unchosen')), await barSays('unchosen'))
  check('one stopped before it was turned on is left alone', !saved('late') && (await barSays('late')) !== '' && !await chosen('late'))
  rmSync(limited)
  writeFileSync(midTurn, '')
  for (let time = 1; time <= 3; time++) {
    const stopped = saved('unchosen')?.stoppedAt
    await advanceMainTime(app, GAP_MS)
    writeFileSync(used, String(0.1 + time / 100))
    await say('reader', `read usage ${++reads}`)
    check(`it goes on (${time}), and the limit stops it again`, await until(async () => sent('unchosen', GO_ON) === time && saved('unchosen')?.stoppedAt !== stopped && (await barSays('unchosen')) !== '' && (await chosen('unchosen')) === time < 3), `${sent('unchosen', GO_ON)} ${await barSays('unchosen')}`)
  }
  await advanceMainTime(app, GAP_MS)
  writeFileSync(used, '0.2')
  await say('reader', `read usage ${++reads}`)
  await quiet(3_000)
  check('after three in a row the person is asked', sent('unchosen', GO_ON) === 3 && !saved('unchosen') && sent('late', GO_ON) === 1)
} finally {
  await app.close()
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exit(1)
}
console.log('all checks passed')
