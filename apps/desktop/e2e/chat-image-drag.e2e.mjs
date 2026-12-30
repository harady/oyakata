// End-to-end check of an image of the chat dragged onto a message box: one a tool gave, one the user
// sent, and one opened large, dropped on the same chat's box and on another chat's. Each goes as its
// file's path, not as the picture again: the conversation holds the picture already. Hidden like
// layout.e2e.mjs.
//
// No real agent is started. Each chat runs a stand-in for Claude Code that, as Claude Code does,
// takes every line of a bracketed paste that is an image's path, alone or quoted, in as an image.
//
//   pnpm build && node e2e/chat-image-drag.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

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

/** A small PNG of one colour, so each picture of the test is a different file. */
function png(r, g, b) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (bytes) => {
    let c = 0xffffffff
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const size = 4
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
}

const userData = tempFolder('chat-image-drag-')
const work = join(userData, 'work')
const otherWork = join(userData, 'other')
mkdirSync(work, { recursive: true })
mkdirSync(otherWork, { recursive: true })
const claudeConfig = join(userData, 'claude-config')

const pasted = png(200, 30, 30).toString('base64')
const read = png(30, 160, 30)
const readBefore = png(30, 30, 200).toString('base64')
const sentSmaller = png(90, 90, 90).toString('base64')
// A file the agent read and that still holds the picture; one changed since it was read; and one not
// changed since, though the agent sent it smaller (as Claude Code does with a large picture).
const shot = join(work, 'shot.png')
const changed = join(work, 'changed.png')
const large = join(work, 'large.png')
writeFileSync(shot, read)
writeFileSync(changed, png(240, 240, 0))
writeFileSync(large, png(10, 10, 10))
const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
utimesSync(large, lastWeek, lastWeek)
const readEarlier = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

const conversation = '44444444-5555-4666-8777-888888888888'
const otherConversation = '55555555-6666-4777-8888-999999999999'
const projectFolder = (cwd) => join(claudeConfig, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))
mkdirSync(projectFolder(work), { recursive: true })
mkdirSync(projectFolder(otherWork), { recursive: true })
writeFileSync(
  join(projectFolder(work), `${conversation}.jsonl`),
  [
    { type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pasted } }, { type: 'text', text: 'Here is the screen' }] } },
    { type: 'assistant', uuid: 'a1', message: { content: [
      { type: 'tool_use', id: 'toolu_shot', name: 'Read', input: { file_path: shot } },
      { type: 'tool_use', id: 'toolu_changed', name: 'Read', input: { file_path: changed } },
      { type: 'tool_use', id: 'toolu_large', name: 'Read', input: { file_path: large } },
    ] } },
    // Read a day ago: the changed file was written after that.
    { type: 'user', uuid: 'u2', timestamp: readEarlier, message: { content: [
      { type: 'tool_result', tool_use_id: 'toolu_shot', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: read.toString('base64') } }] },
      { type: 'tool_result', tool_use_id: 'toolu_changed', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: readBefore } }] },
      { type: 'tool_result', tool_use_id: 'toolu_large', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: sentSmaller } }] },
    ] } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'The pictures are read.' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)
