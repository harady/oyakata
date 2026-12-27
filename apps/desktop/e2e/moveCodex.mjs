// The part of move-to-machine.e2e.mjs about a Codex chat: its stand-in for `codex`, the conversation it
// starts with, and what must hold as it goes on on the other machine. No real agent is started: the
// stand-in answers the app-server's requests, and keeps its records, as Codex does.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { captureWindow } from './captureWindow.mjs'

export const CODEX_THREAD = '0a0b0c0d-5555-4555-8555-955566677788'

/** A file of this name in its data folder there: `old`, it does not know how to be given a conversation; `refuses`, it takes none; `declines`, its model refuses each message, once `declines-now` is there too. */
export const codexStandIn = `import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-cli 0.177.0'); process.exit(0) }
if (args[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0) }
if (args[0] !== 'app-server') process.exit(2)
const home = process.env.CODEX_HOME || join(homedir(), '.codex')
const dir = join(home, 'sessions', '2026', '01', '01')
mkdirSync(dir, { recursive: true })
const recordOf = (id) => join(dir, 'rollout-2026-01-01T00-00-00-' + id + '.jsonl')
const line = (id, type, payload) => appendFileSync(recordOf(id), JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\\n')
const text = (type, said) => [{ type, text: said }]
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let thread = null
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const { id, method, params = {} } = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (id === undefined || !method) continue
    const answer = (result) => out({ id, result })
    const refuse = (message) => out({ id, error: { code: -32600, message } })
    appendFileSync(join(home, 'asked.log'), JSON.stringify({ method, thread: params.threadId, cwd: process.cwd() }) + '\\n')
    if (method === 'initialize') answer({ userAgent: 'stand-in/0.177.0 (fixtures)' })
    else if (method === 'account/read') answer({ account: { type: 'chatgpt' } })
    else if (method === 'thread/start') {
      thread = randomUUID()
      line(thread, 'session_meta', { id: thread, cwd: params.cwd, timestamp: new Date().toISOString() })
      // What a conversation is given counts as said with the model it began with.
      line(thread, 'turn_context', { cwd: params.cwd, model: params.model ?? 'stand-in' })
      answer({ thread: { id: thread, cwd: params.cwd }, model: params.model ?? 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' })
    } else if (method === 'thread/inject_items') {
      if (existsSync(join(home, 'old'))) refuse('Invalid request: unknown variant thread/inject_items, expected one of initialize')
      else if (!existsSync(recordOf(params.threadId))) refuse('thread not found: ' + params.threadId)
      else if (existsSync(join(home, 'refuses'))) refuse('failed to inject response items')
      else {
        // What Codex adds by itself comes before the first of a conversation.
        if (!readFileSync(recordOf(params.threadId), 'utf8').includes('environment_context')) line(params.threadId, 'response_item', { type: 'message', role: 'user', content: text('input_text', '<environment_context>\\n  <cwd>' + process.cwd() + '</cwd>\\n</environment_context>') })
        for (const item of params.items) line(params.threadId, 'response_item', { ...item, id: randomUUID() })
        answer({})
      }
    } else if (method === 'thread/delete') {
      rmSync(recordOf(params.threadId), { force: true })
      answer({})
    } else if (method === 'thread/resume') {
      if (!existsSync(recordOf(params.threadId))) refuse('no rollout found for thread id ' + params.threadId)
      else {
        thread = params.threadId
        const recorded = /"turn_context".*"model":"([^"]+)"/.exec(readFileSync(recordOf(thread), 'utf8'))?.[1]
        const model = params.model ?? recorded ?? 'stand-in'
        if (recorded && recorded !== model) setTimeout(() => out({ method: 'warning', params: { threadId: thread, message: 'This session was recorded with model \`' + recorded + '\` but is resuming with \`' + model + '\`.' } }), 0)
        answer({ thread: { id: thread, cwd: params.cwd }, model, sandbox: { type: 'workspaceWrite' }, approvalPolicy: params.approvalPolicy ?? 'on-request' })
      }
    } else if (method === 'thread/read') answer({ thread: { id: params.threadId, cwd: process.cwd(), status: { type: 'idle' } } })
    else if (method === 'config/read') answer({ config: {}, layers: [] })
    else if (method === 'turn/start') {
      const turn = randomUUID()
      const said = params.input.filter((x) => x.type === 'text').map((x) => x.text).join('')
      const known = readFileSync(recordOf(thread), 'utf8')
      const got = 'Codex got: ' + said + ' on ' + process.platform + (known.includes('Codex answered before') ? ', knowing what was said before' : '') + (known.includes('printed before') ? ' and run' : '')
      answer({ turn: { id: turn, status: 'inProgress' } })
      out({ method: 'turn/started', params: { threadId: thread, turn: { id: turn, status: 'inProgress' } } })
      line(thread, 'event_msg', { type: 'task_started', turn_id: turn })
      line(thread, 'response_item', { type: 'message', role: 'user', id: 'u-' + turn, content: text('input_text', said) })
      if (existsSync(join(home, 'declines'))) {
        const error = { message: JSON.stringify({ error: { message: 'This model is not for this account.' } }) }
        const waiting = setInterval(() => {
          if (!existsSync(join(home, 'declines-now'))) return
          clearInterval(waiting)
          line(thread, 'event_msg', { type: 'task_complete', turn_id: turn, error })
          out({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: 'failed', error } } })
        }, 100)
        continue
      }
      line(thread, 'response_item', { type: 'message', role: 'assistant', id: 'a-' + turn, content: text('output_text', got) })
      line(thread, 'event_msg', { type: 'task_complete', turn_id: turn })
      out({ method: 'item/agentMessage/delta', params: { threadId: thread, turnId: turn, itemId: 'a-' + turn, delta: got } })
      out({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status: 'completed', error: null } } })
    } else answer({})
  }
}).on('end', () => process.exit(0))
`

