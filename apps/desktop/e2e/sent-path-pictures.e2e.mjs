// End-to-end check of a message sent with a picture's path (an image of a chat dropped on the message
// box goes that way): in the conversation it shows the picture above the words, as one attached does,
// while the agent is sent the path as before. Of a Claude Code and a Codex chat: one dragged and sent,
// several, one with no words, one whose file is gone, paths among the words, and the same after the
// page is made again. Hidden like layout.e2e.mjs.
//
// No real agent is started: a stand-in writes each message it is sent into its conversation.
//
//   pnpm build && node e2e/sent-path-pictures.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

/** A PNG of one colour. */
function png(width, height, rgb) {
  const crc = (bytes) => {
    let c = ~0
    for (const byte of bytes) {
      c ^= byte
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
}

const data = tempFolder('sent-path-pictures-')
const work = join(data, 'work')
const codexWork = join(data, 'codex work')
const claudeConfig = join(data, 'claude-config')
const codexHome = join(data, 'codex-home')
const CLAUDE = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const CODEX = '019a0000-1111-7222-8333-444455558888'
const claudeFolder = join(claudeConfig, 'projects', work.replace(/[^A-Za-z0-9]/g, '-'))
const codexFolder = join(codexHome, 'sessions', '2026', '01', '02')
const made = join(codexHome, 'generated_images', CODEX)
for (const folder of [work, codexWork, claudeFolder, codexFolder, made]) mkdirSync(folder, { recursive: true })

const picture = (folder, name, width, height, rgb) => {
  const path = join(folder, name)
  writeFileSync(path, png(width, height, rgb))
  return path
}
const wide = picture(work, 'wide one.png', 300, 120, [200, 60, 60])
const tall = picture(work, 'tall.png', 90, 240, [60, 160, 60])
const gone = picture(work, 'gone.png', 50, 50, [60, 60, 200])
const exec = picture(made, 'exec-1.png', 200, 150, [200, 160, 40])
const tool = picture(work, 'tool.png', 160, 100, [120, 60, 200])
rmSync(gone)

const claudeFile = join(claudeFolder, `${CLAUDE}.jsonl`)
const codexFile = join(codexFolder, `rollout-2026-01-02T03-04-05-${CODEX}.jsonl`)
const lines = (list) => list.map((line) => JSON.stringify(line)).join('\n') + '\n'
const asked = (uuid, content) => ({ type: 'user', uuid, message: { role: 'user', content } })
const answered = (uuid, text) => ({ type: 'assistant', uuid, message: { content: [{ type: 'text', text }] } })
const network = process.platform === 'win32' ? '\\\\server.invalid\\share\\far.png' : '//server.invalid/share/far.png'
writeFileSync(claudeFile, lines([
  asked('words', `Compare with ${wide} please`), answered('a1', 'One.'),
  asked('network', `\`${network}\`\nNot from there`), answered('a2', 'Two.'),
  asked('gone', `\`${gone}\`\nIts file is gone`), answered('a3', 'Three.'),
  asked('two', `\`${wide}\`\n\`${gone}\`\n\`${tall}\`\nSeveral`), answered('a4', 'Four.'),
  asked('alone', `\`${tall}\``), answered('a5', 'Five.'),
  { type: 'assistant', uuid: 'a6', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: tool } }] } },
  { type: 'user', uuid: 'a7', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: readFileSync(tool).toString('base64') } }] }] } },
  answered('a8', 'Six.'),
]))
const said = (role, text, id) => ({ timestamp: '2026-01-02T03:04:05Z', type: 'response_item', payload: { type: 'message', id, role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } })
writeFileSync(codexFile, lines([
  { type: 'session_meta', payload: { id: CODEX, cwd: codexWork } },
  said('user', `${exec}\nMake it brighter`, 'u1'), said('assistant', 'Brighter.', 'm1'),
]))

