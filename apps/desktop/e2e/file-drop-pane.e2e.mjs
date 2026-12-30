// End-to-end check of a file of the file list dropped on a pane. Near an edge it splits the pane and
// opens there; in the middle, a terminal has its path written (Enter is not pressed), and an empty pane
// or a file's opens it as a tab. The pane says which before it is let go. Over a terminal the edges
// are narrower than for tabs. A picture, shown apart when pressed, is not opened in a pane. The chat's
// side (attached, and always over its message box) is in chat-only.e2e.mjs.
//
//   pnpm build && node e2e/file-drop-pane.e2e.mjs
//
// Runs hidden like the other checks. The session is a plain shell, so no agent is started.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'
import { command } from './commandKey.mjs'
import { captureWindow } from './captureWindow.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = join(appDir, '../../.scratch/e2e')
mkdirSync(shots, { recursive: true })

const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
writeFileSync(join(work, 'notes.txt'), 'notes\n')
writeFileSync(join(work, 'other.txt'), 'other\n')
writeFileSync(join(work, 'picture.png'), 'x')
writeFileSync(join(work, 'gone.txt'), 'gone\n')
writeFileSync(join(userData, 'from outside.txt'), 'outside\n')

writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [{ id: 's_work', vendor: 'shell', cwd: work, title: 'Work', createdAt: 1 }],
    workbenches: [{
      id: 'wb',
      name: 'Main',
      layout: { kind: 'split', id: 'root', direction: 'row', sizes: [1, 1], children: [
        { kind: 'pane', id: 'p', sessionId: 's_work' },
        { kind: 'pane', id: 'p_blank', sessionId: null },
      ] },
    }],
    activeWorkbenchId: 'wb',
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (page, fn, timeout = 10000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(150)) if (await fn().catch(() => false)) return true
  return false
}

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const page = await app.firstWindow()
try {
  await page.waitForSelector('.pane .xterm')
  await page.locator('.pane[data-pane-id="p"]').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(command('Control+Shift+L'))
  const side = page.locator('.right-side')
  await side.waitFor()
  await side.locator('.file-row[data-path="notes.txt"]').waitFor()
  const compact = (text) => text.replace(/\s+/g, '')
  const screen = async () => compact(await page.locator('.pane[data-pane-id="p"] .xterm-rows').innerText())
  await until(page, async () => (await screen()).endsWith(compact(`${work}>`)) || (await screen()).endsWith('$'), 30_000)
  await page.waitForTimeout(1500)

  // The row's own dragstart starts it, as the mouse does; from then on the page is told of the file
  // itself, as the system hands it over (a test run hands nothing over: see dragOut.ts in main).
  const start = async (name) => {
    await page.evaluate((fileName) => {
      const row = document.querySelector(`.right-side .file-row[data-path="${fileName}"]`)
      row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))
      row.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }))
    }, name)
    await page.locator('.file-drop-target').first().waitFor({ timeout: 5000 })
  }
  /** Over a pane at a share of its width and height; with `drop`, let go there. What it says, and whether it took it. */
  const at = (paneId, fx, fy, kind = 'dragover') =>
    page.evaluate(async ([id, x, y, type]) => {
      const target = document.querySelector(`.pane[data-pane-id="${id}"] .file-drop-target`)
      if (!target) return { says: null, taken: false, none: true }
      const r = target.getBoundingClientRect()
      const data = new DataTransfer()
      data.items.add(new File(['x'], 'dragged'))
      const event = (kind) => new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.left + r.width * x, clientY: r.top + r.height * y })
      const taken = !target.dispatchEvent(event('dragover'))
      // What it says is drawn after the event.
      await new Promise((drawn) => setTimeout(drawn, 60))
      const zone = target.querySelector('.drop-zone, .chat-drop')
      const said = { says: zone?.textContent ?? null, zone: zone?.className ?? null, taken }
      if (type === 'drop') target.dispatchEvent(event('drop'))
      return said
    }, [paneId, fx, fy, kind])
  const end = () => page.evaluate(() => document.querySelector('.layout-root').dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null })))
  const panes = () => page.locator('.pane').count()
  const tabIn = (paneId, name) => page.locator(`.pane[data-pane-id="${paneId}"] .tab`, { hasText: name }).count()
  const tabsNamed = (name) => page.locator('.pane .tab', { hasText: name }).count()

  // A file gone from the folder as it starts to be dragged is not handed to the system: nothing of it is left
  // behind, and a file dragged in from another program afterwards is that one, not the one gone.
  await side.locator('.file-row[data-path="gone.txt"]').waitFor()
  rmSync(join(work, 'gone.txt'))
  const goneStarted = await page.evaluate(() => {
    const row = document.querySelector('.right-side .file-row[data-path="gone.txt"]')
    return !!row && row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })) === false
  })
  await page.waitForTimeout(1000)
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.id = 'outside-file'
    input.type = 'file'
    input.hidden = true
    document.body.append(input)
  })
  await page.locator('#outside-file').setInputFiles(join(userData, 'from outside.txt'))
  const outsideDrop = (kind, selector) => page.evaluate(([type, at]) => {
    const data = new DataTransfer()
    data.items.add(document.querySelector('#outside-file').files[0])
    document.querySelector(at).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
  }, [kind, selector])
  await outsideDrop('dragover', '.pane[data-pane-id="p"] .xterm-screen')
  await page.waitForTimeout(500)
  check('a file the system was not handed leaves nothing over the panes for a file from another program', goneStarted && (await page.locator('.file-drop-target').count()) === 0, String(goneStarted))
  await outsideDrop('drop', '.pane[data-pane-id="p"] .xterm-screen')
  check('and dropped on a terminal, the file from the other program has its path written, not the one gone', await until(page, async () => (await screen()).includes(compact('from outside.txt'))) && !(await screen()).includes('gone.txt'), (await screen()).slice(-200))
  await page.locator('#outside-file').evaluate((el) => el.remove())
  // The line is cleared again, as the shell does it, so the checks below see only what they write.
  await page.locator('.pane[data-pane-id="p"]').click({ position: { x: 40, y: 80 } })
  await page.keyboard.press(process.platform === 'win32' ? 'Escape' : 'Control+U')
  check('the line is cleared before going on', await until(page, async () => !(await screen()).includes('fromoutside')), (await screen()).slice(-200))

  // A picture is shown apart when pressed: no pane offers to open it, and the terminal still takes its path.
  await start('picture.png')
  check('a picture is not offered to an empty pane: it has nothing over it to take it', (await page.locator('.pane[data-pane-id="p_blank"] .file-drop-target').count()) === 0)
  check('and a terminal still offers to write its path', (await at('p', 0.5, 0.5)).says === 'Write the path')
  await end()
  check('once the drag leaves the window, the panes take nothing more', await until(page, async () => (await page.locator('.file-drop-target').count()) === 0))
  // Taken out to another program and let go there, it leaves nothing over the panes: the next press reaches them.
  await page.locator('.pane[data-pane-id="p_blank"] .pane-empty').click({ position: { x: 10, y: 10 } })
  check('a pane is pressed as usual afterwards', await until(page, async () => (await page.locator('.pane[data-pane-id="p_blank"]').getAttribute('class')).includes('focused')))

  await start('notes.txt')
  const middle = await at('p', 0.5, 0.5)
  check('over a terminal’s middle it says the path is written', middle.taken && middle.says === 'Write the path', JSON.stringify(middle))
  const edge = await at('p', 0.92, 0.5)
  check('near its edge it says it opens there, on that half', edge.taken && edge.says === 'Open here' && /zone-right/.test(edge.zone), JSON.stringify(edge))
  const inner = await at('p', 0.8, 0.5)
  check('a little further in, the terminal still takes it: its edge is narrower than a tab’s', inner.says === 'Write the path', JSON.stringify(inner))
  await captureWindow(app, join(shots, 'file-drop-1-terminal-edge.png'))
  await at('p', 0.5, 0.5, 'drop')
  const written = compact(join(work, 'notes.txt'))
  check('dropped in its middle, the path is written in', await until(page, async () => (await screen()).includes(written)), (await screen()).slice(-200))
  check('and no pane was split for it', (await panes()) === 2)
  check('the drag is over once dropped', await until(page, async () => (await page.locator('.file-drop-target').count()) === 0))

  await start('notes.txt')
  // Moved from one pane to the next, as the system tells it: into the second, then out of the first.
  await at('p', 0.5, 0.5)
  await page.evaluate(() => {
    const [from, to] = ['p', 'p_blank'].map((id) => document.querySelector(`.pane[data-pane-id="${id}"] .file-drop-target`))
    from.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: to, dataTransfer: new DataTransfer() }))
  })
  const empty = await at('p_blank', 0.1, 0.5)
  await captureWindow(app, join(shots, 'file-drop-2-empty-pane.png'))
  check('only the pane it is over says what it would do', (await page.locator('.file-drop-target .drop-zone, .file-drop-target .chat-drop').count()) === 1)
  check('an empty pane says it opens it there, edge or not', empty.taken && empty.says === 'Open in this pane', JSON.stringify(empty))
  await at('p_blank', 0.5, 0.5, 'drop')
  check('dropped there, it opens in that pane as a tab', await until(page, async () => (await tabIn('p_blank', 'notes.txt')) === 1 && (await panes()) === 2))
  await page.locator('.pane[data-pane-id="p_blank"] .file-editor, .pane[data-pane-id="p_blank"] .cm-editor, .pane[data-pane-id="p_blank"] .monaco-editor').first().waitFor({ timeout: 10_000 }).catch(() => {})

  // Over a file's pane, a picture is left to the editor, which puts it in as one from another program.
  await start('picture.png')
  check('a picture is left to the file shown: nothing is put over it', (await page.locator('.pane[data-pane-id="p_blank"] .file-drop-target').count()) === 0 && (await page.locator('.pane[data-pane-id="p"] .file-drop-target').count()) === 1)
  await end()
  await until(page, async () => (await page.locator('.file-drop-target').count()) === 0)

  await start('other.txt')
  const fileMiddle = await at('p_blank', 0.5, 0.5)
  check('a file’s pane says the middle opens it in that pane', fileMiddle.says === 'Open in this pane', JSON.stringify(fileMiddle))
  const fileEdge = await at('p_blank', 0.5, 0.8)
  check('and a quarter from its edge, as for tabs, that it opens on that side', fileEdge.says === 'Open here' && /zone-bottom/.test(fileEdge.zone), JSON.stringify(fileEdge))
  await at('p_blank', 0.5, 0.8, 'drop')
  check('dropped at the edge, the pane is split and the file opens in the new one', await until(page, async () => (await panes()) === 3 && (await tabIn('p_blank', 'other.txt')) === 0 && (await tabsNamed('other.txt')) === 1))

  // One open already goes, as its tab would be dragged: it is not open twice.
  await start('notes.txt')
  await at('p', 0.97, 0.5, 'drop')
  check('a file open already moves to the side it is dropped on, and is not open twice', await until(page, async () => (await tabsNamed('notes.txt')) === 1 && (await tabIn('p_blank', 'notes.txt')) === 0), String(await tabsNamed('notes.txt')))
  check('the terminal stays where it was, and nothing was typed into it then', await until(page, async () => (await page.locator('.pane[data-pane-id="p"] .xterm').count()) === 1 && (await screen()).split(written).length === 2), `${await page.locator('.pane[data-pane-id="p"] .xterm').count()} ${(await screen()).slice(-300)}`)
  check('nothing was run: the line is still being typed', !(await screen()).includes('is not recognized') && !(await screen()).includes('command not found'))
} finally {
  await app.close().catch(() => {})
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