/** The conversation the chat has, in Codex's data folder here; gives where its record is. */
export function writeCodexRecord(home, cwd) {
  const dir = join(home, 'sessions', '2026', '01', '01')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `rollout-2026-01-01T00-00-00-${CODEX_THREAD}.jsonl`)
  const said = (role, text) => ({ type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] })
  const lines = [
    ['session_meta', { id: CODEX_THREAD, cwd }],
    ['response_item', said('user', `<environment_context>\n  <cwd>${cwd}</cwd>\n</environment_context>`)],
    ['response_item', said('user', 'asked of Codex before')],
    ['response_item', { type: 'reasoning', summary: [], encrypted_content: 'only this account reads it' }],
    ['response_item', { type: 'function_call', name: 'shell_command', call_id: 'call_1', arguments: '{"command":"echo printed before"}' }],
    ['response_item', { type: 'function_call_output', call_id: 'call_1', output: 'Exit code: 0\nOutput:\nprinted before' }],
    ['response_item', said('assistant', 'Codex answered before')],
  ]
  writeFileSync(path, lines.map(([type, payload], n) => `${JSON.stringify({ timestamp: `2026-01-01T00:00:0${n}.000Z`, type, payload })}\n`).join(''))
  return path
}

/**
 * Moves the chat whose tab says `title` to `place`, and back. `codexHere` and `codexThere`:
 * Codex's data folders; the rest is of move-to-machine.e2e.mjs.
 */
