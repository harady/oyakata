// End-to-end check of the chat view for Codex, driving a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. No real agent is started: the Codex command
// is set to a small stand-in (written below) that writes a conversation file
// the way Codex does, in a temporary CODEX_HOME, and answers what it receives
// in its terminal.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { COMMAND, command } from './commandKey.mjs'
import { tabMenuItems as readTabMenu } from './tabMenu.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
const shotsDir = join(repo, '.scratch', 'e2e')
const userData = tempFolder()
const codexHome = join(userData, 'codex-home')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const ID = '019a0000-1111-7222-8333-444455556666'
const day = join(codexHome, 'sessions', '2026', '01', '02')
mkdirSync(day, { recursive: true })
const file = join(day, `rollout-2026-01-02T03-04-05-${ID}.jsonl`)
// Another conversation in the same folder, which must not be shown.
writeFileSync(
  join(day, 'rollout-2026-01-02T03-00-00-019a0000-9999-7222-8333-444455556666.jsonl'),
  JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'another conversation' }] } }) + '\n',
)

const item = (payload) => ({ timestamp: '2026-01-02T03:04:05Z', type: 'response_item', payload })
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC'
/** A PNG with the same colors on each row, large enough to tell from a thumbnail. */
function rowPng(w, h, colorAt) {
  const crc = (buf) => {
    let c = ~0
    for (const byte of buf) {
      c ^= byte
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), 8 + data.length)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, (_, x) => colorAt(x)).flat())])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
  return `data:image/png;base64,${png.toString('base64')}`
}
const MADE = rowPng(320, 200, () => [230, 120, 40])
// A wide screenshot with information near its edges and nothing in the middle.
const STRIP = rowPng(940, 44, (x) => x < 235 ? [240, 20, 20] : x >= 705 ? [20, 20, 240] : [255, 255, 255])
const history = [
  { type: 'session_meta', payload: { id: ID, cwd: repo } },
  item({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>secret</permissions instructions>' }] }),
  item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions for the repo\n\n<INSTRUCTIONS>rules</INSTRUCTIONS>' }, { type: 'input_text', text: '<environment_context>\n  <cwd>/w</cwd>\n</environment_context>' }] }),
  item({ type: 'message', id: 'u1', role: 'user', content: [{ type: 'input_text', text: '<image name=[Image #1]>' }, { type: 'input_image', image_url: PNG }, { type: 'input_text', text: '</image>' }, { type: 'input_text', text: 'What does the docs folder hold?' }] }),
  item({ type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'zzz' }),
  item({ type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'ls docs', workdir: repo }), call_id: 'call_1' }),
  item({ type: 'function_call_output', call_id: 'call_1', output: 'Exit code: 0\nWall time: 0.1 seconds\nOutput:\nrequirements.md\nroadmap.md' }),
  item({ type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: docs/roadmap.md\n@@\n-a\n+b\n*** End Patch', call_id: 'call_2' }),
  item({ type: 'custom_tool_call_output', call_id: 'call_2', output: 'Exit code: 1\nOutput:\npatch did not apply' }),
  item({ type: 'message', id: 'a1', role: 'assistant', content: [{ type: 'output_text', text: 'Two files:\n\n| File | What |\n|---|---|\n| requirements.md | The requirements |\n| roadmap.md | What is next |\n\nSee **roadmap.md**.' }] }),
  { type: 'event_msg', payload: { type: 'turn_aborted', turn_id: 't1', reason: 'interrupted' } },
  // A turn that made an image: its output holds the image's data, as Codex records it.
  item({ type: 'message', id: 'u2', role: 'user', content: [{ type: 'input_text', text: 'Draw a girl jumping' }] }),
  item({ type: 'custom_tool_call', name: 'exec', input: 'generatedImage(await tools.image_gen__imagegen({prompt: "a girl jumping"}))', call_id: 'call_3' }),
  item({ type: 'custom_tool_call_output', call_id: 'call_3', output: [{ type: 'input_text', text: 'Script completed' }, { type: 'input_image', image_url: MADE, detail: 'original' }] }),
  item({ type: 'custom_tool_call', name: 'exec', input: 'await tools.view_image({path: "screenshot.png"})', call_id: 'call_4' }),
  item({ type: 'custom_tool_call_output', call_id: 'call_4', output: [{ type: 'input_image', image_url: STRIP, detail: 'original' }] }),
  item({ type: 'message', id: 'a2', role: 'assistant', content: [{ type: 'output_text', text: 'Here she is, mid-jump.' }] }),
]
writeFileSync(file, history.map((h) => JSON.stringify(h)).join('\n') + '\n')

// The stand-in agent. Bracketed paste on, as the Codex terminal app has it.
// Asked to "run the build", it asks for approval as Codex 0.172 does: it
// sends the PermissionRequest hook through the relay the app gave it (in its
// -c arguments) and waits for the hook's answer. Allowed or denied, it goes on;
// with no decision, it draws its own prompt and waits for a key.
const fake = join(userData, 'fake-codex.mjs')
const menuKeys = join(userData, 'menu-keys.jsonl')
const modelMenu = [
  '  Approaching rate limits',
  '  Switch to sample-mini for lower credit usage?',
  '',
  '› 1. Switch to sample-mini                  Uses fewer credits.',
  '  2. Keep current model',
  '  3. Keep current model (never show again)  Hide model reminders.',
  '',
  '  enter select · esc back',
].join('\r\n')
writeFileSync(menuKeys, '')
writeFileSync(
  fake,
  `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
// Started for a usage reading, not as the session: it has nothing to say (what it is sent is not typed).
if (process.argv.includes('app-server')) process.exit(0)
const file = process.env.OYAKATA_E2E_ROLLOUT
// The app's hook relay, from the -c options it starts Codex with; its address is in the script, or
// (Linux, macOS) in the curl config beside it.
const relay = process.argv.slice(2).map((a) => /command='([^']+)'/.exec(a)?.[1]).find(Boolean)
const endpoint = relay ? /(http:\\/\\/127\\.0\\.0\\.1:[^"' ]+)/.exec((readFileSync(relay, 'utf8') + (existsSync(relay.replace(/[.](sh|cmd)$/, '.curl')) ? readFileSync(relay.replace(/[.](sh|cmd)$/, '.curl'), 'utf8') : '')))?.[1] : undefined
const hook = (name) =>
  endpoint && fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: name, session_id: '${ID}' }) }).catch(() => {})
// The relay that waits for the chat's answer to a permission request.
const permissionArg = process.argv.find((a) => a.startsWith('hooks.PermissionRequest='))
const permissionRelay = permissionArg && /command='([^']+)'/.exec(permissionArg)?.[1]
process.stdout.write('\\x1b[?2004h' + 'stand-in codex ready' + (permissionRelay ? ' with hooks' : '') + '\\r\\n')
let n = 0
let buf = ''
let asking = false
let menu = null
const line = (payload) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item', payload })
const ask = () => {
  const body = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'x', tool_name: 'Bash', tool_input: { command: 'pnpm build', description: 'The build writes to dist.' } })
  process.stdout.write('Running hook\\r\\n')
  const child = spawn(process.platform === 'win32' ? 'cmd.exe' : permissionRelay, process.platform === 'win32' ? ['/c', permissionRelay] : [])
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.on('close', () => {
    let decision = ''
    try {
      decision = JSON.parse(out).hookSpecificOutput?.decision?.behavior ?? ''
    } catch {}
    if (decision) return process.stdout.write('approval: ' + decision + ' by hook\\r\\n')
    asking = true
    process.stdout.write(
      'Would you like to run the following command?\\r\\n $ pnpm build\\r\\n' +
        '\\u203a 1. Yes, proceed (y)\\r\\n' +
        "  2. Yes, and don't ask again for commands that start with \`pnpm build\` (p)\\r\\n" +
        '  3. No, and tell Codex what to do differently (esc)\\r\\n\\r\\nPress enter to confirm or esc to cancel\\r\\n',
    )
  })
  child.stdin.end(body)
}
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  if (menu) {
    appendFileSync(${JSON.stringify(menuKeys)}, JSON.stringify(d) + '\\n')
    if ((menu === 'model' && /^[123]$/.test(d)) || d === '\\x1b') {
      menu = null
      process.stdout.write('\\x1b[2J\\x1b[HCodex ready\\r\\n')
    }
    return
  }
  if (asking) {
    asking = false
    const answer = d === 'y' ? 'proceed' : d === 'p' ? 'always' : d === '\\x1b' ? 'declined' : 'key ' + JSON.stringify(d)
    process.stdout.write('approval: ' + answer + '\\r\\n')
    return
  }
  buf += d
  let i
  while ((i = buf.search(/[\\r\\n]/)) >= 0) {
    const raw = buf.slice(0, i)
    buf = buf.slice(i + 1)
    const text = raw.replace(/\\x1b\\[20[01]~/g, '').trim()
    if (!text) continue
    if (text === 'run the build') {
      ask()
      continue
    }
    if (text === 'hold this turn open') void hook('UserPromptSubmit')
    if (text === 'release the queued draft') void hook('Stop')
    n++
    // 'model <id>' is a whole turn as Codex records it: the turn's settings, its tokens, and the hooks around it.
    if (text.startsWith('model ')) {
      void hook('UserPromptSubmit')
      const turn = { type: 'turn_context', payload: { model: text.slice(6), effort: 'high', approval_policy: 'on-request', approvals_reviewer: text.includes('self') ? 'auto_review' : 'user', sandbox_policy: { type: 'workspace-write' } } }
      const tokens = { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 64600 }, model_context_window: 258400 } } }
      appendFileSync(file, JSON.stringify(turn) + '\\n' + JSON.stringify(tokens) + '\\n')
      setTimeout(() => void hook('Stop'), 300)
    }
    appendFileSync(
      file,
      [
        line({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] }),
        line({ type: 'message', id: 'mu' + n, role: 'user', content: [{ type: 'input_text', text }] }),
        line({ type: 'message', id: 'ma' + n, role: 'assistant', content: [{ type: 'output_text', text: 'Codex echo: ' + text }] }),
      ].join('\\n') + '\\n',
    )
    if (text === 'show model choices' || text === 'show another menu') {
      menu = text === 'show model choices' ? 'model' : 'other'
      const screen = menu === 'model' ? ${JSON.stringify(modelMenu)} : 'Choose a workspace\\r\\n› 1. Open it\\r\\n  2. Stay here\\r\\n  enter select · esc back'
      process.stdout.write('\\x1b[2J\\x1b[H' + screen)
    } else process.stdout.write('got: ' + text + '\\r\\n')
  }
})
`,
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    // A conversation to resume, as after an app restart.
    sessions: [{ id: 's_codex', vendor: 'codex', cwd: repo, title: 'Docs', createdAt: 0, vendorSessionId: ID }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { codex: `node '${fake}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, CLAUDE_CONFIG_DIR: join(userData, 'claude-home'), OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CODEX_HOME: codexHome, OYAKATA_E2E_ROLLOUT: file },
})
const page = await app.firstWindow()
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}


// Terminal or chat is chosen from the tab's right-click menu.
const tabMenuItems = () => readTabMenu(page)
const showAs = async (name) => {
  await page.locator('.pane .tab.on').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name, exact: true }).click()
}

try {
  await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('stand-in codex ready'), null, { timeout: 30_000 })
  // Right after start, with no chat ever shown: an approval is not held, and Codex shows its own prompt.
  await page.locator('.pane .xterm').click()
  await page.keyboard.type('run the build')
  await page.keyboard.press('Enter')
  const atOnce = await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('Press enter to confirm'), null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('with no chat shown since start, Codex’s own prompt appears in the terminal at once', atOnce)
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Escape')
  const declinedFirst = await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('approval: declined'), null, { timeout: 5_000 }).then(() => true, () => false)
  check('Esc in the terminal answers it there', declinedFirst, await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent.slice(-300)))
  const menuItems = (await tabMenuItems()).join(',')
  // Hand off to is there once an agent it can go to is found on the computer, or while that is asked: see handoff.e2e.mjs for what it lists.
  check('a Codex tab offers the session and folder actions on right-click', /^Chat,Terminal,Continue in chat,Rename…,Copy\[Copy session ID(\|Copy branch name)?\],(File Explorer|Finder|File manager),Open in\[VS Code[^\]]*\],Terminal\[Open terminal in new window\|Open terminal here\|Split terminal right\|Split terminal down\|Quick commands…(\|Reset terminal)?\],New conversation in this session,(Hand off to\[[^\]]+\],)?Move to workbench\[Main\|New workbench\],Move to new window,Pin tab,Close tab$/.test(menuItems), menuItems)
  check('the pane header has no Terminal | Chat switch', (await page.locator('.view-switch').count()) === 0)

  await showAs('Chat')
  const chat = page.locator('.chat')
  await chat.locator('.md table').waitFor({ timeout: 15_000 })
  const users = await chat.locator('.chat-user-text').allInnerTexts()
  check('only what the user wrote is shown as their message', users.join(' | ') === 'What does the docs folder hold? | Draw a girl jumping', users.join(' | '))
  check('the pasted image is shown', (await chat.locator('.chat-images img').count()) === 1)
  const all = await chat.innerText()
  check('instructions, the environment and other conversations are left out', !/AGENTS\.md|environment_context|permissions instructions|another conversation/.test(all))
  // The two calls between replies show as one row; it opens to list them.
  const run = chat.locator('.chat-tool-run')
  const runText = (await run.locator('summary').first().innerText()).replace(/\s+/g, ' ').trim()
  check('the calls between two replies are one row saying what they did', runText === '✕ Edited 1 file · Ran 1 command · 1 failed', runText)
  await run.locator('summary').first().click()
  const tools = run.locator('.tool-run-calls .chat-tool')
  const shell = (await tools.nth(0).locator('summary').innerText()).replace(/\s+/g, ' ')
  check('a shell call shows its command and that it finished', shell.includes('Shell ls docs') && (await tools.nth(0).getAttribute('class')).includes('done'), shell)
  const edit = (await tools.nth(1).locator('summary').innerText()).replace(/\s+/g, ' ')
  check('a patch shows its file, and a failed one is marked', edit.includes('Edit docs/roadmap.md') && (await tools.nth(1).getAttribute('class')).includes('error'), edit)
  check('the answer’s table is a real table', (await chat.locator('.md table td').count()) === 4)
  check('an interruption is noted', (await chat.locator('.chat-notice').innerText()).includes('Interrupted'))
  await shot('codex-chat-1-history.png')

  // The image a turn made: small at the end of its folded row, seen without opening it, from the app's own folder.
  const stepsRow = chat.locator('.turn-steps', { hasText: 'Generated 1 image' })
  const thumbnails = stepsRow.locator('> summary .row-images canvas')
  const made = thumbnails.first()
  const strip = thumbnails.nth(1)
  check('both images are shown at the end of the folded row', (await thumbnails.count()) === 2 && !(await stepsRow.evaluate((el) => el.open)))
  const madeDrawn = await page
    .waitForFunction(() => {
      const c = document.querySelector('.turn-steps > summary .row-images canvas')
      return !!c && c.width > 1 && Math.round(c.getBoundingClientRect().height) === 25
    }, null, { timeout: 10_000 })
    .then(() => true, () => false)
  // 320 by 200, drawn 25 pixels high: made at that size, not the whole image.
  check('drawn small, at the size it is shown', madeDrawn && (await made.evaluate((c) => c.height)) === Math.round(25 * (await page.evaluate(() => window.devicePixelRatio))), String(await made.evaluate((c) => `${c.width}x${c.height}`)))
  check('the copy is kept in the app’s data folder', readdirSync(join(userData, 'chat-images')).some((n) => n.endsWith('.png')))
  check('its data is not in the tool’s output', !(await chat.innerText()).includes('iVBORw0K'))
  await shot('codex-chat-1b-made-image.png')
  await made.click()
  const viewer = page.locator('.image-viewer')
  check('clicked, it opens large over the app, and the row stays folded', (await viewer.waitFor({ timeout: 5_000 }).then(() => true, () => false)) && !(await stepsRow.evaluate((el) => el.open)))
  const full = viewer.locator('img')
  check('read from the app’s copy, not passed as its data', /^oyakata-image:\/\/chat\/[0-9a-f]{64}\.png$/.test(await full.getAttribute('src')), await full.getAttribute('src'))
  check('and can be opened in another app', (await viewer.getByRole('button', { name: 'Open in another app' }).count()) === 1)
  // The chat has more than one image: the arrow keys step through them, one at a time.
  const counter = viewer.locator('.image-viewer-count')
  const before = await counter.innerText().catch(() => '')
  check('with several images it says which one this is', /^\d+ \/ \d+$/.test(before), before)
  const [here, total] = before.split(' / ').map(Number)
  await page.keyboard.press(here < total ? 'ArrowRight' : 'ArrowLeft')
  const stepped = await page
    .waitForFunction((was) => document.querySelector('.image-viewer-count')?.textContent !== was, before, { timeout: 3_000 })
    .then(() => true, () => false)
  check('an arrow key steps to the other image', stepped, `${before} -> ${await counter.innerText()}`)
  // Marks and their notes stay with their image while the viewer is open.
  await viewer.getByRole('button', { name: 'Annotate', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.image-viewer-canvas')?.style.opacity === '1')
  const marked = await viewer.locator('.image-viewer-canvas img').boundingBox()
  await page.mouse.click(marked.x + marked.width / 2, marked.y + marked.height / 2)
  const note = viewer.getByRole('textbox', { name: 'Note 1' })
  await note.fill('keep this note')
  const marksOn = await counter.innerText()
  const [markedAt, markedOf] = marksOn.split(' / ').map(Number)
  await viewer.getByRole('button', { name: markedAt < markedOf ? 'Next image' : 'Previous image' }).click()
  check('the other image has no marks of this one', (await note.count()) === 0)
  await viewer.getByRole('button', { name: markedAt < markedOf ? 'Previous image' : 'Next image' }).click()
  check('back on the marked image, its mark and note are there', (await viewer.locator('.image-mark').count()) === 1 && (await note.inputValue({ timeout: 2000 }).catch(() => '')) === 'keep this note')
  await viewer.getByRole('button', { name: 'Annotate', exact: true }).click()
  await page.keyboard.press('Escape')
  check('Esc closes it', await viewer.waitFor({ state: 'detached', timeout: 5_000 }).then(() => true, () => false))

  // Test what the thumbnail paints: its backing canvas can have the right pixels while CSS clips them.
  await strip.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const canvas = document.querySelectorAll('.turn-steps > summary .row-images canvas')[1]
    return canvas?.getContext('2d')?.getImageData(0, 0, 1, 1).data[0] === 240
  })
  const boxOfStrip = await strip.boundingBox()
  const edges = await app.evaluate(async ({ BrowserWindow }, box) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    const y = Math.floor(box.y + box.height / 2)
    const colors = []
    for (const fraction of [0.15, 0.85]) {
      const x = Math.floor(box.x + box.width * fraction)
      const pixel = await wc.capturePage({ x, y, width: 1, height: 1 })
      const [b, g, r] = pixel.toBitmap()
      colors.push([r, g, b])
    }
    return colors
  }, boxOfStrip)
  check('a wide screenshot restored from history shows both ends in its thumbnail',
    edges[0][0] > 180 && edges[0][2] < 80 && edges[1][2] > 180 && edges[1][0] < 80, JSON.stringify(edges))

  const box = chat.getByRole('textbox')
  const pin = page.locator('.sidebar .s-pin')
  await box.focus()
  await page.keyboard.down(COMMAND)
  await page.keyboard.down('Alt')
  await page.keyboard.down('KeyP')
  await pin.waitFor({ timeout: 5000 })
  await page.keyboard.down('KeyP')
  await page.keyboard.up('KeyP')
  await page.keyboard.up('Alt')
  await page.keyboard.up(COMMAND)
  check('the pin shortcut pins the focused chat once even when held', (await pin.count()) === 1)
  await box.press(command('Control+Alt+KeyP'))
  check('pressing again unpins it', await pin.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false))
  await box.fill('A draft to keep')
  const rename = page.locator('.pane .tab-edit')
  await box.press(command('Control+Alt+KeyR'))
  await rename.waitFor({ timeout: 5000 })
  check('the rename shortcut opens the focused chat tab name', (await rename.inputValue()) === 'Docs')
  await rename.fill('Canceled name')
  await rename.press('Escape')
  const focusReturnsToDraft = () => page.waitForFunction(() => document.activeElement?.matches('.composer-box textarea'), null, { timeout: 5000 })
  await focusReturnsToDraft()
  check('Escape keeps the old name and returns focus to the draft', (await page.locator('.pane .tab.on .tab-title').innerText()) === 'Docs')
  await box.press(command('Control+Alt+KeyR'))
  await rename.fill('Roadmap chat')
  await rename.press('Enter')
  await focusReturnsToDraft()
  check('renaming with Enter keeps the existing draft', (await page.locator('.pane .tab.on .tab-title').innerText()) === 'Roadmap chat' &&
    (await box.inputValue()) === 'A draft to keep')
  await box.press(command('Control+Alt+KeyR'))
  await rename.fill('Docs')
  await rename.press('Enter')
  await focusReturnsToDraft()
  await box.fill('Please summarize the roadmap')
  await box.press('Enter')
  await chat.getByText('Codex echo: Please summarize the roadmap').waitFor({ timeout: 15_000 })
  check('a message reaches Codex and its answer is shown', true)
  const after = await chat.locator('.chat-user-text').allInnerTexts()
  check('the sent message appears once', after.filter((t) => t === 'Please summarize the roadmap').length === 1, after.join(' | '))
  await shot('codex-chat-2-sent.png')

  await showAs('Terminal')
  const reached = await page
    .waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('got: Please summarize the roadmap'), null, { timeout: 5_000 })
    .then(() => true, () => false)
  check('the stand-in got it in its terminal', reached)

  // At the end of each turn the chips read Codex's model and context from its conversation file.
  await showAs('Chat')
  await box.fill('model gpt-test-1')
  await box.press('Enter')
  const contextChip = page.locator('.context-chip')
  check('the context Codex reports shows next to its chips', await contextChip.waitFor({ timeout: 10_000 }).then(async () => (await contextChip.innerText()).trim() === '25%', () => false))
  await box.fill('model gpt-test-2')
  await box.press('Enter')
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions[0].launch ?? {}
  const followed = await page
    .waitForFunction(() => document.querySelector('.model-chip')?.textContent?.startsWith('gpt-test-2'), null, { timeout: 10_000 })
    .then(() => true, () => false)
  check('a model changed in Codex moves its chip', followed, await page.locator('.model-chip').innerText())
  await page.waitForTimeout(800)
  check('and becomes the session’s launch option', saved().model === 'gpt-test-2', JSON.stringify(saved()))

  // A turn whose requests Codex reviewed itself: the chip does not name a mode that asks the person.
  const chipSays = (custom) => page
    .waitForFunction((want) => (document.querySelector('.permission-chip')?.textContent?.trim() === 'Custom permissions') === want, custom, { timeout: 10_000 })
    .then(() => true, () => false)
  await box.fill('model gpt-test-2-self')
  await box.press('Enter')
  check('a turn Codex reviewed itself shows on the permission chip', await chipSays(true), await page.locator('.permission-chip').innerText())
  await page.waitForTimeout(800)
  check('and is not made a launch option', saved().permission !== 'custom', JSON.stringify(saved()))
  await box.fill('model gpt-test-2')
  await box.press('Enter')
  check('and goes once the person is asked again', await chipSays(false), await page.locator('.permission-chip').innerText())

  // An approval: Codex waits for the hook's answer, and the chat gives it, as for Claude Code.
  check('the stand-in got the hook relay', await page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('ready with hooks')))
  await showAs('Chat')
  const card = chat.getByRole('alertdialog')
  // Typed, as a person would: the same words put in the box without typing within two seconds of
  // being sent are taken for the sent message coming back, and are not sent again.
  const askFor = async () => {
    await box.fill('')
    await box.pressSequentially('run the build')
    await box.press('Enter')
    return card.getByRole('button', { name: 'Yes', exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  }
  const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
  const terminalShows = (text) =>
    page
      .waitForFunction((t) => document.querySelector('.pane .xterm-rows')?.textContent.includes(t), text, { timeout: 5_000 })
      .then(() => true, () => false)
  // The terminal is drawn only while it is shown, so it is shown to read what the stand-in got.
  const terminalHas = async (text) => {
    await showAs('Terminal')
    const seen = await terminalShows(text)
    await showAs('Chat')
    return seen
  }
  check('a Codex approval shows as a card in the chat', await askFor())
  check('the permission hook can take a reason', await card.getByRole('button', { name: 'Decline with reason' }).isVisible())
  check('the card shows the command', (await card.locator('.approval-detail').innerText()).includes('pnpm build'))
  await shot('codex-chat-3-approval.png')
  await card.getByRole('button', { name: 'Yes', exact: true }).click()
  check('the card closes once answered', await card.waitFor({ state: 'detached', timeout: 3_000 }).then(() => true, () => false))
  check('Yes reaches Codex as the hook’s answer', await terminalHas('approval: allow by hook'))
  await askFor()
  await card.getByRole('button', { name: 'No', exact: true }).click()
  check('No reaches Codex as a denial', await terminalHas('approval: deny by hook'))

  // Shown as a terminal, nothing would show while the chat held the question: it is let go, and Codex draws its prompt.
  // Codex's prompts drawn so far (one was drawn at the start), to wait for the next one.
  const prompts = () => page.evaluate(() => (document.querySelector('.pane .xterm-rows')?.textContent.match(/Press enter to confirm/g) ?? []).length)
  const nextPrompt = (count) =>
    page
      .waitForFunction((n) => (document.querySelector('.pane .xterm-rows')?.textContent.match(/Press enter to confirm/g) ?? []).length > n, count, { timeout: 5_000 })
      .then(() => true, () => false)
  await askFor()
  await card.getByRole('button', { name: 'Show terminal' }).click()
  await page.locator('.pane .xterm-rows').waitFor()
  check('Show terminal lets the question go, and Codex shows its own prompt', await nextPrompt(1), (await terminalText()).slice(-200))
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('y')
  check('the prompt is answered in the terminal as usual', await terminalShows('approval: proceed'))
  const drawn = await prompts()
  await page.keyboard.type('run the build')
  await page.keyboard.press('Enter')
  check('asked while shown as a terminal, Codex’s own prompt appears there', await nextPrompt(drawn), (await terminalText()).slice(-200))
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Escape')

  // The first match is inside a folded turn, far enough back that the chat has not drawn it.
  const transcriptMessage = (role, text) => item({
    type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
  })
  const oldMatch = 'Earlier 計画 [plan]'
  const newMatch = 'Latest 計画 [PLAN]'
  const historyForFind = [
    transcriptMessage('user', 'An earlier question'),
    transcriptMessage('assistant', oldMatch),
    item({ type: 'function_call', name: 'shell_command', arguments: JSON.stringify({ command: 'ls docs', workdir: repo }), call_id: 'find_history' }),
    item({ type: 'function_call_output', call_id: 'find_history', output: 'README.md' }),
    transcriptMessage('assistant', 'The final answer to the earlier question'),
    ...Array.from({ length: 90 }, (_, i) => [
      transcriptMessage('user', 'Following question ' + i),
      transcriptMessage('assistant', 'Following answer ' + i),
    ]).flat(),
    transcriptMessage('user', newMatch),
    transcriptMessage('assistant', 'Visible **bold sample** with [Read docs](https://example.invalid/qa-marker).'),
  ]
  appendFileSync(file, historyForFind.map((entry) => JSON.stringify(entry)).join('\n') + '\n')
  await showAs('Chat')
  await chat.getByText(newMatch, { exact: true }).waitFor()
  check('the earlier match starts outside the drawn chat window', await chat.getByText(oldMatch, { exact: true }).count() === 0)
  await box.press(command('Control+f'))
  const finder = chat.getByRole('textbox', { name: 'Find in chat' })
  const current = chat.locator('[data-chat-find-current]')
  const found = (text) => page.waitForFunction((expected) => document.querySelector('[data-chat-find-current]')?.textContent.includes(expected), text, { timeout: 5_000 }).then(() => true, () => false)
  await finder.fill('計画 [plan]')
  check('find starts at the match on the screen', await found(newMatch) && (await chat.locator('.ts-count').innerText()) === '2 / 2')
  await finder.press('Shift+F3')
  check('find searches across the chat and opens the earlier folded match', await found(oldMatch) &&
    await current.evaluate((el) => el.closest('details')?.open === true) &&
    (await chat.locator('.ts-count').innerText()) === '1 / 2')
  check('find highlights the matched words', await page.evaluate(() =>
    Array.from(CSS.highlights.get('chat-find') ?? []).some((range) => range.toString() === '計画 [plan]')))
  await shot('codex-chat-4-find.png')
  await finder.press(command('Control+g'))
  check('the next match moves to the latest message', await found(newMatch) && (await chat.locator('.ts-count').innerText()) === '2 / 2')
  await finder.press('Shift+F3')
  check('the previous match returns to the earlier message', await found(oldMatch))
  await finder.fill('Visible bold sample')
  check('find matches and highlights text across Markdown formatting', await found('Visible bold sample') &&
    (await chat.locator('.ts-count').innerText()) === '1 / 1' && await page.evaluate(() =>
      Array.from(CSS.highlights.get('chat-find') ?? []).some((range) => range.toString() === 'Visible bold sample')))
  await finder.fill('Read docs')
  check('find includes a link’s visible label', await found('Read docs') &&
    (await chat.locator('.ts-count').innerText()) === '1 / 1')
  await finder.fill('qa-marker')
  check('find excludes a URL that occurs only in a link destination', (await chat.locator('.ts-count').innerText()) === 'No results')
  await finder.fill('no matching message')
  check('find shows when no messages match', (await chat.locator('.ts-count').innerText()) === 'No results')
  await finder.press('Escape')
  check('Escape closes find and returns focus to the composer', (await finder.count()) === 0 && await box.evaluate((el) => document.activeElement === el))

  const planEntries = [
    item({ type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ step: 'Read the docs', status: 'completed' }] }), call_id: 'call_plan' }),
    item({ type: 'function_call_output', call_id: 'call_plan', output: 'Plan updated' }),
  ]
  appendFileSync(file, planEntries.map((entry) => JSON.stringify(entry)).join('\n') + '\n')
  const latestPlan = chat.locator('.composer .task-panel')
  await latestPlan.waitFor()
  check('a completed plan remains above the prompt', (await latestPlan.locator('summary').innerText()).includes('Latest plan') &&
    !(await latestPlan.locator('.task-panel-body').isVisible()))
  await latestPlan.locator('summary').click()
  check('opening the plan shows the completed step', await latestPlan.locator('.task.completed').getByText('Read the docs', { exact: true }).isVisible())

  await box.fill('show model choices')
  await box.press('Enter')
  const picker = chat.getByRole('group', { name: 'Approaching rate limits' })
  await picker.waitFor({ timeout: 10_000 })
  const choices = picker.locator('.question-option-label')
  check('the terminal model question and all choices are visible in the chat',
    await picker.getByText('Switch to sample-mini for lower credit usage?', { exact: true }).isVisible() &&
    (await choices.allTextContents()).join('|') === 'Switch to sample-mini|Keep current model|Keep current model (never show again)')
  await shot('codex-chat-model-choice.png')
  await box.fill('This draft should wait')
  const send = chat.getByRole('button', { name: 'Send', exact: true })
  check('the open menu holds the composer draft', await send.isDisabled() && readFileSync(menuKeys, 'utf8') === '')
  await picker.getByRole('button', { name: 'Keep current model', exact: true }).click()
  await picker.waitFor({ state: 'detached', timeout: 5_000 })
  check('the selection sends just its number and leaves the draft alone',
    readFileSync(menuKeys, 'utf8') === '"2"\n' && await box.inputValue() === 'This draft should wait' && await send.isEnabled())
  await box.press('Enter')
  check('the draft can be sent normally once the picker closes',
    await chat.getByText('Codex echo: This draft should wait', { exact: true }).waitFor({ timeout: 5_000 }).then(() => true, () => false))

  await box.fill('hold this turn open')
  await box.press('Enter')
  await chat.getByRole('button', { name: 'Stop', exact: true }).waitFor({ timeout: 10_000 })
  await box.fill('release the queued draft')
  await box.press(command('Control+Enter'))
  const held = chat.locator('.chat-sent-card').filter({ hasText: 'release the queued draft' })
  await held.getByRole('button', { name: 'Steer', exact: true }).click({ timeout: 10_000 })
  check('a held draft can join the running terminal Codex turn',
    await chat.getByText('Codex echo: release the queued draft', { exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false))

  await box.fill('show another menu')
  await box.press('Enter')
  const fallback = chat.locator('.composer-note', { hasText: 'Waiting for a choice in the terminal.' })
  await fallback.waitFor({ timeout: 5_000 })
  check('an unknown terminal menu still offers Show terminal',
    await fallback.getByRole('button', { name: 'Show terminal' }).isVisible() && await chat.locator('.question-option').count() === 0)
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
