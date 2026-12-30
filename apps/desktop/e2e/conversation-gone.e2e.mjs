// End-to-end check of a session whose conversation the agent no longer has: agents delete old ones
// themselves. Where resuming it fails, in a terminal and in a chat, for Claude Code and for Codex,
// the pane says that there is no record of it and starts a new one in the same tab. It does not say
// so while the record is there after all (the agent could not read it, or it is in another account's
// folder), although the agent's own words are the same. A chat that Codex refuses because another
// program has it open says that instead. Hidden like layout.e2e.mjs.
//
// No real agent is started: the stand-ins below say what the real CLIs say (checked with Claude
// Code 2.1.353, and Codex 0.177.3 and 0.180.0), and the conversations are made up.
//
//   pnpm build && node e2e/conversation-gone.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const stateFile = join(userData, 'state.json')
const startsLog = join(userData, 'starts.log')
const claudeHome = join(userData, 'claude-config')
const codexHome = join(userData, 'codex-home')
const otherAccount = join(userData, 'other-account')
const folder = join(userData, 'project')
for (const dir of [folder, join(claudeHome, 'projects', 'e2e-project'), join(codexHome, 'sessions', '2026', '11', '30'), join(otherAccount, 'projects', 'e2e-project')]) mkdirSync(dir, { recursive: true })

// What both stand-ins share: each start is written down, and a conversation is resumed only when the
// agent's own folder has its record and no file beside it says that it cannot be read.
const shared = `import { appendFileSync, existsSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const args = process.argv.slice(2)
const began = (resumed) => appendFileSync(${JSON.stringify(startsLog)}, JSON.stringify({ session: process.env.OYAKATA_SESSION_ID, resumed: resumed ?? null }) + '\\n')
const has = (dir, id) => {
  const names = existsSync(dir) ? readdirSync(dir) : []
  return names.some((n) => n.endsWith(id + '.jsonl')) && !names.includes(id + '.denied')
}
const lines = (take) => {
  let rest = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    rest += d
    let i
    while ((i = rest.indexOf('\\n')) >= 0) {
      const line = rest.slice(0, i)
      rest = rest.slice(i + 1)
      take(JSON.parse(line))
    }
  }).on('end', () => process.exit(0))
}
const ready = () => {
  console.log('Stand-in ready')
  setInterval(() => {}, 1000)
}
`
const fakeClaude = join(userData, 'fake-claude.mjs')
writeFileSync(
  fakeClaude,
  shared + `if (args[0] === '--version') {
  console.log('2.1.353 (Claude Code)')
  process.exit(0)
}
if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const resumed = value('--resume')
const chat = args.includes('-p')
const id = resumed ?? value('--session-id') ?? randomUUID()
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
began(resumed)
if (resumed && !has(join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'e2e-project'), resumed)) {
  const error = 'No conversation found with session ID: ' + resumed
  if (chat) out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [error], startup_failure_reason: 'resume_target_not_found' })
  console.error(error)
  process.exitCode = 1
} else if (!chat) ready()
else {
  lines((m) => {
    if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], models: [] } : {} } })
    } else if (m.type === 'user') {
      out({ type: 'system', subtype: 'init', model: 'stand-in', permissionMode: 'default', slash_commands: [] })
      out({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_' + randomUUID(), role: 'assistant', model: 'stand-in', content: [{ type: 'text', text: 'Got it' }] } })
      out({ type: 'result', subtype: 'success', is_error: false, terminal_reason: 'completed' })
    }
  })
}
`,
)
const fakeCodex = join(userData, 'fake-codex.mjs')
writeFileSync(
  fakeCodex,
  shared + `if (args.join(' ') === 'login status') {
  console.log('Logged in using ChatGPT')
  process.exit(0)
}
const day = join(process.env.CODEX_HOME, 'sessions', '2026', '11', '30')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
if (args.includes('app-server')) {
  lines((m) => {
    if (m.id === undefined || !m.method) return
    const answer = (result) => out({ id: m.id, result })
    if (m.method === 'initialize') answer({ userAgent: 'stand-in/0.177.3 (fixtures)' })
    else if (m.method === 'account/read') answer({ account: { type: 'chatgpt' } })
    else if (m.method === 'account/rateLimits/read') answer({ rateLimits: { limitId: 'codex', primary: null, secondary: null } })
    else if (m.method === 'thread/resume' && !has(day, m.params.threadId)) {
      began(m.params.threadId)
      out({ id: m.id, error: { code: -32600, message: 'no rollout found for thread id ' + m.params.threadId } })
    } else if (m.method === 'thread/resume' && existsSync(join(day, m.params.threadId + '.open'))) {
      began(m.params.threadId)
      out({ id: m.id, error: { code: -32600, message: 'thread ' + m.params.threadId + ' already has an active writer' } })
    } else if (m.method === 'thread/fork') {
      began('copy of ' + m.params.threadId)
      answer({ thread: { id: randomUUID(), cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' })
    } else if (m.method === 'thread/start' || m.method === 'thread/resume') {
      began(m.params.threadId)
      answer({ thread: { id: m.params.threadId ?? randomUUID(), cwd: m.params.cwd }, model: 'stand-in', sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'on-request' })
    } else out({ id: m.id, error: { code: -32601, message: 'Not in this stand-in' } })
  })
} else {
  const resumed = args.includes('resume') ? args[args.indexOf('resume') + 1] : undefined
  began(resumed)
  if (resumed && !has(day, resumed)) {
    console.error('ERROR: No saved session found with ID ' + resumed + '. Run \`codex resume\` without an ID to choose from existing sessions.')
    process.exitCode = 1
  } else ready()
}
`,
)