export async function checkCodexMove({ app, page, check, until, title, session, place, machine, there, inThere, codexHere, codexThere, record, plain, say, shotsDir, systemThere, userData }) {
  const dialog = page.locator('.work-location')
  const go = dialog.getByRole('button', { name: 'Send and move' })
  const select = dialog.locator('select')
  const pane = async () => (await page.locator('.pane').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(-900)
  const chat = () => page.locator('.pane .chat-list').first().innerText()
  const atRest = () => until(async () => (await page.locator('.composer textarea').first().isEnabled()) && (await page.locator('.composer .stop').count()) === 0)
  const flag = (name, on) => inThere(on ? ['touch', `${codexThere}/${name}`] : ['rm', '-f', `${codexThere}/${name}`])
  const recordsThere = () => inThere(['sh', '-c', 'mkdir -p "$1" && find "$1" -name "rollout-*.jsonl"', 'sh', `${codexThere}/sessions`]).trim().split('\n').filter(Boolean)
  const treesThere = () => inThere(['git', '-C', there, 'worktree', 'list']) + inThere(['git', '-C', there, 'for-each-ref', '--format=%(refname) %(objectname)'])
  const asked = () => readFileSync(join(codexHere, 'asked.log'), 'utf8')
  const cwd = session().cwd
  const before = readFileSync(record, 'utf8')
  inThere(['mkdir', '-p', codexThere])

  const tab = page.locator('.tab', { hasText: title })
  await tab.click()
  check('the Codex chat shows its conversation here', await until(async () => (await chat()).includes('Codex answered before')), await pane())
  await until(() => existsSync(join(codexHere, 'asked.log')) && asked().includes('thread/resume'))
  await atRest()
  const recordsBefore = recordsThere()
  const treesBefore = treesThere()

  flag('old', true)
  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  await select.waitFor()
  await select.selectOption(place)
  check('a Codex there too old to be given a conversation is said before anything starts', await until(async () => (await dialog.innerText()).includes('Codex there is too old'), 90_000) && (await dialog.locator('footer .primary').isDisabled()), await dialog.innerText())
  flag('old', false)
  await select.selectOption(place)
  check('a Codex chat can be moved too', await until(() => go.isEnabled(), 90_000), await dialog.innerText())
  const words = (await dialog.innerText()).replace(/\s+/g, ' ')
  check('what is sent of it is listed, with what it holds', words.includes('What was said and run in this conversation (') && words.includes('Codex there goes on with this conversation'), words)
  await captureWindow(app, join(shotsDir, 'move-codex-dialog.png')).catch(() => {})

  flag('refuses', true)
  await go.click()
  check('one that Codex there does not take says so', await until(async () => (await dialog.getByRole('alert').allInnerTexts()).join().includes('Codex there did not take the conversation'), 120_000), await dialog.innerText())
  check('its worktree, its branch and the conversation begun there are taken back', treesThere() === treesBefore && recordsThere().join() === recordsBefore.join(), `${treesThere()}\n${recordsThere().join('\n')}`)
  check('and the chat goes on here', session().cwd === cwd && session().vendorSessionId === CODEX_THREAD && !session().movedFrom, JSON.stringify(session()))
  flag('refuses', false)
  await atRest()
  await until(() => go.isEnabled(), 90_000)

  // It is started again after the move that failed, which the dialog does not wait for.
  for (const end = Date.now() + 60_000; ; ) {
    await go.click()
    await page.waitForTimeout(500)
    const refused = (await go.count()) === 1 && (await dialog.getByRole('alert').allInnerTexts()).some((text) => text.includes('Wait for Codex to finish'))
    if (!refused || Date.now() > end) break
  }
  check('the dialog closes once it is there', await until(async () => (await dialog.count()) === 0, 120_000), await dialog.innerText().catch(() => ''))
  const now = session()
  check('the Codex chat is in a worktree there, in a conversation of its own', plain(now.cwd).startsWith(plain(`${machine}${there}/.claude/worktrees/`)) && now.vendorSessionId !== CODEX_THREAD && now.earlierVendorSessionIds?.at(-1) === CODEX_THREAD && now.movedFrom?.cwd === cwd && now.movedFrom.account?.folder === codexHere && !now.account && !now.carried, JSON.stringify(now))
  const made = recordsThere().filter((path) => !recordsBefore.includes(path))
  check('one conversation was begun there', made.length === 1 && made[0].includes(now.vendorSessionId), made.join())
  const held = made[0] ? inThere(['cat', made[0]]) : ''
  check('it holds what was said and run, with nothing of this account or folder', held.includes('asked of Codex before') && held.includes('printed before') && !held.includes('only this account reads it') && !held.includes(JSON.stringify(cwd).slice(1, -1)), held)
  check('what was said before shows there', await until(async () => (await chat()).includes('asked of Codex before') && (await chat()).includes('Codex answered before'), 60_000), await pane())
  await atRest()
  const startedWith = (record) => /"turn_context".*"model":"([^"]+)"/.exec(record)?.[1]
  check('it began there with the model chosen for the chat', startedWith(held) === 'chosen-model', startedWith(held))
  check('and no other model is named', !(await pane()).includes('was recorded with model'), await pane())

  // A model there may answer nothing: why is in the chat, and the way back above the message box.
  const wayBack = page.locator('.composer-note', { hasText: 'there has not answered yet' })
  check('nothing leads back before anything was asked there', (await wayBack.count()) === 0)
  flag('declines', true)
  await say('is anyone there')
  check('nor while the answer is waited for', await until(async () => (await chat()).includes('is anyone there') && (await page.locator('.composer .stop').count()) === 1, 60_000), await pane())
  await page.waitForTimeout(3000)
  check('however long that takes', (await page.locator('.composer .stop').count()) === 1 && (await wayBack.count()) === 0, await pane())
  flag('declines-now', true)
  check('a model there that answers nothing says why', await until(async () => (await chat()).includes('This model is not for this account.'), 60_000) && !(await chat()).includes('{"error"'), await pane())
  check('and a line leads back', await until(async () => (await wayBack.count()) === 1, 30_000), await pane())
  await captureWindow(app, join(shotsDir, 'move-codex-declined.png')).catch(() => {})
  await wayBack.getByRole('button', { name: 'Change working location…' }).click()
  check('to the choice of coming back', await until(() => dialog.getByRole('button', { name: 'Fetch and move' }).isEnabled(), 90_000), await dialog.innerText().catch(() => ''))
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await until(async () => (await dialog.count()) === 0)
  flag('declines', false)
  flag('declines-now', false)
  await atRest()
  await say('hello there')
  check('and Codex there goes on from it', await until(async () => (await chat()).includes(`Codex got: hello there on ${systemThere}, knowing what was said before and run`), 60_000), await pane())
  check('once it answered, nothing leads back', await until(async () => (await wayBack.count()) === 0, 30_000))
  await captureWindow(app, join(shotsDir, 'move-codex-there.png')).catch(() => {})
  const recordsHere = () => readdirSync(join(codexHere, 'sessions', '2026', '01', '01'))
  check('the conversation here is as it was', readFileSync(record, 'utf8') === before && recordsHere().length === 1)

  // And back.
  const fetchIt = dialog.getByRole('button', { name: 'Fetch and move' })
  const thereNow = () => inThere(['cat', made[0]])
  await atRest()
  const leftThere = thereNow()
  await tab.click({ button: 'right' })
  await page.locator('.tab-menu').getByText('Change working location…').click()
  check('it can come back', await until(() => fetchIt.isEnabled(), 90_000), await dialog.innerText())
  check('what comes of it is listed', (await dialog.innerText()).includes('What was said and run in this conversation ('), await dialog.innerText())
  check('and the account it goes on with here, the one it left with', (await dialog.innerText()).replace(/\s+/g, ' ').includes('Account Work'), await dialog.innerText())
  await captureWindow(app, join(shotsDir, 'move-codex-back-dialog.png')).catch(() => {})

  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  const treesHere = () => git('worktree', 'list') + git('for-each-ref', '--format=%(refname) %(objectname)')
  const treesHereBefore = treesHere()
  writeFileSync(join(codexHere, 'refuses'), '')
  await fetchIt.click()
  check('one that Codex here does not take says so', await until(async () => (await dialog.getByRole('alert').allInnerTexts()).join().includes('Codex here did not take the conversation'), 120_000), await dialog.innerText())
  check('its worktree, its branch and the conversation begun here are taken back', treesHere() === treesHereBefore && recordsHere().length === 1, `${treesHere()}\n${recordsHere().join('\n')}`)
  check('and the chat goes on there', session().cwd === now.cwd && session().vendorSessionId === now.vendorSessionId && !!session().movedFrom && thereNow() === leftThere, JSON.stringify(session()))
  rmSync(join(codexHere, 'refuses'))
  await atRest()
  await until(() => fetchIt.isEnabled(), 90_000)
  // As on the way there: it is started again after the move that failed.
  for (const end = Date.now() + 60_000; ; ) {
    await fetchIt.click()
    await page.waitForTimeout(500)
    const refused = (await fetchIt.count()) === 1 && (await dialog.getByRole('alert').allInnerTexts()).some((text) => text.includes('Wait for Codex to finish'))
    if (!refused || Date.now() > end) break
  }
  check('once back, the Codex chat says so', await until(async () => (await dialog.innerText()).includes('The chat is back on this computer'), 120_000), await dialog.innerText().catch(() => ''))
  await dialog.getByRole('button', { name: 'Close' }).click()
  const back = session()
  check('it is in a new worktree here, in a conversation of its own again', !back.cwd.startsWith(machine) && back.cwd !== cwd && !back.movedFrom && !back.carried && ![CODEX_THREAD, now.vendorSessionId].includes(back.vendorSessionId) && back.earlierVendorSessionIds?.at(-1) === now.vendorSessionId, JSON.stringify(back))
  check('with the account it left with', back.account?.folder === codexHere, JSON.stringify(back))
  check('one conversation was begun here for it', recordsHere().length === 2 && recordsHere().some((name) => name.includes(back.vendorSessionId)), recordsHere().join())
  check('and nothing else of the move is left here', !existsSync(join(userData, 'carried')) || !readdirSync(join(userData, 'carried')).length || !readdirSync(join(userData, 'carried')).includes(back.vendorSessionId))
  check('all that was said shows', await until(async () => (await chat()).includes('asked of Codex before') && (await chat()).includes(`Codex got: hello there on ${systemThere}`), 60_000), await pane())
  await atRest()
  await say('home again')
  check('with the model chosen for it, and no other named', startedWith(readFileSync(join(codexHere, 'sessions', '2026', '01', '01', recordsHere().find((name) => name.includes(back.vendorSessionId))), 'utf8')) === 'chosen-model' && !(await pane()).includes('was recorded with model'), await pane())
  check('and Codex here goes on from it', await until(async () => (await chat()).includes(`Codex got: home again on ${process.platform}, knowing what was said before and run`), 60_000), await pane())
  check('the conversation there is as it was', thereNow() === leftThere)
}
