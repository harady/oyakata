// End-to-end check that an image a Grok Build reply names (`images/<name>`, which the agent saved
// in its own folder of the conversation, not in the project) can be opened from the chat; and that a
// reply that is a picture, and a picture a tool gave before it ended, are shown. Drives
// a build of the app with Playwright, hidden like layout.e2e.mjs.
//
// No real agent is started: the Grok command is set to a small stand-in that speaks ACP and
// answers any message with a reply naming an image; the file stands in Grok's folder (GROK_HOME).
//
//   pnpm build && pnpm e2e grok-reply-image

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const CONVERSATION = '0a0b0c0d-4444-7444-8555-066677788899'
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const grokHome = join(userData, 'grok-home')
const folder = join(grokHome, 'sessions', 'C%3A%5Cwork', CONVERSATION, 'images')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, 'portrait.jpg'), Buffer.from(PIXEL, 'base64'))

const fake = join(userData, 'fake-grok.mjs')
writeFileSync(
  fake,
  `const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n')
const update = (u) => out({ method: 'session/update', params: { sessionId: '${CONVERSATION}', update: u } })
let rest = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  rest += d
  let i
  while ((i = rest.indexOf('\\n')) >= 0) {
    const m = JSON.parse(rest.slice(0, i))
    rest = rest.slice(i + 1)
    if (m.method === 'initialize') out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') out({ id: m.id, result: { sessionId: '${CONVERSATION}' } })
    else if (m.method === 'session/prompt' && m.params.prompt[0].text === 'show') {
      update({ sessionUpdate: 'tool_call', toolCallId: 'read-1', kind: 'read', title: 'shot.png', status: 'in_progress' })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'read-1', content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: '${PIXEL}' } }] })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'read-1', status: 'completed' })
      update({ sessionUpdate: 'agent_message_chunk', messageId: 'picture-1', content: { type: 'image', mimeType: 'image/png', data: '${PIXEL}' } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.method === 'session/prompt') {
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Saved it to images/portrait.jpg and also images/missing.jpg.' } })
      out({ id: m.id, result: { stopReason: 'end_turn' } })
    } else if (m.id !== undefined) out({ id: m.id, result: {} })
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_grok', vendor: 'grok', cwd: work, title: 'Grok chat', createdAt: 1, view: 'chat', chatOnly: true }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_grok' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { grok: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, GROK_HOME: grokHome, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.chat', { timeout: 40000 })
  const box = page.locator('.composer textarea')
  await box.fill('draw')
  await box.press('Enter')
  const list = page.locator('.chat-list')
  check('the reply shows', await until(async () => (await list.innerText()).includes('images/portrait.jpg')), await list.innerText())
  const link = list.locator('.file-link', { hasText: 'images/portrait.jpg' })
  check('the image the conversation holds is a link', await until(async () => (await link.count()) === 1))
  check('one it does not hold stays plain text', (await list.locator('.file-link', { hasText: 'images/missing.jpg' }).count()) === 0)
  await link.click()
  const big = page.locator('.image-viewer img').first()
  await big.waitFor({ timeout: 10000 })
  const src = await big.getAttribute('src')
  check('clicking it shows the image', src?.startsWith('oyakata-image://grok/') === true, String(src))
  check('which loads', await until(async () => big.evaluate((el) => el.complete && el.naturalWidth > 0)))
  await page.keyboard.press('Escape')
  await box.fill('show')
  await box.press('Enter')
  const loads = (images) => until(async () => images.evaluateAll((all) => all.length === 1 && all[0].complete && all[0].naturalWidth > 0))
  check('a reply that is a picture shows it', await loads(list.locator('.chat-reply-images img')), await list.innerText())
  // A row's picture is drawn small on a canvas once it has been read.
  check('so does a tool that gave it before it ended', await until(async () => (await list.locator('.row-images canvas').evaluateAll((all) => all.length === 1 && all[0].width > 0))), await list.innerHTML())
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