const conversation = (n) => `5a1e0000-0000-4000-8000-${String(n).padStart(12, '0')}`
// The last ones have their record after all: one the agent could not read, and one in another account's folder.
const CASES = [
  { id: 's_claude_terminal', vendor: 'claude', title: 'Claude terminal', gone: true },
  { id: 's_claude_chat', vendor: 'claude', title: 'Claude chat', chat: true, gone: true },
  { id: 's_codex_terminal', vendor: 'codex', title: 'Codex terminal', gone: true },
  { id: 's_codex_chat', vendor: 'codex', title: 'Codex chat', chat: true, gone: true },
  { id: 's_unreadable_terminal', vendor: 'claude', title: 'Unreadable terminal' },
  { id: 's_unreadable_chat', vendor: 'codex', title: 'Unreadable chat', chat: true },
  { id: 's_elsewhere_chat', vendor: 'claude', title: 'Elsewhere chat', chat: true },
  { id: 's_open_chat', vendor: 'codex', title: 'Open in another program', chat: true, open: true },
  { id: 's_copied_chat', vendor: 'codex', title: 'Gone on in a copy', chat: true, open: true, copied: true },
  // Started and never written to: no record was ever made, so there is nothing to resume.
  { id: 's_unsaid_claude_chat', vendor: 'claude', title: 'Never written to, Claude', chat: true, unsaid: true },
  { id: 's_unsaid_codex_chat', vendor: 'codex', title: 'Never written to, Codex', chat: true, unsaid: true },
].map((c, i) => ({ ...c, conversation: conversation(i + 1) }))
// Archived ones, read in a window of their own without their agent: what each says when there is nothing to show.
const ARCHIVED = [
  { title: 'Archived, Claude deleted it', vendor: 'claude', gone: true, says: 'Claude found no record of this conversation. It deletes old conversations after 30 days by default. Even if you unarchive it, this conversation cannot go on: you can only start a new one there.' },
  { title: 'Archived, Codex has none', vendor: 'codex', gone: true, says: 'Codex found no record of this conversation. Even if you unarchive it, this conversation cannot go on: you can only start a new one there.' },
  { title: 'Archived, with nothing in it', vendor: 'claude', record: true, says: 'There is nothing to read in this conversation.' },
  { title: 'Archived, never written to', vendor: 'claude', unsaid: true, says: 'There is nothing to read in this conversation.' },
  { title: 'Archived, on another machine', vendor: 'claude', cwd: 'ssh://dev-box/work', says: 'The conversation could not be read.' },
].map((c, i) => ({ ...c, id: `s_archived_${i}`, conversation: conversation(i + 50) }))
const byId = (id) => CASES.find((c) => c.id === id).conversation
const claudeRecords = join(claudeHome, 'projects', 'e2e-project')
const codexRecords = join(codexHome, 'sessions', '2026', '11', '30')
writeFileSync(join(claudeRecords, `${byId('s_unreadable_terminal')}.jsonl`), '')
for (const c of ARCHIVED) if (c.record) writeFileSync(join(claudeRecords, `${c.conversation}.jsonl`), '')
writeFileSync(join(claudeRecords, `${byId('s_unreadable_terminal')}.denied`), '')
writeFileSync(join(codexRecords, `rollout-2026-11-30T09-00-00-${byId('s_unreadable_chat')}.jsonl`), '')
writeFileSync(join(codexRecords, `${byId('s_unreadable_chat')}.denied`), '')
const openMark = (id) => join(codexRecords, `${byId(id)}.open`)
for (const id of ['s_open_chat', 's_copied_chat']) {
  writeFileSync(join(codexRecords, `rollout-2026-11-30T10-00-00-${byId(id)}.jsonl`), '')
  writeFileSync(openMark(id), '')
}
writeFileSync(join(otherAccount, 'projects', 'e2e-project', `${byId('s_elsewhere_chat')}.jsonl`), '')