/** Writes what it is sent, each message as it came, to `submitted` in its folder and into its conversation. */
const standIn = join(data, 'stand-in.mjs')
writeFileSync(standIn, String.raw`
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
const [vendor, file, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log(vendor === 'claude' ? '2.1.346 (Claude Code)' : 'codex-cli 0.172.0')
  process.exit(0)
}
if (args.includes('app-server') || !process.env.OYAKATA_CLI_URL) process.exit(0)
const rule = '─'.repeat(process.stdout.columns || 80)
let box = ''
const draw = () => process.stdout.write(vendor === 'claude'
  ? '\x1b[2J\x1b[HStand-in ready\r\n' + rule + '\r\n❯ ' + (box || '\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n'
  : 'got ' + box.length + '\r\n')
process.stdin.setRawMode?.(true)
process.stdout.write('\x1b[?2004h')
draw()
const settings = args[args.indexOf('--settings') + 1]
const hooks = vendor === 'claude' && settings ? JSON.parse(readFileSync(settings, 'utf8')).hooks : {}
const hook = async (name) => {
  const url = hooks[name]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: '${CLAUDE}' }) }).catch(() => {})
}
await hook('SessionStart')
await hook('Stop')
let n = 0
const record = (text) => {
  n++
  const at = new Date().toISOString()
  const message = (role, type, id, words) => ({ timestamp: at, type: 'response_item', payload: { type: 'message', id, role, content: [{ type, text: words }] } })
  const all = vendor === 'claude'
    ? [{ type: 'user', uuid: 'sent' + n, timestamp: at, message: { role: 'user', content: text } }, { type: 'assistant', uuid: 'reply' + n, timestamp: at, message: { content: [{ type: 'text', text: 'Seen ' + n + '.' }] } }]
    : [message('user', 'input_text', 'sent' + n, text), message('assistant', 'output_text', 'reply' + n, 'Seen ' + n + '.')]
  appendFileSync(file, all.map((line) => JSON.stringify(line)).join('\n') + '\n')
}
let input = ''
process.stdin.on('data', async (chunk) => {
  input += chunk.toString()
  for (;;) {
    const start = input.indexOf('\x1b[200~')
    const end = input.indexOf('\x1b[201~')
    if (start < 0 || end < start) break
    // A terminal pastes each line break as a return; both agents make a line break of it again.
    box += input.slice(0, start) + input.slice(start + 6, end).replaceAll('\r', '\n')
    input = input.slice(end + 6)
  }
  if (input.includes('\x1b[200~')) return
  const parts = input.replace(/\x1b\[[IO]/g, '').split('\r')
  input = ''
  const rest = parts.pop()
  for (const part of parts) {
    box += part
    if (!box.trim()) continue
    const text = box
    box = ''
    appendFileSync('submitted', JSON.stringify(text) + '\n')
    await hook('UserPromptSubmit')
    if (text.endsWith('Take your time')) while (!existsSync('go')) await new Promise((done) => setTimeout(done, 50))
    record(text)
    await hook('Stop')
  }
  box += rest
  draw()
})
`)

writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  sessions: [
    { id: 's_claude', vendor: 'claude', cwd: work, title: 'Claude pictures', createdAt: 1, view: 'chat', vendorSessionId: CLAUDE },
    { id: 's_codex', vendor: 'codex', cwd: codexWork, title: 'Codex pictures', createdAt: 2, view: 'chat', vendorSessionId: CODEX },
  ],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: {
    kind: 'split', id: 'split_main', direction: 'row', sizes: [0.5, 0.5],
    children: [{ kind: 'pane', id: 'p_claude', sessionId: 's_claude' }, { kind: 'pane', id: 'p_codex', sessionId: 's_codex' }],
  } }, { id: 'wb_second', name: 'Second', layout: { kind: 'pane', id: 'p_empty', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { claude: `node '${standIn}' claude '${claudeFile}'`, codex: `node '${standIn}' codex '${codexFile}'` } },
}))
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: { ...process.env, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: claudeConfig, CODEX_HOME: codexHome },
})
const submitted = (folder) => {
  const file = join(folder, 'submitted')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
}