writeFileSync(
  join(projectFolder(otherWork), `${otherConversation}.jsonl`),
  [
    { type: 'user', uuid: 'o1', message: { role: 'user', content: 'Another job' } },
    { type: 'assistant', uuid: 'o2', message: { content: [{ type: 'text', text: 'Ready.' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n',
)

/** A stand-in for Claude Code: messages it is sent go to `submitted` in its folder. */
const script = join(userData, 'stand-in.mjs')
  writeFileSync(script, String.raw`
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('2.1.346 (Claude Code)')
  process.exit(0)
}
if (!process.env.OYAKATA_CLI_URL) process.exit(0)
const rule = '─'.repeat(process.stdout.columns || 80)
let box = ''
let images = 0
const draw = () => process.stdout.write('\x1b[2J\x1b[HStand-in ready\r\n' + rule + '\r\n❯ ' +
  (box || '\x1b[2mTry "fix lint errors"\x1b[22m') + '\r\n' + rule + '\r\n  [model]\r\n')
process.stdin.setRawMode?.(true)
process.stdout.write('\x1b[?2004h')
draw()
const settings = args[args.indexOf('--settings') + 1]
// The conversation it goes on with, as the app names it.
const flag = args.findIndex((a) => a === '--resume' || a === '--session-id')
const id = flag >= 0 ? args[flag + 1] : ''
const hooks = settings ? JSON.parse(readFileSync(settings, 'utf8')).hooks : {}
const hook = async (event) => {
  const url = hooks[event]?.[0]?.hooks?.[0]?.url
  if (url) await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hook_event_name: event, session_id: id }) }).catch(() => {})
}
await hook('SessionStart')
await hook('Stop')
// As Claude Code does: every line of a paste that is an image's path, alone or quoted, is taken in as the image.
const isImage = (line) => {
  const file = line.trim().replace(/^"|"$/g, '')
  return /\.png$/i.test(file) && existsSync(file) && readFileSync(file).subarray(0, 4).toString('hex') === '89504e47'
}
let input = ''
process.stdin.on('data', async (chunk) => {
  input += chunk.toString()
  for (;;) {
    const start = input.indexOf('\x1b[200~')
    const end = input.indexOf('\x1b[201~')
    if (start < 0 || end < start) break
    const paste = input.slice(start + 6, end)
    input = input.slice(0, start) + input.slice(end + 6)
    box += paste.split('\n').map((line) => (isImage(line) ? '[Image #' + ++images + '] ' : line)).join('\n')
    draw()
  }
  if (input.includes('\x1b[200~')) return
  const parts = input.replace(/\x1b\[[IO]/g, '').split('\r')
  input = ''
  const rest = parts.pop()
  let sent = 0
  for (const part of parts) {
    box += part
    if (!box.trim()) continue
    appendFileSync('submitted', box.trim() + '\n---\n')
    box = ''
    sent++
  }
  box += rest
  draw()
  for (; sent > 0; sent--) {
    await hook('UserPromptSubmit')
    await hook('Stop')
  }
})
`)

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [
      { id: 's_read', vendor: 'claude', cwd: work, title: 'Pictures read', createdAt: 1, view: 'chat', vendorSessionId: conversation },
      { id: 's_other', vendor: 'claude', cwd: otherWork, title: 'Another job', createdAt: 2, view: 'chat', vendorSessionId: otherConversation },
    ],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: {
      kind: 'split', id: 'split_main', direction: 'row', sizes: [0.5, 0.5],
      children: [{ kind: 'pane', id: 'p_read', sessionId: 's_read' }, { kind: 'pane', id: 'p_other', sessionId: 's_other' }],
    } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${script}'` } },
  }),
)
const app = await electron.launch({
  executablePath: electronPath,
  args: [...rootArgs, appDir],
  env: {
    ...process.env,
    OYAKATA_USER_DATA: userData,
    OYAKATA_HIDDEN: '1',
    OYAKATA_LANGUAGE: 'en',
    OYAKATA_CLI_URL: '',
    OYAKATA_SESSION_ID: '',
    CLAUDE_CONFIG_DIR: claudeConfig,
  },
})
const submitted = (folder) => {
  const file = join(folder, 'submitted')
  return existsSync(file) ? readFileSync(file, 'utf8').split('---').map((m) => m.trim()).filter(Boolean) : []
}
const copies = join(userData, 'chat-images')

try {
  let page = await app.firstWindow()
  const chatOf = (id) => `.chat[data-session-id="${id}"]`
  await page.waitForSelector(`${chatOf('s_read')} .row-image`, { timeout: 40_000 })
  await page.waitForSelector(`${chatOf('s_other')} .composer textarea`, { timeout: 40_000 })
  const named = (id) => page.locator(`${chatOf(id)} .composer-attachments li.named`)

  // The row of the turn's steps shows the three images.
  const thumbs = page.locator(`${chatOf('s_read')} .turn-steps > summary .row-image`)
  const draggable = page.locator(`${chatOf('s_read')} .row-image[draggable="true"]`)
  const every = page.locator(`${chatOf('s_read')} .row-image`)
  check('every image a tool gave can be dragged', await until(async () => (await thumbs.count()) === 3 && (await draggable.count()) === (await every.count())), `${await thumbs.count()} ${await draggable.count()} ${await every.count()}`)
  // Opened, the run's row shows them too, and each call's own its one.
  const steps = page.locator(`${chatOf('s_read')} .turn-steps`)
  await steps.locator('> summary').click()
  await steps.locator('.chat-tool-run > summary').click()
  check('nor is there one in the rows it opens to that cannot', await until(async () => (await every.count()) === 9 && (await draggable.count()) === 9), `${await draggable.count()} of ${await every.count()}`)
  await steps.locator('.chat-tool-run > summary').click()
  await steps.locator('> summary').click()
  check('an image the user sent can be dragged', (await page.locator(`${chatOf('s_read')} .chat-image[draggable="true"]`).count()) === 1)

  // A drag is made from the page: the image's own dragstart fills the data, the place dropped on takes it.
  const drag = (from, to, end = true) =>
    page.evaluate(({ from, to, end }) => {
      const source = document.querySelector(from)
      const target = document.querySelector(to)
      const data = new DataTransfer()
      source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }))
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }))
      const taken = !target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
      if (end) source.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: data }))
      return taken
    }, { from, to, end })

  // Let go where it was picked up, in the conversation: nothing is attached.
  const missed = await drag(`${chatOf('s_read')} .row-image`, `${chatOf('s_read')} .chat-user`)
  check('let go in the conversation, an image is not taken', !missed && (await page.locator(`${chatOf('s_read')} .composer-attachments li`).count()) === 0)

  await drag(`${chatOf('s_read')} .row-image`, `${chatOf('s_read')} .composer textarea`)
  check('dropped on its own chat\'s box, an image a tool gave is attached by its path', await until(async () => (await named('s_read').count()) === 1))
  check('marked as going by its path', (await named('s_read').first().innerText()).includes('Path'), await named('s_read').first().innerText())
  check('named by the file the tool read, which still holds that picture', ((await named('s_read').first().getAttribute('title')) ?? '').includes(shot), await named('s_read').first().getAttribute('title'))

  await drag(`${chatOf('s_read')} .row-image:nth-of-type(2)`, `${chatOf('s_read')} .composer textarea`)
  check('a second one is attached too', await until(async () => (await named('s_read').count()) === 2))
  const secondTitle = (await named('s_read').nth(1).getAttribute('title')) ?? ''
  check('a file changed since it was read is not named: the app\'s copy of the picture is', secondTitle.includes(copies) && !secondTitle.includes(changed), secondTitle)

  await drag(`${chatOf('s_read')} .row-image:nth-of-type(3)`, `${chatOf('s_read')} .composer textarea`)
  check('a third one is attached', await until(async () => (await named('s_read').count()) === 3))
  const thirdTitle = (await named('s_read').nth(2).getAttribute('title')) ?? ''
  check('a file not changed since it was read is named, though the agent sent its picture smaller', thirdTitle.includes(large), thirdTitle)

  await drag(`${chatOf('s_read')} .chat-image`, `${chatOf('s_other')} .composer textarea`)
  check('an image the user sent, dropped on another chat\'s box, is attached there by its path', await until(async () => (await named('s_other').count()) === 1))
  check('as the app\'s copy of it', ((await named('s_other').first().getAttribute('title')) ?? '').includes(copies), await named('s_other').first().getAttribute('title'))

  // Opened large: its handle drags it, and the viewer lets the drop through to the box under it.
  await page.locator(`${chatOf('s_read')} .row-image`).first().click()
  const viewer = page.locator('.image-viewer')
  await viewer.waitFor({ timeout: 10_000 })
  const handle = viewer.locator('.image-viewer-drag')
  check('an image opened large has a handle to drag it into a message', await handle.isVisible())
  await drag('.image-viewer-drag', `${chatOf('s_other')} .composer textarea`, false)
  check('while it is dragged, the viewer lets drops through', await until(() => page.locator('.image-viewer-backdrop.handing').evaluate((el) => getComputedStyle(el).pointerEvents === 'none').catch(() => false), 5_000))
  check('it is attached to the box it was dropped on', await until(async () => (await named('s_other').count()) === 2))
  await page.evaluate(() => document.querySelector('.image-viewer-drag').dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: new DataTransfer() })))
  check('and the viewer closes once it is dropped', await until(async () => (await viewer.count()) === 0, 5_000))

  const send = async (id, words) => {
    const box = page.locator(`${chatOf(id)} .composer textarea`)
    await box.fill(words)
    await box.press('Enter')
  }
  await send('s_read', 'What changed between them?')
  check('the message reaches Claude Code', await until(() => submitted(work).length > 0, 20_000), JSON.stringify(submitted(work)))
  const message = submitted(work)[0] ?? ''
  check('with no picture in it', !message.includes('[Image #'), JSON.stringify(message))
  check('naming the file the tool read, in backticks so it stays words', message.includes('`' + shot + '`'), JSON.stringify(message))
  check('and the app\'s copy of the changed one, and the file of the one sent smaller', message.includes('`' + copies) && message.includes('`' + large + '`'), JSON.stringify(message))
  check('then the words', message.endsWith('What changed between them?'), JSON.stringify(message))

  // Kept as going by its path when the page is made again (as after a restart). A file read from
  // disk is sent from the app's own copy after a reload, as any file attached is.
  await page.reload()
  page = await app.firstWindow()
  await page.waitForSelector(`${chatOf('s_other')} .composer textarea`, { timeout: 40_000 })
  check('after a reload, the images still go by their paths', await until(async () => (await named('s_other').count()) === 2, 20_000))

  await send('s_other', 'Look at these')
  check('the other chat\'s message reaches its Claude Code', await until(() => submitted(otherWork).length > 0, 20_000), JSON.stringify(submitted(otherWork)))
  const other = submitted(otherWork)[0] ?? ''
  check('with no picture in it either', !other.includes('[Image #') && (other.match(/`[^`]+\.png`/g) ?? []).length === 2, JSON.stringify(other))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