const quoted = (file) => (process.platform === 'win32' ? `node "${file}"` : `node '${file}'`)
writeFileSync(
  stateFile,
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: CASES.map((c, i) => ({ id: c.id, vendor: c.vendor, cwd: folder, title: c.title, createdAt: i + 1, ...(c.unsaid ? {} : { lastActiveAt: i + 1 }), vendorSessionId: c.conversation, ...(c.chat ? { view: 'chat', chatOnly: true } : { view: 'terminal' }) }))
      .concat(ARCHIVED.map((c, i) => ({ id: c.id, vendor: c.vendor, cwd: c.cwd ?? folder, title: c.title, createdAt: i + 50, ...(c.unsaid ? {} : { lastActiveAt: i + 50 }), vendorSessionId: c.conversation, view: 'chat', chatOnly: true, archived: true, archivedAt: Date.now() }))),
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_0', sessionId: CASES[0].id, tabs: CASES.map((c) => c.id) } }],
    activeWorkbenchId: 'wb_main',
    settings: {
      commands: { claude: quoted(fakeClaude), codex: quoted(fakeCodex) },
      accounts: { claude: [{ name: 'Second', folder: otherAccount }] },
      trustedFolders: [folder],
    },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const starts = (id) => (existsSync(startsLog) ? readFileSync(startsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((s) => s.session === id)
const saved = (id) => JSON.parse(readFileSync(stateFile, 'utf8')).sessions.find((s) => s.id === id)

const env = { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome }
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env })
const shot = (name) => captureWindow(app, join(shotsDir, `conversation-gone-${name}.png`))
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  const bar = page.locator('.sign-in-bar.conversation-gone')
  const stopped = page.locator('.pane-head').getByRole('button', { name: 'Restart' })
  await page.locator('.project.archived .project-toggle').click({ timeout: 40000 })
  const reader = page.locator('dialog.archived-view')
  for (const c of ARCHIVED) {
    await page.locator('.project.archived .session', { hasText: c.title }).click()
    const note = reader.locator('.archived-items [role=status]')
    check(`${c.title}: "${c.says}"`, await until(async () => (await note.innerText()) === c.says), await reader.innerText())
    if (c === ARCHIVED[0]) await shot('archived')
    check(`${c.title}: ${c.gone ? 'and not to unarchive it to send a message' : 'and how to send a message'}`, (await reader.innerText()).includes('Unarchive it to send a message.') === !c.gone, await reader.innerText())
    await reader.getByRole('button', { name: 'Close', exact: true }).last().click()
    await reader.waitFor({ state: 'detached' })
  }
  check('reading them starts none', ARCHIVED.every((c) => !starts(c.id).length))
  for (const c of CASES) {
    const tab = page.locator('.tab', { hasText: c.title })
    await tab.waitFor({ timeout: 40000 })
    // Pressed again, the tab shown already would be renamed.
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
    if (c.unsaid) {
      check(`${c.title}: it starts anew, not resuming a conversation that was never written`, await until(() => starts(c.id).length === 1 && starts(c.id)[0].resumed === null, 40000), JSON.stringify(starts(c.id)))
      await page.waitForTimeout(2000)
      await shot(c.id)
      check(`${c.title}: and stays running, with nothing said`, starts(c.id).length === 1 && (await bar.count()) === 0 && (await stopped.count()) === 0, JSON.stringify(starts(c.id)))
      // Claude Code is given the same ID again; Codex names the thread it starts.
      if (c.vendor === 'claude') check(`${c.title}: under the ID it had`, saved(c.id).vendorSessionId === c.conversation, JSON.stringify(saved(c.id)))
      else check(`${c.title}: under the ID Codex gave it`, await until(() => !!saved(c.id).vendorSessionId && saved(c.id).vendorSessionId !== c.conversation), JSON.stringify(saved(c.id)))
      continue
    }
    check(`${c.title}: the agent ends without its conversation`, await until(async () => starts(c.id).length === 1 && starts(c.id)[0].resumed === c.conversation && (await stopped.count()) === 1, 40000), JSON.stringify(starts(c.id)))
    if (c.open) {
      const note = page.locator('.composer-stopped')
      const told = await until(async () => (await note.innerText({ timeout: 1000 })).includes('This conversation is open somewhere else'), 10000)
      await shot(c.id)
      const said = (await note.allInnerTexts()).join()
      check(`${c.title}: it says so, and what to do`, told && said.includes('Close it there, then click Restart'), said)
      check(`${c.title}: without Codex's own log`, !said.includes('active writer') && (await note.locator('.composer-error').count()) === 0, said)
      check(`${c.title}: and not that there is no record`, (await bar.count()) === 0)
      if (c.copied) {
        await note.getByRole('button', { name: 'Continue in a copy' }).click()
        check(`${c.title}: a copy goes on in the same tab, the original left open there`, await until(() => starts(c.id).length === 2 && starts(c.id)[1].resumed === 'copy of ' + c.conversation) &&
          await until(() => page.locator('.composer textarea').isEnabled()) && await until(() => !!saved(c.id).vendorSessionId && saved(c.id).vendorSessionId !== c.conversation), JSON.stringify([starts(c.id), saved(c.id)]))
        check(`${c.title}: named as a copy`, saved(c.id).title === `${c.title} (fork)`, saved(c.id).title)
        continue
      }
      rmSync(openMark(c.id))
      await stopped.click()
      check(`${c.title}: closed there, Restart goes on with the same conversation`, await until(() => starts(c.id).length === 2 && starts(c.id)[1].resumed === c.conversation) && await until(() => page.locator('.composer textarea').isEnabled()), JSON.stringify(starts(c.id)))
      check(`${c.title}: and the note goes`, await until(async () => (await note.count()) === 0))
      continue
    }
    if (!c.gone) {
      await page.waitForTimeout(4000)
      await shot(c.id)
      check(`${c.title}: its record is there, so nothing says that there is none`, (await bar.count()) === 0, (await bar.allInnerTexts()).join())
      continue
    }
    const told = await until(async () => (await bar.count()) === 1, 10000)
    await shot(c.id)
    const agent = c.vendor === 'claude' ? 'Claude' : 'Codex'
    check(`${c.title}: it says that there is no record`, told && (await bar.innerText()).includes(`${agent} found no record of this conversation.`), told ? await bar.innerText() : 'nothing is shown')
    if (!told) continue
    check(`${c.title}: only Claude Code is said to delete old ones`, (await bar.innerText()).includes('30 days') === (c.vendor === 'claude'), await bar.innerText())
    if (c.chat) check(`${c.title}: the chat points neither to Restart nor to its message box`, (await page.locator('.composer-stopped').count()) === 0 && !(await page.locator('.chat-empty').innerText()).trim(), await page.locator('.chat').innerText())
    await bar.getByRole('button', { name: 'New conversation' }).click()
    check(`${c.title}: a new conversation starts in the same tab`, await until(() => starts(c.id).length === 2 && starts(c.id)[1].resumed === null), JSON.stringify(starts(c.id)))
    check(`${c.title}: and nothing more is said`, await until(async () => (await bar.count()) === 0 && (await stopped.count()) === 0 && saved(c.id).vendorSessionId !== c.conversation), JSON.stringify(saved(c.id)))
    if (c.chat) {
      const box = page.locator('.composer textarea')
      check(`${c.title}: a message can be typed`, await until(() => box.isEnabled()))
    }
  }
  // Brought back all the same: as its window said.
  for (const c of ARCHIVED.filter((a) => a.gone)) {
    const toggle = page.locator('.project.archived .project-toggle')
    if (!(await page.locator('.project.archived .session', { hasText: c.title }).count())) await toggle.click()
    await page.locator('.project.archived .session', { hasText: c.title }).click()
    await reader.getByRole('button', { name: 'Unarchive', exact: true }).click()
    check(`${c.title}: unarchived, it says that there is no record, and starts no other by itself`, await until(async () => (await bar.count()) === 1, 40000) && starts(c.id).length === 1 && starts(c.id)[0].resumed === c.conversation, JSON.stringify(starts(c.id)))
    await bar.getByRole('button', { name: 'New conversation' }).click()
    check(`${c.title}: a new conversation starts there`, await until(() => starts(c.id).length === 2 && starts(c.id)[1].resumed === null) && await until(() => page.locator('.composer textarea').isEnabled()), JSON.stringify(starts(c.id)))
  }
} catch (error) {
  await shot('failed')
  throw error
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
