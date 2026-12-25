// Takes the pictures of the guides (docs/images, all but the README's: see readme-shots.mjs) from a
// build of the app, with made-up sample data.
//
// No real agent is started: Claude Code and Codex are small stand-ins (written below), the other
// agents are shown as not installed, and every folder is a temporary one. The app runs hidden, like
// the screen tests.
//
//   pnpm build && node e2e/doc-shots.mjs [folder for the pictures] [en|ja]
//
// In Japanese they are for guides kept outside this repository: name a folder of their own.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { command } from './commandKey.mjs'
import { codexStandIn } from './featureStandIns.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] ?? join(appDir, '../..', 'docs', 'images'))
const lang = process.argv[3] ?? 'en'
if (!['en', 'ja'].includes(lang) || (lang !== 'en' && !process.argv[2])) throw new Error('Name a folder for the pictures, then en or ja')
mkdirSync(out, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

// The app's own Japanese, to find the buttons by what they say.
const jaDir = join(appDir, 'src', 'renderer', 'src', 'ja')
const ja = lang === 'ja' ? Object.assign({}, ...(await Promise.all(readdirSync(jaDir).map((name) => import(pathToFileURL(join(jaDir, name)).href)))).flatMap((module) => Object.values(module))) : null
const t = (text) => {
  if (!ja) return text
  if (!ja[text]) throw new Error(`The app has no Japanese for: ${text}`)
  return ja[text]
}

// What is typed, answered and named, in each language. `places`: the project and the agent of a session
// of the workbenches guide, where they are not the frontend and Claude Code.
const w = {
  en: {
    api: 'Release: API', apiAsk: 'Bump the API version to 2.3.', apiSay: 'The version is 2.3 now, and the changelog has its entry.',
    web: 'Release: web', webAsk: 'Check the web build for 2.3.', webSay: 'The build passes. No warnings.', webEnd: 'No warnings.',
    fix: 'Fix: login timeout', fixAsk: 'Why does the login time out after a minute?', fixSay: 'The session cookie is set to expire after 60 seconds. It should be 60 minutes.',
    tests: 'Tests: login', testsAsk: 'Add a test for the login timeout.', testsSay: 'Added one test. It fails now, and passes with the fix.', testsEnd: 'passes with the fix',
    docs: 'Docs: setup', docsAsk: 'Update the setup steps.', docsSay: 'The steps now match the current install.', docsEnd: 'match the current install',
    release: 'Release', bugs: 'Bug triage', docsBench: 'Docs', main: 'Main', places: {},
    readme: 'Readme', readmeAsk: 'Tidy up the readme.', readmeSay: 'Done: the headings are in order now.', readmeEnd: 'headings are in order',
    summary: 'Summary', summaryAsk: 'Summarize the roadmap.', summaryMore: 'Also check the tests', draft: 'Existing draft', log: 'A line of a long log.\n',
    todos: [['Read the roadmap', 'Reading the roadmap'], ['Draft the summary', 'Drafting the summary'], ['Check the links', 'Checking the links']], writing: 'Drafting the summary. ',
  },
  ja: {
    api: 'アプリ：通知の設定', apiAsk: '通知のオンとオフを、設定の画面に足して。', apiSay: '設定の画面に足しました。最初はオンです。',
    web: 'サーバー：朝の通知', webAsk: '毎朝 8 時に、その日の予定を通知で送って。', webSay: '毎朝 8 時に送る形にしました。テストも通っています。', webEnd: 'テストも通っています。',
    fix: 'ゲーム：ジャンプ', fixAsk: 'ジャンプがふわふわする。もう少し速く落ちるようにして。', fixSay: '落ちる速さを 1.4 倍にしました。着地も前よりはっきりします。',
    tests: 'ゲーム：3 面の敵', testsAsk: '3 面が難しすぎる。少しやさしくして。', testsSay: '敵を 2 体に減らし、休める足場を 1 つ足しました。', testsEnd: '休める足場を 1 つ足しました',
    docs: '次の動画の台本', docsAsk: '次の動画の台本を、3 分に縮めて。', docsSay: '3 分に縮めました。つかみは最初の 10 秒に収めています。', docsEnd: '最初の 10 秒に収めています',
    release: 'アプリの開発', bugs: 'ゲームの開発', docsBench: 'YouTube チャンネル', main: 'メイン',
    places: { s_api: { project: 'todo-app' }, s_web: { project: 'todo-server', vendor: 'codex' }, s_fix: { project: 'jump-game' }, s_tests: { project: 'jump-game', vendor: 'codex' }, s_docs: { project: 'youtube' } },
    readme: 'README', readmeAsk: 'README を整えて。', readmeSay: '見出しの順をそろえました。', readmeEnd: '見出しの順をそろえました',
    summary: 'まとめ', summaryAsk: 'ロードマップをまとめて。', summaryMore: 'テストも確認して', draft: 'このログを見て', log: '長いログの 1 行。\n',
    todos: [['ロードマップを読む', 'ロードマップを読んでいます'], ['まとめを書く', 'まとめを書いています'], ['リンクを確かめる', 'リンクを確かめています']], writing: 'まとめを書いています。',
  },
}[lang]

const until = async (what, fn, ms = 20_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Did not show: ${what}`)
}
const settle = () => new Promise((r) => setTimeout(r, 800))

// Claude Code: signed in; in its stream mode it takes the first message, writes a task list and
// stays working, so that the next message waits in the queue.
const standInClaude = `import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('2.1.333 (Claude Code)'); process.exit(0) }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
if (!args.includes('-p')) setInterval(() => {}, 1000)
const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const id = value('--session-id') ?? value('--resume') ?? 'none'
const dir = join(process.env.CLAUDE_CONFIG_DIR, 'projects', 'sample')
mkdirSync(dir, { recursive: true })
const record = (o) => appendFileSync(join(dir, id + '.jsonl'), JSON.stringify({ sessionId: id, timestamp: new Date().toISOString(), cwd: process.cwd(), ...o }) + '\\n')
const out = (o) => process.stdout.write(JSON.stringify({ session_id: id, ...o }) + '\\n')
const hooks = (() => { try { return JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks ?? {} } catch { return {} } })()
const hook = (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  return url ? fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: id, transcript_path: join(dir, id + '.jsonl') }) }).catch(() => {}) : Promise.resolve()
}
out({ type: 'system', subtype: 'init', model: 'claude-sample', permissionMode: 'default', slash_commands: [] })
let asked = false
let rest = ''
process.stdin.setEncoding('utf8').on('data', async (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.type === 'control_request') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); continue }
    if (m.type !== 'user' || asked) continue
    asked = true
    record({ type: 'user', uuid: 'u1', message: { role: 'user', content: m.message.content } })
    await hook('UserPromptSubmit')
    const words = ${JSON.stringify(w.todos)}
    const todo = (n, status) => ({ content: words[n][0], status, activeForm: words[n][1] })
    record({ type: 'assistant', uuid: 'a1', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [todo(0, 'completed'), todo(1, 'in_progress'), todo(2, 'pending')] } }] } })
    record({ type: 'user', uuid: 'r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } })
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm2' } } })
    out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: ${JSON.stringify(w.writing)} } } })
  }
})
`

// Codex: installed, not signed in, but in a scene that has a Codex chat.
const codexSignedOut = `if (process.argv.slice(2).join(' ') === 'login status') { console.log('Not logged in'); process.exit(1) }
console.log('codex-cli 0.173.0')
`

/** The app on a temporary data folder of its own, with these sessions and workbenches. */
async function withApp({ sessions, workbenches, size, settings = {} }, take) {
  const userData = tempFolder('doc-shots-')
  const claudeConfig = join(userData, 'claude-config')
  const folderOf = (name = 'frontend') => join(userData, 'projects', name)
  for (const s of sessions) mkdirSync(folderOf(s.project), { recursive: true })
  const history = join(claudeConfig, 'projects', 'sample')
  mkdirSync(history, { recursive: true })
  writeFileSync(join(userData, 'fake-claude.mjs'), standInClaude)
  const codexChats = join(userData, 'codex-home', 'sessions', '2026', '12', '08')
  mkdirSync(codexChats, { recursive: true })
  writeFileSync(join(userData, 'fake-codex.mjs'), sessions.some((s) => s.vendor === 'codex') ? codexStandIn({ stories: {}, clock: join(userData, 'clock') }) : codexSignedOut)
  const command = (name) => (process.platform === 'win32' ? `node "${join(userData, name)}"` : `node '${join(userData, name)}'`)

  const at = Date.now() - 3_600_000
  const saved = sessions.map(({ id, title, ask, answer, project, vendor = 'claude' }, n) => {
    const session = { id, vendor, cwd: folderOf(project), title, createdAt: at + n * 60_000, view: 'chat', chatOnly: true }
    if (!ask) return session
    if (vendor === 'codex') {
      // The ID the stand-in gives this session's conversation, which it goes on with.
      const h = createHash('md5').update(`thread ${id}`).digest('hex')
      const thread = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
      const line = (type, payload) => JSON.stringify({ timestamp: new Date(at + n * 60_000).toISOString(), type, payload })
      writeFileSync(join(codexChats, `rollout-2026-12-08T09-00-00-${thread}.jsonl`), [
        line('session_meta', { id: thread, cwd: session.cwd, originator: 'codex_cli_rs', cli_version: '0.173.0' }),
        line('event_msg', { type: 'task_started', turn_id: 'turn-1' }),
        line('response_item', { type: 'message', role: 'user', id: 'u-1', content: [{ type: 'input_text', text: ask }] }),
        line('response_item', { type: 'message', role: 'assistant', id: 'a-1', content: [{ type: 'output_text', text: answer }] }),
        line('event_msg', { type: 'task_complete', turn_id: 'turn-1' }),
      ].join('\n') + '\n')
      return { ...session, vendorSessionId: thread }
    }
    const vendorSessionId = randomUUID()
    const lines = [
      { type: 'user', uuid: `${id}-u`, message: { role: 'user', content: ask } },
      { type: 'assistant', uuid: `${id}-a`, message: { content: [{ type: 'text', text: answer }] } },
    ]
    writeFileSync(join(history, `${vendorSessionId}.jsonl`), lines.map((l) => JSON.stringify({ sessionId: vendorSessionId, ...l })).join('\n') + '\n')
    return { ...session, vendorSessionId }
  })
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: saved,
    workbenches,
    activeWorkbenchId: workbenches[0].id,
    // A command that is not on any computer shows its agent as not installed.
    settings: { ...settings, commands: { claude: command('fake-claude.mjs'), codex: command('fake-codex.mjs'), grok: 'sample-not-installed', antigravity: 'sample-not-installed', copilot: 'sample-not-installed' } },
  }))

  const app = await electron.launch({
    executablePath: electronPath,
    args: [appDir],
    // Every agent's own folder is a temporary one: nothing of the computer's real sign-ins or usage
    // can reach a picture.
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: lang, OYAKATA_TRUST_ALL_FOLDERS: '1', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: join(userData, 'codex-home'), GROK_HOME: join(userData, 'grok-home'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity-home') },
  })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size)
    await page.reload()
    // No mark of a build from source: the installed app has none.
    await page.addStyleTag({ content: '.dev-mark { display: none !important; }' })
    const shot = async (name, area) => {
      // The temporary folder is under the user's own: a made-up path stands in for it.
      await page.evaluate((real) => {
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        const plain = (s) => s.replaceAll('\\', '/')
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          if (plain(node.nodeValue).includes(real)) node.nodeValue = plain(node.nodeValue).replace(real, 'C:/projects')
        }
      }, join(userData, 'projects').replaceAll('\\', '/'))
      await captureWindow(app, join(out, name), area)
      console.log(`Wrote ${join(out, name)}`)
    }
    await take(page, shot)
  } finally {
    await closeApp(app)
  }
}

/** The part of the window these elements cover together, with a margin. */
async function around(page, locators, margin = 0) {
  const boxes = []
  for (const locator of locators) boxes.push(await locator.boundingBox())
  const left = Math.min(...boxes.map((b) => b.x)) - margin
  const top = Math.min(...boxes.map((b) => b.y)) - margin
  const right = Math.max(...boxes.map((b) => b.x + b.width)) + margin
  const bottom = Math.max(...boxes.map((b) => b.y + b.height)) + margin
  return { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(right - left), height: Math.ceil(bottom - top) }
}

/** Nothing focused and the pointer out of the way, as the window looks at rest. */
async function atRest(page) {
  await page.mouse.move(700, 600)
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
  await settle()
}

const pane = (id, sessionId) => ({ kind: 'pane', id, sessionId })
const sideBySide = (id, left, right) => ({ kind: 'split', id, direction: 'row', sizes: [1, 1], children: [left, right] })
const WINDOW = [1400, 900]

let failed = false
try {
  // The workbenches guide: three jobs, the list, a switch and the menu.
  await withApp({
    size: WINDOW,
    sessions: [
      { id: 's_api', title: w.api, ask: w.apiAsk, answer: w.apiSay },
      { id: 's_web', title: w.web, ask: w.webAsk, answer: w.webSay },
      { id: 's_fix', title: w.fix, ask: w.fixAsk, answer: w.fixSay },
      { id: 's_tests', title: w.tests, ask: w.testsAsk, answer: w.testsSay },
      { id: 's_docs', title: w.docs, ask: w.docsAsk, answer: w.docsSay },
    ].map((s) => ({ ...s, ...w.places[s.id] })),
    workbenches: [
      { id: 'wb_release', name: w.release, color: 'orange', layout: sideBySide('sp1', pane('p1', 's_api'), pane('p2', 's_web')) },
      { id: 'wb_bugs', name: w.bugs, color: 'blue', layout: sideBySide('sp2', pane('p3', 's_fix'), pane('p4', 's_tests')) },
      { id: 'wb_docs', name: w.docsBench, color: 'green', layout: pane('p5', 's_docs') },
    ],
  }, async (page, shot) => {
    const row = (name) => page.locator('.sidebar').getByText(name, { exact: true }).first()
    await until('the release chats', async () => (await page.getByText(w.webEnd).count()) > 0)
    // Every workbench opened once, so that no session reads as not started yet.
    await row(w.docsBench).click()
    await until('the docs chat', async () => (await page.getByText(w.docsEnd).count()) > 0)
    await row(w.bugs).click()
    await until('the bug triage chats', async () => (await page.getByText(w.testsEnd).count()) > 0)
    await row(w.release).click()
    await until('the release chats', async () => (await page.getByText(w.webEnd).count()) > 0)
    if (!w.places.s_web) await until('the usage line', async () => (await page.getByText(t('Not signed in')).count()) > 0)
    await atRest(page)
    await shot('workbenches-sidebar.png')
    await row(w.bugs).click()
    await until('the bug triage chats', async () => (await page.getByText(w.testsEnd).count()) > 0)
    await atRest(page)
    await shot('workbenches-switched.png')
    await row(w.release).click()
    await until('the release chats again', async () => (await page.getByText(w.webEnd).count()) > 0)
    await atRest(page)
    await row(w.bugs).click({ button: 'right' })
    await until('the menu', async () => (await page.getByText(t('Open in new window')).count()) > 0)
    await settle()
    await shot('workbenches-menu.png')
  })

  // The getting started guide: the New session page, with Codex chosen.
  await withApp({
    size: WINDOW,
    sessions: [{ id: 's_one', title: w.readme, ask: w.readmeAsk, answer: w.readmeSay }],
    workbenches: [{ id: 'wb_main', name: w.main, layout: pane('p1', 's_one') }],
  }, async (page, shot) => {
    await until('the chat', async () => (await page.getByText(w.readmeEnd).count()) > 0)
    await page.getByRole('button', { name: new RegExp(t('New session')) }).first().click()
    await page.getByText('Codex', { exact: true }).first().click()
    await until('what the agents are', async () => (await page.getByText(t('Not signed in')).count()) > 0 && (await page.getByText(t('Not installed')).count()) >= 2)
    await atRest(page)
    await shot('getting-started-new-session.png')
  })

  // The agents guide: a program of one's own in the settings, with the form that added it under it.
  await withApp({
    size: WINDOW,
    sessions: [{ id: 's_one', title: w.readme, ask: w.readmeAsk, answer: w.readmeSay }],
    workbenches: [{ id: 'wb_main', name: w.main, layout: pane('p1', 's_one') }],
    settings: { customAgents: [{ id: 'custom-mytool', label: 'Mytool', command: 'mytool --flag', acp: 'mytool acp' }] },
  }, async (page, shot) => {
    await until('the chat', async () => (await page.getByText(w.readmeEnd).count()) > 0)
    await page.getByRole('button', { name: t('Settings') }).click()
    const modal = page.locator('.modal.settings')
    await modal.locator('.settings-nav button', { hasText: t('Agents') }).click()
    const others = modal.locator('details.other-agents')
    await others.locator('summary[data-setting="other-agents"]').click()
    const row = others.locator('.agent-row', { hasText: 'Mytool' })
    await until('that it is not on this computer', async () => (await row.getByText(t('Not installed')).count()) > 0)
    const add = others.getByRole('button', { name: t('Add your own'), exact: true })
    await add.scrollIntoViewIfNeeded()
    await atRest(page)
    await shot('agent-add-your-own.png', await around(page, [row, add, others.getByRole('button', { name: t('Check again'), exact: true })], 8))
  })

  // The chat guide: a message waiting in the queue, and a long paste kept as a file.
  await withApp({
    size: [1200, 700],
    sessions: [{ id: 's_chat', title: w.summary }],
    workbenches: [{ id: 'wb_main', name: w.main, layout: pane('p1', 's_chat') }],
  }, async (page, shot) => {
    const box = page.locator('.composer textarea')
    await box.waitFor()
    await box.fill(w.summaryAsk)
    await box.press('Enter')
    await until('the task list', async () => (await page.locator('.task-panel').count()) > 0)
    await box.fill(w.summaryMore)
    await box.press(command('Control+Enter'))
    await until('the queued message', async () => (await page.getByRole('button', { name: t('Steer'), exact: true }).count()) > 0)
    await atRest(page)
    // As wide as the box, down to the row of the model and the permissions under it.
    const wide = await around(page, [page.locator('.task-panel'), page.locator('.composer-box')], 8)
    const bottom = await around(page, [page.locator('.composer')])
    await shot('chat-queued.png', { ...wide, height: bottom.y + bottom.height - wide.y })

    await box.fill(w.draft)
    await box.evaluate((el, line) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', line.repeat(2000))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    }, w.log)
    await until('the attached file', async () => (await page.getByRole('button', { name: t('Remove {name}').replace('{name}', 'pasted.txt') }).count()) > 0)
    await atRest(page)
    await shot('chat-attachment.png', await around(page, [page.locator('.composer-box')], 2))
  })
} catch (err) {
  failed = true
  console.error(err)
}
process.exit(failed ? 1 : 0)