try {
  const page = await app.firstWindow()
  // Each chat wide enough for the marks at its right.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 760))
  const chat = (id) => page.locator(`.chat[data-session-id="${id}"]`)
  /** The person's messages of a chat as they show: each picture's place (`read`: it is there), and the words. */
  const messages = (id) => chat(id).locator('.chat-user').evaluateAll((rows) => rows.map((row) => ({
    pictures: [...row.querySelectorAll('.chat-images > *')].map((el) => ({ read: !!el.querySelector('img'), name: el.querySelector('img')?.alt ?? el.getAttribute('aria-label'), width: el.querySelector('img')?.naturalWidth, title: el.title })),
    words: [...row.querySelectorAll('.chat-user-text')].map((el) => el.textContent).join('|'),
    bubbles: row.querySelectorAll('.chat-user-text').length,
    height: row.getBoundingClientRect().height,
  })))
  const withWords = async (id, words) => (await messages(id)).find((m) => m.words.endsWith(words))
  /** One of them, with its pictures read: where the chat has not drawn it, its top or its end is gone to. */
  const find = async (id, which) => {
    let found
    for (const place of ['here', 'top', 'end']) {
      if (place !== 'here') await chat(id).locator('.chat-list').evaluate((list, end) => { list.scrollTop = end ? list.scrollHeight : 0 }, place === 'end')
      if (await until(async () => (found = (await messages(id)).find(which))?.pictures.every((p) => p.read), place === 'here' ? 1_000 : 5_000)) return found
    }
    return found
  }
  const findWords = (id, words) => find(id, (m) => m.words.endsWith(words))
  const settled = (id) => until(async () => {
    const all = await messages(id)
    return all.length > 0 && all.every((m) => m.pictures.every((p) => p.read))
  }, 40_000)

  const look = async (when) => {
    check(`${when}: the pictures are read`, await settled('s_claude') && await settled('s_codex'), JSON.stringify([await messages('s_claude'), await messages('s_codex')]))
    const among = await findWords('s_claude', 'please')
    check(`${when}: a path among the words stays there`, among?.pictures.length === 0 && among.words.includes(wide), JSON.stringify(among))
    const far = await findWords('s_claude', 'Not from there')
    check(`${when}: one of another computer stays a path`, far?.pictures.length === 0 && far.words.includes(network), JSON.stringify(far))
    const missing = await findWords('s_claude', 'Its file is gone')
    check(`${when}: one whose file is gone stays a path`, missing?.pictures.length === 0 && missing.words.startsWith(`\`${gone}\`\n`), JSON.stringify(missing))
    const several = await findWords('s_claude', 'Several')
    check(`${when}: of several, those there show, and only the one gone stays a path`, several?.pictures.map((p) => p.width).join() === '300,90' && several.words === `\`${gone}\`\nSeveral`, JSON.stringify(several))
    const alone = await find('s_claude', (m) => m.pictures.length === 1 && m.bubbles === 0)
    check(`${when}: a picture with no words leaves no empty bubble`, alone?.pictures[0].width === 90, JSON.stringify(await messages('s_claude')))
    const codex = await findWords('s_codex', 'Make it brighter')
    check(`${when}: in a Codex chat, a picture Codex made shows above the words`, codex?.pictures[0]?.width === 200 && codex.words === 'Make it brighter', JSON.stringify(codex))
    check(`${when}: the path is on hover`, codex?.pictures[0]?.title === `Sent as its path, not as the picture\n${exec}`, codex?.pictures[0]?.title)
  }
  await chat('s_claude').locator('.composer textarea').waitFor({ timeout: 40_000 })
  await chat('s_codex').locator('.composer textarea').waitFor({ timeout: 40_000 })
  await look('opened')
  await page.evaluate(() => document.fonts.ready)
  for (const id of ['s_claude', 's_codex']) await chat(id).screenshot({ path: join(shots, `sent-path-pictures-${id}.png`) }).catch(() => {})

  // What is copied, and what is opened large, are the message as sent and the picture itself.
  const codexRow = chat('s_codex').locator('.chat-user').filter({ hasText: 'Make it brighter' })
  await codexRow.getByRole('button', { name: 'Copy message' }).click()
  const copied = await until(() => app.evaluate((_, want) => globalThis.oyakataTestClipboard === want, `${exec}\nMake it brighter`), 5_000)
  check('a copy of the message has the path, as it was sent', copied, String(await app.evaluate(() => globalThis.oyakataTestClipboard)))
  await codexRow.locator('.chat-image').click()
  check('pressed, the picture opens over the app', await until(() => page.locator('.image-viewer-name').innerText().then((name) => name.includes('exec-1.png'), () => false)))
  await page.keyboard.press('Escape')
  await until(async () => (await page.locator('.image-viewer').count()) === 0)

  // Dragged once more, and one a tool gave to the other agent's chat: sent as before.
  const drag = (from, to) => page.evaluate(({ from, to }) => {
    const [source, target] = [document.querySelector(from), document.querySelector(to)]
    const dataTransfer = new DataTransfer()
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }))
  }, { from, to })
  // All the words the person's messages show from now on.
  await page.evaluate(() => {
    window.sentWords = new Set()
    const note = () => document.querySelectorAll('.chat-user-text').forEach((el) => window.sentWords.add(el.textContent))
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const send = async (id, from, words) => {
    await drag(from, `.chat[data-session-id="${id}"] .composer textarea`)
    await until(async () => (await chat(id).locator('.composer-attachments li.named').count()) === 1)
    await chat(id).locator('.composer textarea').fill(words)
    await chat(id).locator('.composer textarea').press('Enter')
  }
  await send('s_claude', '.chat[data-session-id="s_codex"] .chat-image', 'Use this one')
  check('Claude Code is sent the path in backticks and the words', await until(() => submitted(work).length === 1, 20_000) && submitted(work)[0] === `\`${exec}\`\nUse this one`, JSON.stringify(submitted(work)))
  await send('s_codex', '.chat[data-session-id="s_claude"] .row-image', 'And this')
  check('Codex is sent the path and the words', await until(() => submitted(codexWork).length === 1, 20_000) && submitted(codexWork)[0] === `${tool}\nAnd this`, JSON.stringify(submitted(codexWork)))
  check('the message in the Claude Code chat shows the picture', await until(async () => {
    const m = await withWords('s_claude', 'Use this one')
    return m?.pictures[0]?.width === 200 && m.words === 'Use this one'
  }, 20_000), JSON.stringify(await messages('s_claude')))
  check('and the one in the Codex chat', await until(async () => {
    const m = await withWords('s_codex', 'And this')
    return m?.pictures[0]?.width === 160 && m.words === 'And this'
  }, 20_000), JSON.stringify(await messages('s_codex')))
  const flashed = await page.evaluate(() => [...window.sentWords].filter((words) => /(exec-1|tool)\.png/.test(words)))
  check('neither showed its path on the way', flashed.length === 0, JSON.stringify(flashed))

  // Sent while the agent works: it waits over the box as one with an attached picture does.
  await chat('s_claude').locator('.composer textarea').fill('Take your time')
  await chat('s_claude').locator('.composer textarea').press('Enter')
  await until(() => submitted(work).length === 2, 20_000)
  await send('s_claude', '.chat[data-session-id="s_codex"] .chat-image', 'For later')
  const cards = chat('s_claude').locator('.chat-sent-card')
  check('a message that waits says how many are attached, not where', await until(async () => {
    const card = (await cards.allInnerTexts()).find((text) => text.includes('For later'))
    return !!card && /1/.test(card) && !card.includes('.png')
  }), JSON.stringify(await cards.allInnerTexts()))
  writeFileSync(join(work, 'go'), '')
  check('and shows the picture once it went', await until(async () => {
    const m = await withWords('s_claude', 'For later')
    return m?.pictures[0]?.width === 200 && m.words === 'For later'
  }, 20_000), JSON.stringify([submitted(work), await messages('s_claude')]))

  // The answers held back: what is shown meanwhile, and what is asked for.
  const asks = () => app.evaluate(() => globalThis.sentImageAsks)
  await app.evaluate(({ ipcMain }) => {
    globalThis.sentImageAsks = []
    const real = ipcMain._invokeHandlers.get('files:sent-image')
    globalThis.sentImageHold = () => { globalThis.sentImageOpen = new Promise((done) => { globalThis.sentImageGo = done }) }
    globalThis.sentImageHold()
    ipcMain._invokeHandlers.set('files:sent-image', async (...args) => {
      globalThis.sentImageAsks.push(args[1])
      await globalThis.sentImageOpen
      return real(...args)
    })
  })
  // A chat that comes back (its tab brought to the front again) keeps each picture's place as large as it was.
  const before = await messages('s_codex')
  const open = (name) => page.locator('.workbench-list button').filter({ hasText: name }).first().click()
  await open('Second')
  await until(async () => (await chat('s_codex').count()) === 0, 5_000)
  await open('Main')
  await until(async () => (await messages('s_codex')).length === before.length)
  const back = await messages('s_codex')
  check('a chat shown again keeps the room of each picture while it is read again', back.every((m, i) => m.height === before[i].height && m.pictures.every((p) => !p.read)), JSON.stringify([before, back]))
  await app.evaluate(() => globalThis.sentImageGo())
  await app.evaluate(() => { globalThis.sentImageHold(); globalThis.sentImageAsks = [] })
  await page.reload()
  await until(async () => (await asks()).length >= 4, 40_000)
  await until(async () => (await messages('s_codex')).length === 2)
  const waiting = await withWords('s_codex', 'Make it brighter')
  check('until it is read, its place is kept and its path not shown', waiting?.pictures.length === 1 && !waiting.pictures[0].read && waiting.words === 'Make it brighter' && waiting.height > 150, JSON.stringify(waiting))
  check('the path of another computer and one among words are not asked for', !(await asks()).some((path) => path === network) && (await asks()).every((path) => path), JSON.stringify(await asks()))
  await app.evaluate(() => globalThis.sentImageGo())
  await look('made again')

  // The list of the person's messages, from the marks at the right: the words that show, with no file read for it.
  const askedBefore = (await asks()).length
  const sizes = () => page.evaluate(() => ({ window: [innerWidth, innerHeight], chats: [...document.querySelectorAll('.chat')].map((el) => [el.dataset.sessionId, el.offsetWidth, el.querySelector('.chat-list').clientWidth, !!el.querySelector('.chat-rail-anchor')]) }))
  console.log('sizes', JSON.stringify(await sizes()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 760))
  await new Promise((done) => setTimeout(done, 1000))
  console.log('sizes, wider', JSON.stringify(await sizes()))
  await chat('s_claude').getByRole('button', { name: 'Your messages' }).focus()
  await page.keyboard.press('Enter')
  const listed = chat('s_claude').locator('.chat-rail-list .chat-rail-said')
  const inList = async () => (await listed.allInnerTexts()).map((text) => text.trim())
  const expected = [`Compare with ${wide} please`, `\`${network}\` Not from there`, 'Its file is gone', 'Several', 'Pasted image 1', 'Use this one', 'Take your time', 'For later']
  check('the list of messages has the words without the paths of the pictures, and a picture alone as one', await until(async () => JSON.stringify(await inList()) === JSON.stringify(expected), 5_000), JSON.stringify(await inList()))
  await page.keyboard.type('tall.png')
  check('filtered by such a path, it has none', await until(async () => (await inList()).length === 0, 5_000), JSON.stringify(await inList()))
  check('and no picture is read for the list', (await asks()).length === askedBefore, JSON.stringify(await asks()))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // The file taken away since: its path again.
  rmSync(exec)
  await page.reload()
  await settled('s_codex')
  const later = async () => withWords('s_codex', 'Make it brighter')
  check('once its file is gone, the message shows the path', await until(async () => (await later())?.words === `${exec}\nMake it brighter`, 20_000), JSON.stringify(await later()))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
