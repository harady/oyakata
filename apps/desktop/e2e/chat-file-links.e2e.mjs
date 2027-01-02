// A chat link opens the requested editor location only in the tab that received it.
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { _electron as electron } from 'playwright-core'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const cwd = join(userData, 'project')
const config = join(userData, 'claude')
const id = 'bfc7beec-c168-45c9-8ffc-135c29efffcb'
const logs = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
const file = join(cwd, 'target.md')
const contents = Array.from({ length: 90 }, (_v, i) => i === 39 ? 'Here is the target' : `Line ${i + 1}: other content`).join('\n')
mkdirSync(logs, { recursive: true })
mkdirSync(cwd, { recursive: true })
// The same folder, opened through a link.
const linked = join(userData, 'linked')
symlinkSync(cwd, linked, 'junction')
writeFileSync(file, contents)
mkdirSync(join(cwd, 'src'))
writeFileSync(join(cwd, 'src', 'long.txt'), contents)
writeFileSync(join(userData, 'plan.md'), contents)
// Four seconds of silent 8-bit PCM. The small VP8 fixture contains generated test bars.
writeFileSync(join(cwd, 'voice.wav'), Buffer.concat([
  Buffer.from('UklGRiR9AABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQB9AAA=', 'base64'),
  Buffer.alloc(32_000, 128),
]))
copyFileSync(join(appDir, 'e2e/fixtures/media-preview.webm'), join(cwd, 'clip.webm'))
const part = (name, data) => {
  const body = Buffer.concat([Buffer.from(name), data])
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}
/** A picture in greys, eight bits a dot: `at` says how light each is. */
const picture = (width, height, at) => {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  const dots = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) dots[y * (width + 1) + 1 + x] = at(x, y)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', deflateSync(dots)), part('IEND', Buffer.alloc(0))])
}
// A white picture larger than the window either way.
const size = { width: 3200, height: 2400 }
writeFileSync(join(cwd, 'white.png'), picture(size.width, size.height, () => 255))
mkdirSync(join(cwd, 'my shots'))
// A bar chart.
writeFileSync(join(cwd, 'my shots', 'bars.png'), picture(640, 360, (x, y) => x % 80 > 15 && x % 80 < 65 && y > 330 - ((x / 80) | 0) * 38 && y < 340 ? 90 : 235))
// A tall one and a small one.
writeFileSync(join(cwd, 'my shots', 'tall.png'), picture(300, 1200, (x, y) => (((x / 50) | 0) + ((y / 50) | 0)) % 2 ? 90 : 235))
writeFileSync(join(cwd, 'my shots', 'small.png'), picture(48, 24, () => 90))
copyFileSync(join(cwd, 'white.png'), join(cwd, '..', 'away.png'))
// On Windows, a path with a backslash before a sign that Markdown would take as escaped.
const dotted = join(cwd, '.notes', '_draft.md')
mkdirSync(dirname(dotted))
writeFileSync(dotted, 'A draft')
copyFileSync(join(cwd, 'clip.webm'), join(cwd, '.notes', '_clip.webm'))
const onWindows = process.platform === 'win32'
// Files that would run when opened, in the folder and out of it.
const programs = ['exe', 'bat', 'cmd', 'lnk', 'ps1'].flatMap((kind) => [join(cwd, `tool.${kind}`), join(userData, `away.${kind}`)])
for (const path of programs) writeFileSync(path, Buffer.from([77, 90, 0, 1, 2, 255]))
const messages = [
  { role: 'user', text: 'Show a section' },
  { role: 'assistant', text: '[Cursor target](target.md#L40C4) and [Listen to the clip](voice.wav) and [Large picture](white.png) and [Play the clip](clip.webm) and [Plan elsewhere](../plan.md#L40C4)' + (onWindows ? `\n\nIt is at ${dotted} or [Draft link](${dotted})\n\n${programs.map((path) => `[Run ${basename(path)}](${path})`).join(' and ')}` : '') },
  { role: 'assistant', text: `A video the agent made: ![Demo clip](clip.webm)\n\nBy its full path: ![Same clip](${join(cwd, 'clip.webm').replaceAll('\\', '/')})\n\nAs Windows writes it: ![Written clip](${join(cwd, '.notes', '_clip.webm')})\n\nAs a file address: ![Third clip](file:///${join(cwd, 'clip.webm').replaceAll('\\', '/').replace(/^\//, '')})\n\nA link, not an image: [Linked clip](file:///${join(cwd, 'clip.webm').replaceAll('\\', '/').replace(/^\//, '')})\n\nNot there: ![Gone clip](gone.webm)` },
  { role: 'assistant', text: `A picture the agent made: ![White picture](white.png)\n\nBy its full path, with a space in it: ![Spaced picture](<${join(cwd, 'my shots', 'bars.png').replaceAll('\\', '/')}>)\n\nAs a file address: ![Addressed picture](file:///${encodeURI(join(cwd, 'my shots', 'bars.png').replaceAll('\\', '/').replace(/^\//, ''))})\n\nTall: ![Tall picture](<my shots/tall.png>)\n\nSmall: ![Small picture](<my shots/small.png>)\n\nNot in the folder: ![Away picture](../away.png)\n\nNot there: ![Gone picture](gone.png)\n\nOn another computer: ![Far picture](//server/share/far.png)\n\nIn links: [![Paged picture](white.png)](https://example.com/) [![Filed picture](white.png)](target.md) [![Lost picture](lost.png)](https://example.com/)` },
  { role: 'assistant', text: 'In other apps: [The note](obsidian://open?vault=Notes&file=Plan) and [No app](check-none://open) and [Privacy page](ms-settings://privacy)' },
]
writeFileSync(join(logs, id + '.jsonl'), messages.map(({ role, text }, i) => JSON.stringify({
  type: role, uuid: 'r' + i, sessionId: id, cwd, message: { role, content: [{ type: 'text', text }] },
})).join('\n') + '\n' + JSON.stringify({
  // What a command that ran apart from the conversation printed (/code-review), recorded with no name.
  type: 'system', subtype: 'local_command', uuid: 'found', sessionId: id, cwd,
  content: '<local-command-stdout>src/long.txt:60 — important — a finding at a line</local-command-stdout>',
}) + '\n')
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(standIn, 'process.stdin.resume()\n')
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [
    { id: 's_link', vendor: 'claude', cwd, title: 'Link fixture', createdAt: 1, view: 'chat', vendorSessionId: id },
    { id: 's_shell', vendor: 'shell', cwd, title: 'Shell fixture', createdAt: 2 },
    { id: 's_linked', vendor: 'shell', cwd: linked, title: 'Linked fixture', createdAt: 3 },
  ],
  workbenches: [
    { id: 'wb_link', name: 'Link desk', layout: { kind: 'pane', id: 'p_link', sessionId: 's_link' } },
    { id: 'wb_other', name: 'Other desk', layout: { kind: 'pane', id: 'p_other', sessionId: 's_shell' } },
  ],
  activeWorkbenchId: 'wb_link',
  settings: { commands: { claude: `node '${standIn}'` } },
}))
const app = await electron.launch({
  executablePath: createRequire(join(appDir, 'package.json'))('electron'),
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', CLAUDE_CONFIG_DIR: config, OYAKATA_SAVE_COPY_TO: join(userData, 'saved-white.png') },
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane')
  // An agent there may name a file by where the folder really is.
  assert.deepEqual(await page.evaluate(async ([real, folder]) => {
    const named = await window.oyakata.chatEditorPath(real, folder)
    return [named, 'text' in await window.oyakata.readTextFile(named)]
  }, [file, linked]), [join(linked, 'target.md'), true])
  console.log('PASS a file named by where a linked folder really is opens in the editor')
  if (onWindows) for (const said of [dotted, 'Draft link']) {
    const draft = page.locator('.pane .tab.file-tab', { hasText: '_draft.md' })
    await page.locator('.md .file-link', { hasText: said }).click()
    await draft.waitFor({ timeout: 10_000 })
    await draft.locator('.tab-x').click()
    await draft.waitFor({ state: 'detached' })
    console.log(`PASS a Windows path keeps its backslashes, and opens (${said === dotted ? 'in words' : 'a link'})`)
  }
  if (onWindows) {
    for (const path of programs) {
      await app.evaluate(() => { globalThis.oyakataTestOpened = undefined })
      await page.locator('.md .file-link', { hasText: `Run ${basename(path)}` }).click()
      const program = page.locator('.pane .tab.file-tab', { hasText: basename(path) })
      let opened
      for (const end = Date.now() + 10_000; Date.now() < end && !opened && !(await program.count()); await page.waitForTimeout(100)) opened = await app.evaluate(() => globalThis.oyakataTestOpened)
      if (await program.count()) {
        await program.locator('.tab-x').click()
        await program.waitFor({ state: 'detached' })
        opened = await app.evaluate(() => globalThis.oyakataTestOpened)
        assert.equal(opened, undefined, path)
      } else assert.deepEqual(opened, { path, how: 'shown in its folder' })
    }
    console.log('PASS a link to a program never runs it: it is shown in its folder, or in a file tab')
  }
  const link = page.locator('.md .file-link', { hasText: 'Cursor target' })
  const tab = page.locator('.pane .tab.file-tab', { hasText: 'target.md' })
  const closeTab = () => tab.locator('.tab-x').click()
  const switchTo = (name) => page.locator('.workbench', { hasText: name }).click()
  const position = ({ prefix, column }) => {
    const editor = document.querySelector('.pane .file-editor .monaco-editor')
    const line = [...(editor?.querySelectorAll('.view-line') ?? [])].find((row) => row.textContent.replace(/\u00a0/g, ' ').startsWith(prefix))
    const caret = editor?.querySelector('.cursors-layer .cursor')
    if (!line || !caret) return false
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    let at = column - 1
    let text = walker.nextNode()
    while (text && at > text.length) {
      at -= text.length
      text = walker.nextNode()
    }
    if (!text) return false
    const range = document.createRange()
    range.setStart(text, at)
    range.collapse(true)
    const actual = caret.getBoundingClientRect()
    return Math.abs(line.getBoundingClientRect().top - actual.top) <= 2 &&
      Math.abs(range.getBoundingClientRect().left - actual.left) <= 2
  }
  // A video the agent made plays in its reply: its first frame and controls, never by itself.
  // Each is asked for only as it comes near the view, and the replies below may leave them out of it.
  for (let i = 0; i < 4; i++) await page.locator('.md .chat-video').nth(i).scrollIntoViewIfNeeded()
  await page.waitForFunction(() => [...document.querySelectorAll('.md .chat-video video')].filter((v) => v.videoWidth === 160).length === 4, undefined, { timeout: 20_000 })
  const clips = await page.locator('.md .chat-video video').evaluateAll((vs) => vs.map((v) => ({ paused: v.paused, autoplay: v.autoplay, controls: v.controls, height: v.getBoundingClientRect().height, src: v.src.slice(0, 20), label: v.getAttribute('aria-label') })))
  assert.deepEqual(clips.map((c) => [c.paused, c.autoplay, c.controls, c.height <= 320, c.src, c.label]), [['Demo clip', 'Same clip', 'Written clip', 'Third clip'].map((label) => [true, false, true, true, 'oyakata-media://play', label])].flat(), JSON.stringify(clips))
  // This one is below the four.
  await page.locator('.md .chat-video').last().scrollIntoViewIfNeeded()
  await page.locator('.md .chat-video-failed', { hasText: 'Gone clip' }).waitFor({ timeout: 10_000 })
  assert.equal(await page.locator('.md a[href^="file:"]').count(), 0, 'a file address in a link is dropped as before, not kept as a raw address')
  await page.locator('.md .chat-video video').first().click({ button: 'right' })
  const clipMenu = page.locator('.link-menu')
  await clipMenu.waitFor()
  assert.ok(await clipMenu.getByText('Copy path').count(), 'right-click on a video offers its path')
  await page.keyboard.press('Escape')
  await clipMenu.waitFor({ state: 'detached' })
  console.log('PASS a video in a reply plays in place: its first frame, controls, no autoplay, a missing file says so, and right-click gives its path')
  // A picture the agent made is shown where the reply writes it; one that is not shown leaves its description and its path.
  const pictures = page.locator('.md', { hasText: 'A picture the agent made' })
  for (const [i, label] of ['White picture', 'Spaced picture', 'Addressed picture', 'Tall picture', 'Small picture'].entries()) {
    const place = pictures.locator('.chat-picture').nth(i)
    await place.scrollIntoViewIfNeeded()
    const shown = pictures.getByRole('img', { name: label, exact: true })
    await page.waitForFunction((name) => [...document.querySelectorAll('.md .chat-picture img')].some((i) => i.alt === name && i.naturalWidth > 0), label, { timeout: 20_000 })
    const at = await shown.boundingBox()
    const own = await shown.evaluate((e) => ({ width: e.naturalWidth, height: e.naturalHeight }))
    const words = `${label}: ${JSON.stringify(at)} of ${JSON.stringify(own)}`
    assert.ok(at.width <= 560.5 && at.height <= 320.5, words)
    // The whole of it is shown, neither cut nor pulled out of shape, and a small one is not made larger.
    assert.ok(Math.abs(at.width / own.width - at.height / own.height) < 0.01 && at.width <= own.width + 0.5, words)
  }
  for (const [label, path] of [['Away picture', '../away.png'], ['Gone picture', 'gone.png']]) {
    await pictures.locator('p', { hasText: label }).scrollIntoViewIfNeeded()
    await pictures.locator('p', { hasText: `${label} · ${path}` }).waitFor({ timeout: 10_000 })
  }
  // An address of another computer is no file here: its description alone.
  assert.equal((await pictures.locator('p', { hasText: 'On another computer' }).innerText()).trim(), 'On another computer: Far picture')
  // In a link, a press is the link's alone: the picture has no button of its own.
  const inLinks = pictures.locator('p', { hasText: 'In links' })
  for (const [label, link] of [['Paged picture', 'a[href="https://example.com/"]'], ['Filed picture', 'button.file-link']]) {
    await inLinks.locator(link).first().scrollIntoViewIfNeeded()
    await inLinks.locator(link).getByRole('img', { name: label, exact: true }).waitFor({ timeout: 10_000 })
  }
  await inLinks.locator('a').last().scrollIntoViewIfNeeded()
  await inLinks.locator('a', { hasText: 'Lost picture · lost.png' }).waitFor({ timeout: 10_000 })
  assert.equal(await inLinks.locator('.chat-picture button, a button').count(), 0, 'no button inside a link')
  assert.equal(await pictures.locator('.chat-picture').count(), 7, 'only the pictures in the folder are shown')
  assert.deepEqual(await page.evaluate(async ([cwd, away]) => [
    await window.oyakata.replyImage('../away.png', cwd), await window.oyakata.replyImage(away, cwd), await window.oyakata.replyImage('target.md', cwd),
  ], [cwd, join(cwd, '..', 'away.png')]), [null, null, null], 'nothing outside the folder is read, nor what is no picture')
  mkdirSync(join(appDir, '../../.scratch/e2e'), { recursive: true })
  await pictures.locator('p', { hasText: 'Far picture' }).scrollIntoViewIfNeeded()
  await pictures.locator('.chat-picture').nth(1).scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  await captureWindow(app, join(appDir, '../../.scratch/e2e/chat-reply-pictures.png'))
  await pictures.getByRole('img', { name: 'White picture', exact: true }).click()
  const enlarged = page.getByRole('dialog', { name: 'white.png' })
  await enlarged.waitFor({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  await enlarged.waitFor({ state: 'detached' })
  console.log('PASS a picture in a reply is shown in place and opens larger; one outside the folder, or missing leaves its description and path, and one on another computer its description')
  // A paused frame can be marked and sent: the picture opens to be marked, and the message names the video and the time.
  const markFrame = page.locator('.md .chat-video-mark').first()
  assert.ok(await markFrame.isEnabled(), 'a paused video offers Annotate')
  // Seeking to a later time: Annotate waits for the frame there, and the note names that time.
  await page.locator('.md .chat-video video').first().evaluate((v) => { v.currentTime = 0.5 })
  await page.waitForFunction(() => { const v = document.querySelector('.md .chat-video video'); return v && !v.seeking && Math.abs(v.currentTime - 0.5) < 0.01 && !document.querySelector('.md .chat-video-mark').disabled })
  await markFrame.click()
  const frameViewer = page.getByRole('dialog', { name: 'clip.webm' })
  await frameViewer.waitFor({ timeout: 10_000 })
  await frameViewer.getByRole('button', { name: 'Annotate', exact: true }).click()
  const frameImage = await frameViewer.locator('.image-viewer-canvas img').boundingBox()
  await page.mouse.click(frameImage.x + frameImage.width * 0.4, frameImage.y + frameImage.height * 0.4)
  await page.keyboard.type('this bar is the wrong colour')
  await frameViewer.getByRole('button', { name: 'Add to message' }).click()
  await frameViewer.waitFor({ state: 'detached', timeout: 5_000 })
  const frameDraft = await page.locator('.composer-box textarea').inputValue()
  assert.match(frameDraft, /the frame of .*clip\.webm at 0:00\.5 /, frameDraft)
  assert.ok(frameDraft.includes('1. this bar is the wrong colour'), frameDraft)
  await page.locator('.composer-attachments img').first().waitFor({ timeout: 5_000 })
  console.log('PASS a paused frame of a video is marked and goes to the message box with the video and the time')
  // The player over the app, opened from the chat's link, sends its frame to that chat.
  await page.locator('.md .file-link', { hasText: 'Play the clip' }).click()
  const overlay = page.getByRole('dialog', { name: 'clip.webm' })
  await overlay.waitFor()
  const overlayMark = overlay.getByRole('button', { name: 'Annotate', exact: true })
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('.media-viewer button')].find((x) => x.textContent === 'Annotate'); return b && !b.disabled }, undefined, { timeout: 10_000 })
  await overlayMark.click()
  await page.getByRole('dialog', { name: 'clip.webm' }).locator('.image-viewer-canvas img').waitFor({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  console.log('PASS the player over the app offers Annotate for a chat file link, and the frame opens to be marked')
  const openNormally = async () => {
    await page.keyboard.press(command('Control+p'))
    const palette = page.locator('.quick-open')
    await palette.locator('input').fill('target.md')
    await palette.getByRole('option', { name: /target\.md/ }).first().click()
    await tab.waitFor()
    await page.locator('.file-editor .view-line').first().waitFor()
    await page.waitForFunction(position, { prefix: 'Line 1:', column: 1 }, { timeout: 5_000 }).catch(async (error) => {
      console.log(await page.evaluate(() => ({
        lines: [...document.querySelectorAll('.file-editor .view-line')].slice(0, 4).map((el) => el.textContent),
        active: document.activeElement?.className,
        caret: document.querySelector('.file-editor .cursor')?.getBoundingClientRect(),
      })))
      throw error
    })
  }

  // In the title bar the window's own buttons, and the part that moves the window, take every press,
  // whatever the page draws there. Those buttons keep their size when the page is made smaller.
  const closeStandsClear = async (name) => {
    const button = page.getByRole('dialog', { name }).getByRole('button', { name: 'Close' })
    for (const zoom of [0, -3]) {
      await app.evaluate(({ BrowserWindow }, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(zoom), zoom)
      await page.waitForFunction((zoom) => Math.abs(outerWidth / innerWidth - 1.2 ** zoom) < 0.05, zoom)
      const seen = await button.evaluate((el) => {
        const overlay = navigator.windowControlsOverlay
        return {
          top: el.getBoundingClientRect().top,
          bar: document.querySelector('.topbar').getBoundingClientRect().bottom,
          buttons: overlay?.visible ? overlay.getTitlebarAreaRect().bottom : 0,
          background: getComputedStyle(el).backgroundColor,
        }
      })
      assert.ok(seen.top >= Math.max(seen.bar, seen.buttons), `the close button of ${name} is in the title bar at zoom ${zoom}: ${JSON.stringify(seen)}`)
      assert.match(seen.background, /^rgb\(/, `the close button of ${name} lets what is under it through`)
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(0))
    await page.waitForFunction(() => Math.abs(outerWidth / innerWidth - 1) < 0.05)
  }

  // Resting the mouse on a picture's path shows it small, with its size, and nothing stays when the mouse leaves.
  const pictureLink = page.locator('.md .file-link', { hasText: 'Large picture' })
  await pictureLink.hover()
  const peek = page.locator('.image-peek')
  await peek.waitFor({ timeout: 10_000 })
  await peek.getByText(/^3200 × 2400 · /).waitFor()
  const peeked = await peek.locator('img').evaluate((el) => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height, natural: el.naturalWidth, src: el.src.slice(0, 22) }))
  assert.ok(peeked.width <= 192 && peeked.height <= 192 && peeked.natural <= 192 && peeked.src.startsWith('data:image/png'), `the hover picture is small: ${JSON.stringify(peeked)}`)
  await page.mouse.move(2, 2)
  await peek.waitFor({ state: 'detached' })
  // A picture outside the session's folder is not shown, even by its full path.
  const outside = join(userData, 'outside.png')
  copyFileSync(join(cwd, 'white.png'), outside)
  assert.equal(await page.evaluate(([path, folder]) => window.oyakata.imagePeek(path, folder), [outside, cwd]), null, 'a picture outside the folder gives nothing')
  // A tiny file that declares a huge picture is not decoded; asking again for one that is shown reads nothing new.
  const huge = Buffer.from(readFileSync(join(cwd, 'white.png')))
  huge.writeUInt32BE(60_000, 16)
  huge.writeUInt32BE(50_000, 20)
  writeFileSync(join(cwd, 'huge.png'), huge)
  assert.equal(await page.evaluate(([path, folder]) => window.oyakata.imagePeek(path, folder), ['huge.png', cwd]), null, 'a picture declaring billions of pixels gives nothing')
  const first = await page.evaluate(([path, folder]) => window.oyakata.imagePeek(path, folder), ['white.png', cwd])
  const again = await page.evaluate(([path, folder]) => window.oyakata.imagePeek(path, folder), ['white.png', cwd])
  assert.deepEqual(again, first, 'asking again gives the same picture')
  console.log('PASS the path of a picture shows it small with its size while the mouse rests on it, and nothing outside the folder')

  const picture = page.getByRole('dialog', { name: 'white.png' })
  const openPicture = async () => {
    await page.locator('.md .file-link', { hasText: 'Large picture' }).click()
    await picture.getByText('3200 × 2400').waitFor()
  }
  await openPicture()
  const shots = resolve(appDir, '../../.scratch/e2e')
  mkdirSync(shots, { recursive: true })
  await captureWindow(app, join(shots, 'large-picture.png'))
  await closeStandsClear('white.png')
  await picture.getByRole('button', { name: 'Close' }).click()
  await picture.waitFor({ state: 'detached' })
  await openPicture()
  const around = await picture.locator('.image-viewer-canvas img').evaluate((el) => {
    const [image, body] = [el.getBoundingClientRect(), el.closest('.image-viewer-body').getBoundingClientRect()]
    return { left: image.left - body.left, right: body.right - image.right, top: image.top - body.top, bottom: body.bottom - image.bottom, x: body.left, y: body.top }
  })
  assert.ok(Math.min(around.left, around.right, around.top, around.bottom) >= 16, `dark to press is left all around the picture: ${JSON.stringify(around)}`)
  // Right-clicking the picture offers its file's menu, with saving a copy of it.
  await picture.locator('.image-viewer-canvas img').click({ button: 'right' })
  const pictureMenu = page.locator('.link-menu')
  await pictureMenu.getByRole('menuitemradio', { name: 'Copy path' }).waitFor()
  await pictureMenu.getByRole('menuitemradio', { name: 'Save as…' }).click()
  const savedCopy = join(userData, 'saved-white.png')
  for (let i = 0; i < 100 && !existsSync(savedCopy); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(readFileSync(savedCopy).equals(readFileSync(join(cwd, 'white.png'))), 'the saved copy is the picture’s file')
  await pictureMenu.waitFor({ state: 'detached' })
  await picture.waitFor({ state: 'visible' })
  // Esc closes the menu and leaves the picture open.
  await picture.locator('.image-viewer-canvas img').click({ button: 'right' })
  await pictureMenu.waitFor()
  await page.keyboard.press('Escape')
  await pictureMenu.waitFor({ state: 'detached' })
  assert.ok(await picture.isVisible(), 'Esc on the picture’s menu leaves the picture open')
  console.log('PASS a right-click on the picture offers its file’s menu with Save as…, and the copy saved is the file')
  await page.mouse.click(around.x + around.left / 2, around.y + around.top / 2)
  await picture.waitFor({ state: 'detached' })
  console.log('PASS a picture larger than the window opens clear of the title bar, and its close button and the dark around it close it')

  await page.getByRole('button', { name: 'Listen to the clip' }).click()
  const audio = page.locator('.media-viewer audio')
  await page.waitForFunction(() => document.querySelector('.media-viewer audio')?.duration === 4)
  const address = await audio.evaluate(async (player) => {
    player.muted = true
    await player.play()
    player.currentTime = 2
    return player.src
  })
  await page.waitForFunction(() => document.querySelector('.media-viewer audio')?.currentTime > 2)
  const readRange = (url) => app.evaluate(async ({ net }, url) => {
    const res = await net.fetch(url, { headers: { Range: 'bytes=44-51' } })
    return [res.status, res.headers.get('content-range'), (await res.arrayBuffer()).byteLength]
  }, url)
  assert.deepEqual(await readRange(address), [206, 'bytes 44-51/32044', 8])
  await page.keyboard.press('Escape')
  await audio.waitFor({ state: 'detached' })
  assert.equal((await readRange(address))[0], 404)
  console.log('PASS a chat audio link plays and seeks, serves only the requested bytes, and closes')
  await page.locator('.topbar .side-toggle').click()
  await page.locator('.file-tree .file-row[data-path="clip.webm"]').click()
  await page.waitForFunction(() => document.querySelector('.media-viewer video')?.videoWidth === 160)
  const video = page.locator('.media-viewer video')
  assert.equal(await page.locator('.media-viewer button', { hasText: 'Annotate' }).count(), 0, 'a file opened outside a chat has no chat to send marks to')
  await video.evaluate(async (player) => { player.muted = true; await player.play() })
  await page.waitForFunction(() => document.querySelector('.media-viewer video')?.currentTime > 0)
  await captureWindow(app, join(shots, 'media-player.png'))
  await closeStandsClear('clip.webm')
  await page.getByRole('dialog', { name: 'clip.webm' }).getByRole('button', { name: 'Close' }).click()
  await video.waitFor({ state: 'detached' })
  await page.locator('.topbar .side-toggle').click()
  console.log('PASS Files opens a video with playback controls in the app')

  // Files are opened with a double press out of habit: its second half lands on the dark around the player.
  await page.locator('.topbar .side-toggle').click()
  for (const name of ['voice.wav', 'white.png']) {
    const box = await page.locator(`.file-tree .file-row[data-path="${name}"]`).boundingBox()
    // The right end of the row: a wide picture reaches under the rest of it.
    const at = [box.x + box.width - 12, box.y + box.height / 2]
    await page.mouse.click(...at)
    const shown = page.getByRole('dialog', { name })
    await shown.waitFor()
    await page.mouse.down({ clickCount: 2 })
    await page.mouse.up({ clickCount: 2 })
    await page.waitForTimeout(700)
    assert.ok(await shown.isVisible(), `${name} stays open after a double press`)
    await page.mouse.click(...at)
    await shown.waitFor({ state: 'detached' })
  }
  await page.locator('.topbar .side-toggle').click()
  console.log('PASS a sound and a picture opened with a double press stay open, and a press beside them later closes them')

  await page.locator('.md .file-link', { hasText: 'Plan elsewhere' }).click({ timeout: 15_000 })
  await page.waitForFunction(position, { prefix: 'Here', column: 4 }, { timeout: 10_000 })
  await page.locator('.pane-head').getByText('Read-only', { exact: true }).waitFor({ timeout: 5_000 })
  await page.keyboard.type('typed')
  assert.equal(readFileSync(join(userData, 'plan.md'), 'utf8'), contents)
  await captureWindow(app, join(shots, 'outside-text.png'))
  console.log('PASS a link to a text file outside the folder opens it at its line, to read only')
  // Written to by an agent while it shows, it follows, and stays where it was being read.
  const shows = (words) => page.waitForFunction((w) => [...document.querySelectorAll('.pane .file-editor .view-line')].some((row) => row.textContent.replace(/\u00a0/g, ' ').includes(w)), words, { timeout: 15_000 })
  const written = contents.replace('Line 41: other content', 'Line 41: written since')
  writeFileSync(join(userData, 'plan.md'), written)
  await shows('Line 41: written since')
  assert.ok(await page.evaluate(position, { prefix: 'Here', column: 4 }), 'the caret stays where it was')
  // Saved by putting another file in its place, as many programs do.
  writeFileSync(join(userData, 'plan.new'), written.replace('Line 39: other content', 'Line 39: put in its place'))
  renameSync(join(userData, 'plan.new'), join(userData, 'plan.md'))
  await shows('Line 39: put in its place')
  console.log('PASS a text file outside the folder follows what is written to it, at the place it is read')
  await page.locator('.pane .tab.file-tab', { hasText: 'plan.md' }).locator('.tab-x').click()

  // A link of another app opens nothing by itself: the question names the app and the address first.
  const note = 'obsidian://open?vault=Notes&file=Plan'
  const opened = () => app.evaluate(() => globalThis.oyakataTestOpened)
  await app.evaluate(() => { globalThis.oyakataTestOpened = undefined; globalThis.oyakataTestLinkApps = { obsidian: 'Obsidian' } })
  const noteLink = page.locator('.md a', { hasText: 'The note' })
  const question = page.locator('dialog', { hasText: 'Open this link in Obsidian?' })
  await noteLink.click({ timeout: 15_000 })
  await question.getByText(note, { exact: true }).waitFor({ timeout: 5_000 })
  await captureWindow(app, join(shots, 'app-link.png'))
  assert.equal(await question.getByRole('button', { name: 'Cancel' }).evaluate((el) => el === document.activeElement), true, 'Enter alone opens nothing')
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'detached', timeout: 5_000 })
  assert.equal(await opened(), undefined, 'nothing opens before the answer')
  await noteLink.click()
  await question.getByRole('button', { name: 'Copy link' }).click()
  await question.waitFor({ state: 'detached', timeout: 5_000 })
  assert.deepEqual([await app.evaluate(() => globalThis.oyakataTestClipboard), await opened()], [note, undefined])
  await noteLink.click()
  await question.getByRole('button', { name: 'Open', exact: true }).click()
  await question.waitFor({ state: 'detached', timeout: 5_000 })
  assert.equal(await opened(), note)
  await page.locator('.md a', { hasText: 'No app' }).click()
  const none = page.locator('dialog', { hasText: /No app on this (?:computer|Mac) opens this link/ })
  await none.getByText('check-none://open', { exact: true }).waitFor({ timeout: 5_000 })
  assert.equal(await none.getByRole('button', { name: 'Open', exact: true }).count(), 0)
  await captureWindow(app, join(shots, 'app-link-none.png'))
  await none.getByRole('button', { name: 'Close' }).click()
  assert.equal(await page.locator('.md a', { hasText: 'Privacy page' }).count(), 0, 'an address the app never opens is not drawn as a link')
  assert.equal(await page.evaluate(() => window.oyakata.openAppLink('ms-settings://privacy')), false)
  assert.equal(await opened(), note)
  console.log('PASS a link of another app names the app and the address first, and opens only once agreed to')

  await link.click({ timeout: 15_000 })
  await page.waitForFunction(position, { prefix: 'Here', column: 4 }, { timeout: 10_000 })
  console.log('PASS the chat link shows the requested line and column, scrolling it into view')
  // A file opened again is where it was last read. Left at its first line, so that the link's own line,
  // were it applied below when it should not be, is told apart from that.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await page.waitForFunction(position, { prefix: 'Line 1:', column: 1 }, { timeout: 5_000 })
  await closeTab()

  await page.locator('.chat-command-output .file-link', { hasText: 'src/long.txt:60' }).click({ timeout: 15_000 })
  await page.waitForFunction(position, { prefix: 'Line 60:', column: 1 }, { timeout: 10_000 })
  console.log('PASS what a review command printed shows in the chat, and its file and line open there')
  await page.locator('.pane .tab.file-tab', { hasText: 'long.txt' }).locator('.tab-x').click()

  await app.evaluate(({ ipcMain }, text) => {
    ipcMain.removeHandler('files:read')
    ipcMain.handle('files:read', async () => {
      if (globalThis.oyakataTestDelayNextLinkFile) {
        globalThis.oyakataTestDelayNextLinkFile = false
        await new Promise((resolve) => { globalThis.oyakataTestReleaseLinkFile = resolve })
        globalThis.oyakataTestReleaseLinkFile = null
      }
      return { text, mtimeMs: 1 }
    })
  }, contents)
  const hold = async () => {
    await app.evaluate(() => { globalThis.oyakataTestDelayNextLinkFile = true })
    await link.click()
    await tab.waitFor()
    for (let i = 0; i < 40; i++) {
      if (await app.evaluate(() => !!globalThis.oyakataTestReleaseLinkFile)) return
      await page.waitForTimeout(100)
    }
    assert.fail('the linked editor read did not start')
  }
  const release = () => app.evaluate(() => globalThis.oyakataTestReleaseLinkFile?.())
  await hold()
  await switchTo('Other desk')
  await openNormally()
  await release()
  await switchTo('Link desk')
  await page.waitForFunction(position, { prefix: 'Line 1:', column: 1 }, { timeout: 5_000 })
  console.log('PASS a pending location is discarded when switching workbenches')
  await closeTab()

  await hold()
  await closeTab()
  await release()
  await openNormally()
  console.log('PASS reopening a closed file tab does not apply its old link location')
} finally {
  await app.close()
}

