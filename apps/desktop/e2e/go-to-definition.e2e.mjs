// End-to-end check of Go to Definition (F12) and Find All References (Shift+F12) in the file editor,
// in a repository of many TypeScript files (and Python, Go, Rust and C# ones): F12 on a name opens the file that defines it, at its line,
// a file not yet committed included, and Alt+Left goes back; Shift+F12 shows its uses in the editor's peek; a name
// defined nowhere says so, and more uses than are shown say they are cut; lines added and not saved yet, and
// letters of more than one byte before the name, still lead to the name; and the window goes on being drawn
// while the folder is searched. F12 elsewhere goes on opening the developer tools. It says how long each took, and how much memory the app's processes held
// before and after, whether it comes back once the peek and the tabs are closed (and does not grow with use),
// and, launched again, how much opening the same tabs by hand takes.
//
//   pnpm build && node e2e/go-to-definition.e2e.mjs        (OYAKATA_DEFINITION_FILES: how many files, 12000)
//
// Runs hidden like the other checks, with one shell and the files made here.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const work = join(userData, 'work')
const count = Number(process.env.OYAKATA_DEFINITION_FILES ?? 12000)

// Many files that use one function, kept in lib/files.ts, and each defines one of its own.
const made = performance.now()
for (let i = 0; i < count; i++) {
  const dir = join(work, 'src', `area${i % 100}`, `part${Math.floor(i / 100) % 20}`)
  mkdirSync(dir, { recursive: true })
  const lines = ["import { openFile } from '../../../lib/files'", `export function handler${i}(path: string) {`, `  return openFile(path) + ${i}`, '}']
  for (let j = 0; j < 40; j++) lines.push(`export const value${i}_${j} = handler${i}('x${j}')`)
  if (i === 0) lines.push('export const fresh = newThing()', 'export const missing = notDefinedAnywhere()', 'export const lots = many()', 'export const jp = nameAfterJapanese()')
  writeFileSync(join(dir, `file${i}.ts`), `${lines.join('\n')}\n`)
}
mkdirSync(join(work, 'lib'))
writeFileSync(join(work, 'lib', 'files.ts'), '// Opens a file.\nexport function openFile(path: string): string {\n  return path\n}\n')
// A definition after Japanese letters (git counts bytes, the editor letters).
writeFileSync(join(work, 'lib', 'jp.ts'), 'export const 日本語 = 1; export function nameAfterJapanese() {\n  return 日本語\n}\n')
// Python: a function in one module, used in another.
writeFileSync(join(work, 'lib', 'tool.py'), '# Helps.\ndef helper(x):\n    return x\n')
writeFileSync(join(work, 'src', 'use.py'), 'from lib.tool import helper\n\nprint(helper(1))\n')
// A stub file, which the editor does not know as Python by itself; and a class whose attribute is used in it.
writeFileSync(join(work, 'src', 'stub.pyi'), 'from lib.tool import helper\n\ndef wrap(x: int) -> int: ...\nvalue = helper\n')
writeFileSync(join(work, 'src', 'box.py'), 'class Box:\n    def __init__(self, name):\n        self.name = name\n\n    def show(self):\n        return self.name\n')
// Go: a method of a type in one package, called in another.
writeFileSync(join(work, 'lib', 'store.go'), 'package lib\n\ntype Store struct {\n\tName string\n}\n\nfunc (s *Store) Open(path string) error {\n\treturn nil\n}\n')
writeFileSync(join(work, 'src', 'use.go'), 'package main\n\nfunc run(s *lib.Store) {\n\ts.Open("x")\n}\n')
// Rust: a method in an impl block, called from another file.
writeFileSync(join(work, 'lib', 'store.rs'), 'pub struct Store {\n    pub name: String,\n}\n\nimpl Store {\n    pub fn open(&self, path: &str) -> bool {\n        true\n    }\n}\n')
writeFileSync(join(work, 'src', 'use.rs'), 'fn run(s: &Store) {\n    s.open("x");\n}\n')
// C#: a method of a class, called from another file.
writeFileSync(join(work, 'lib', 'Store.cs'), 'namespace App;\n\npublic class Store\n{\n    public bool Open(string path)\n    {\n        return true;\n    }\n}\n')
writeFileSync(join(work, 'src', 'Use.cs'), 'namespace App;\n\nclass Use\n{\n    bool Run(Store s) => s.Open("x");\n}\n')
writeFileSync(join(work, 'lib', 'Store.java'), 'public class Store {\n    public boolean open(String path) {\n        return true;\n    }\n}\n')
writeFileSync(join(work, 'src', 'Use.java'), 'class Use {\n    boolean run(Store s) { return s.open("x"); }\n}\n')
// A function's own names: a parameter with the name of an import, written over lines; the import used
// out of that function; and a member of the same name as a variable of the file's.
writeFileSync(join(work, 'src', 'own.ts'), "import { openFile } from '../lib/files'\nexport function run(\n  openFile: Opener,\n) {\n  return openFile('a')\n}\nexport const later = openFile('b')\nexport function use(store: Store) {\n  const open = 2\n  return store.open() + open\n}\n")
writeFileSync(join(work, 'lib', 'store.ts'), 'export class Store {\n  open() {\n    return 1\n  }\n}\n')
// More uses of one name in a file than are read from one.
writeFileSync(join(work, 'lib', 'many.ts'), Array.from({ length: 250 }, (_, k) => `export const m${k} = many()`).join('\n') + '\n')
const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { cwd: work, windowsHide: true, stdio: 'ignore' })
git('init', '-q')
git('add', '.')
// Written by an agent and not added yet.
writeFileSync(join(work, 'src', 'new.ts'), 'export function newThing() {\n  return 1\n}\n')
console.log(`made ${count + 2} files in ${Math.round((performance.now() - made) / 1000)} s`)

const start = join(work, 'src', 'area0', 'part0', 'file0.ts')
const tab = `file:${start}`
/** The app's state with these tabs, the first file's shown. */
const state = (tabs) => writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_shell', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: tab, tabs: ['s_shell', ...tabs] } }],
  activeWorkbenchId: 'wb',
}))
const python = `file:${join(work, 'src', 'use.py')}`
const stub = `file:${join(work, 'src', 'stub.pyi')}`
const box = `file:${join(work, 'src', 'box.py')}`
const goFile = `file:${join(work, 'src', 'use.go')}`
const rustFile = `file:${join(work, 'src', 'use.rs')}`
const csFile = `file:${join(work, 'src', 'Use.cs')}`
const javaFile = `file:${join(work, 'src', 'Use.java')}`
const ownFile = `file:${join(work, 'src', 'own.ts')}`
state([tab, python, stub, box, goFile, rustFile, csFile, javaFile, ownFile])

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
let app = await electron.launch({ executablePath: electronPath, args: ['--js-flags=--expose-gc', ...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}
/** The window's script memory in MB, after collecting what is no longer held. */
const heap = async (page) => {
  await page.evaluate(() => /** @type {any} */ (globalThis).gc?.())
  await page.waitForTimeout(500)
  return Math.round(await page.evaluate(() => /** @type {any} */ (performance).memory.usedJSHeapSize) / 1024 / 1024)
}
/** Whether the window's developer tools are open. */
const devTools = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.isDevToolsOpened())
/** The memory of the app's own processes, in MB (working sets, as the system's monitor shows them). */
const memory = async () => Math.round((await app.evaluate(({ app: a }) => a.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0))) / 1024)
/** The longest the window went without drawing while `run` ran, in ms. */
const longestPause = async (page, run) => {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window)
    w.__pause = { last: performance.now(), max: 0, on: true }
    const frame = () => {
      if (!w.__pause.on) return
      const now = performance.now()
      w.__pause.max = Math.max(w.__pause.max, now - w.__pause.last)
      w.__pause.last = now
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  const result = await run()
  const max = await page.evaluate(() => { const w = /** @type {any} */ (window); w.__pause.on = false; return Math.round(w.__pause.max) })
  return { result, max }
}

try {
  const page = await app.firstWindow()
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') console.log(`[window] ${m.text().slice(0, 300)}`) })
  const editor = page.locator('.pane .file-editor')
  const lines = editor.locator('.view-lines')
  await lines.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(1000)
  const startHeap = await heap(page)
  const before = await memory()
  const direct = await page.evaluate((p) => window.oyakata.findSymbol(p, 'openFile', 'definitions'), start)
  check('the folder is searched for the name', !!direct?.definitions.some((h) => h.path === 'lib/files.ts' && h.line === 2), direct ? `${direct.definitions.length} found in ${direct.ms} ms` : 'nothing')
  /** The cursor in a line and column (from 1), moved there by keys. */
  const at = async (line, column) => {
    await lines.click()
    // To the start of the text: Control+Home does nothing on a Mac.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown')
    for (let i = 1; i < column; i++) await page.keyboard.press('ArrowRight')
  }
  const shows = (name) => page.locator('.pane .tab[aria-selected="true"]', { hasText: name })
  const until = async (ok, ms = 15_000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await ok()) return true
      await page.waitForTimeout(50)
    }
    return false
  }

  // F12 on a use of openFile: lib/files.ts opens, at its definition.
  await at(3, 11)
  const went = await longestPause(page, async () => {
    const t0 = performance.now()
    await page.keyboard.press('F12')
    const opened = await until(async () => (await shows('files.ts').count()) > 0 && (await lines.innerText()).replace(/\u00a0/g, ' ').includes('export function openFile'))
    return { opened, ms: Math.round(performance.now() - t0) }
  })
  check('F12 opens the file that defines the name', went.result.opened, `${went.result.ms} ms`)
  check('and the window is drawn on while the folder is searched', went.max < 500, `longest pause ${went.max} ms`)
  check('and not the developer tools, F12 being theirs elsewhere', !(await devTools()))
  await shot('go-to-definition-1-opened.png')
  // And back where it left from (Ctrl+- on a Mac).
  await page.keyboard.press(process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft')
  check('Alt+Left goes back to the file it left from', went.result.opened && await until(async () => (await shows('file0.ts').count()) > 0), went.result.opened ? '' : 'F12 opened nothing to go back from')

  // Shift+F12 on handler0 back in the first file: its uses, in the peek.
  await page.locator('.pane .tab', { hasText: 'file0.ts' }).click()
  await lines.waitFor()
  await at(2, 18)
  const t1 = performance.now()
  await page.keyboard.press('Shift+F12')
  const peek = page.locator('.pane .file-editor .peekview-widget')
  const peeked = await until(async () => (await peek.count()) > 0 && /References \(\d+\)|\d+ references?/.test((await peek.innerText()).replace(/\u00a0/g, ' ')))
  check('Shift+F12 shows the uses in the peek', peeked, `${Math.round(performance.now() - t1)} ms, ${(await peek.innerText().catch(() => '')).split('\n')[0]}`)
  await page.waitForTimeout(1500)
  await shot('go-to-definition-2-references.png')
  // The uses listed beside the peek's preview (as wide as the peek allows, not squeezed).
  const list = await peek.locator('.ref-tree').evaluate((el) => el.getBoundingClientRect().width)
  const rows = await peek.locator('.ref-tree .monaco-list-row').count()
  check('with the list of uses beside it', rows > 0 && list > 200 && await peek.locator('.monaco-split-view2').evaluate((el) => el.getBoundingClientRect().width) > 600, `${rows} rows, list ${Math.round(list)} px`)
  await page.keyboard.press('Escape')

  // F12 on a name defined in a file not committed yet.
  await at(45, 23)
  const t2 = performance.now()
  await page.keyboard.press('F12')
  const fresh = await until(async () => (await shows('new.ts').count()) > 0)
  check('a definition in a file not committed yet is found too', fresh, `${Math.round(performance.now() - t2)} ms`)

  await page.waitForTimeout(1000)
  const after = await memory()
  console.log(`memory of the app's processes: ${before} MB before, ${after} MB after (${after - before >= 0 ? '+' : ''}${after - before} MB)`)

  // A name defined nowhere: the editor says so, at the word.
  await page.locator('.pane .tab', { hasText: 'file0.ts' }).click()
  await lines.waitFor()
  await at(46, 26)
  await page.keyboard.press('F12')
  const note = page.locator('.pane .file-editor .monaco-editor-overlaymessage')
  check('a name defined nowhere says so', await until(async () => /No definition found/.test(await note.innerText().catch(() => ''))), await note.innerText().catch(() => ''))
  await shot('go-to-definition-3-not-found.png')

  // More uses than it reads from one file: the peek shows those found, and says there are more.
  await at(47, 22)
  await page.keyboard.press('Shift+F12')
  const cut = await until(async () => /Only the first \d+ places are shown/.test(await note.innerText().catch(() => '')))
  check('more uses than are shown say they are cut', cut, `${(await peek.innerText().catch(() => '')).split('\n')[0]}; ${await note.innerText().catch(() => '')}`)
  await page.waitForTimeout(500)
  await shot('go-to-definition-4-more.png')
  await page.keyboard.press('Escape')

  /** The lines in view, top first (the editor reuses line elements, so their order is not the lines' order). */
  const shown = () => lines.evaluate((el) => [...el.querySelectorAll('.view-line')]
    .map((line) => ({ top: line.getBoundingClientRect().top, text: (line.textContent ?? '').replace(/\u00a0/g, ' ') }))
    .sort((a, b) => a.top - b.top).map((line) => line.text))
  /** The text of the line the cursor is on, with a mark where the cursor is (taken back after). */
  const cursorIn = async () => {
    // The keys to the editor, its cursor where it is.
    await page.evaluate(() => /** @type {HTMLElement | null} */ (document.querySelector('.pane .file-editor .monaco-editor .inputarea, .pane .file-editor .monaco-editor .native-edit-context'))?.focus())
    await page.keyboard.type('¦')
    let line = ''
    await until(async () => { line = (await shown()).find((l) => l.includes('¦')) ?? ''; return line !== '' }, 5000)
    await page.keyboard.press('ControlOrMeta+Z')
    return line
  }
  // Two lines added at the top and not saved: F12 goes to where the definition is now, not where it was on disk.
  await at(1, 1)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await at(7, 27)
  await page.keyboard.press('F12')
  // Until the cursor has gone off the line it was on (the search may take a while on a busy machine).
  await until(async () => (await editor.locator('.active-line-number').innerText().catch(() => '')).trim() !== '7')
  const moved = await cursorIn()
  check('with lines added and not saved, F12 goes to the definition where it is now', moved.includes('export function ¦handler0('), moved)
  // The two lines taken back, one undo at a time until the file is as it was (the editor may join them).
  // The top of the file in view (an undo may scroll), its first line as it was.
  const asItWas = async () => {
    await at(1, 1)
    await page.waitForTimeout(150)
    return (await shown())[0]?.startsWith('import { openFile }') === true
  }
  for (let i = 0; i < 4 && !(await asItWas()); i++) {
    await page.keyboard.press('ControlOrMeta+Z')
    await until(asItWas, 1500)
  }
  check('and the lines added are taken back', await asItWas(), (await shown()).slice(0, 2).join(' / '))

  // A name after Japanese letters on its line: the cursor lands on the name.
  await at(48, 20)
  await page.keyboard.press('F12')
  const japanese = await until(async () => (await shows('jp.ts').count()) > 0 && (await shown()).some((l) => l.includes('nameAfterJapanese')))
  const landed = await cursorIn()
  check('after letters of more than one byte, F12 lands on the name', japanese && landed.includes('export function ¦nameAfterJapanese()'), `${japanese ? 'jp.ts opened' : 'jp.ts not opened'}: ${landed}`)
  if (japanese) await page.keyboard.press('ControlOrMeta+W')
  await page.locator('.pane .tab', { hasText: 'file0.ts' }).click()
  await lines.waitFor()

  // Out of the editor, F12 opens the developer tools as before (and again closes them).
  await page.keyboard.press('Escape')
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  await page.keyboard.press('F12')
  check('out of the editor, F12 opens the developer tools as before', await until(devTools, 5000))
  await page.keyboard.press('F12')
  await until(async () => !(await devTools()), 5000)

  // Used many times, and then closed: what it took comes back, and does not grow with each use.
  await page.locator('.pane .tab', { hasText: 'file0.ts' }).click()
  await lines.waitFor()
  const usedSet = await memory()
  const usedHeap = await heap(page)
  for (let round = 0; round < 10; round++) {
    await at(2, 18)
    await page.keyboard.press('Shift+F12')
    await until(async () => (await peek.count()) > 0)
    await page.keyboard.press('Escape')
    await until(async () => (await peek.count()) === 0)
    await at(3, 11)
    await page.keyboard.press('F12')
    await until(async () => (await shows('files.ts').count()) > 0 && (await lines.innerText()).includes('Opens a file'))
    await page.keyboard.press(process.platform === 'darwin' ? 'Control+Minus' : 'Alt+ArrowLeft')
    // Back in the first file, its text shown, before the next key.
    await until(async () => (await shows('file0.ts').count()) > 0 && (await lines.innerText()).includes('handler0'))
    await page.waitForTimeout(200)
  }
  const roundsSet = await memory()
  const roundsHeap = await heap(page)
  for (const name of ['files.ts', 'new.ts']) {
    await page.locator('.pane .tab', { hasText: name }).click()
    await lines.waitFor()
    await page.keyboard.press('ControlOrMeta+W')
    await until(async () => (await page.locator('.pane .tab', { hasText: name }).count()) === 0)
  }
  await page.waitForTimeout(2000)
  const closedSet = await memory()
  const closedHeap = await heap(page)
  const mb = (n) => `${n >= 0 ? '+' : ''}${n} MB`
  console.log(`after 10 more uses: processes ${mb(roundsSet - usedSet)}, window's script memory ${usedHeap} → ${roundsHeap} MB (${mb(roundsHeap - usedHeap)})`)
  console.log(`with the peek and the two tabs closed: processes ${closedSet} MB (${mb(closedSet - before)} from the start), window's script memory ${closedHeap} MB (${startHeap} MB at the start)`)
  check('ten more uses do not keep adding to the window\'s script memory', roundsHeap - usedHeap < 30, mb(roundsHeap - usedHeap))

  // Python: F12 on a use opens the module that defines it, at the name.
  await page.locator('.pane .tab', { hasText: 'use.py' }).click()
  await until(async () => (await lines.innerText()).includes('print'))
  await at(3, 9)
  await page.keyboard.press('F12')
  // The module's tab, its text in the editor.
  const py = await until(async () => (await shows('tool.py').count()) > 0 && (await shown()).some((l) => l.includes('def helper(')))
  const pyAt = py ? await cursorIn() : ''
  check('in Python, F12 opens the module that defines the name, at it', py && pyAt.includes('def ¦helper('), `${py ? 'tool.py opened' : 'tool.py not opened'}: ${pyAt}`)
  if (py) await page.keyboard.press('ControlOrMeta+W')

  // From a stub file (.pyi) too.
  await page.locator('.pane .tab', { hasText: 'stub.pyi' }).click()
  await until(async () => (await shown()).some((l) => l.includes('value = helper')))
  await at(4, 11)
  await page.keyboard.press('F12')
  const fromStub = await until(async () => (await shows('tool.py').count()) > 0 && (await shown()).some((l) => l.includes('def helper(')))
  check('from a Python stub file (.pyi) too', fromStub, fromStub ? 'tool.py opened' : 'tool.py not opened')
  if (fromStub) await page.keyboard.press('ControlOrMeta+W')

  // An attribute set in the same file: F12 on self.name goes to where it is given its value.
  await page.locator('.pane .tab', { hasText: 'box.py' }).click()
  await until(async () => (await shown()).some((l) => l.includes('return self.name')))
  await at(6, 22)
  await page.keyboard.press('F12')
  await until(async () => (await editor.locator('.active-line-number').innerText().catch(() => '')).trim() !== '6')
  const attribute = await cursorIn()
  check('an attribute set in the same file is gone to', attribute.includes('self.¦name = name'), attribute)
  // Its uses: each of them, both on the line that sets it (self.name = name) among them.
  await page.keyboard.press('Shift+F12')
  const uses = await until(async () => /References \(4\)|\b4 references/.test(((await peek.innerText().catch(() => '')).replace(/\u00a0/g, ' '))))
  check('and its uses are each listed, both on that line among them', uses, (await peek.innerText().catch(() => '')).split('\n')[0])
  await page.keyboard.press('Escape')
  await until(async () => (await peek.count()) === 0)
  // The value given (self.name = name) is the parameter of the function it is in.
  await at(3, 22)
  await page.keyboard.press('F12')
  await until(async () => (await editor.locator('.active-line-number').innerText().catch(() => '')).trim() !== '3')
  const parameter = await cursorIn()
  check("in Python, a function's parameter is gone to from its use", parameter.includes('(self, ¦name)'), parameter)

  // A parameter named as an import: from its use in the function, the parameter (over lines).
  await page.locator('.pane .tab', { hasText: 'own.ts' }).click()
  await until(async () => (await shown()).some((l) => l.includes("return openFile('a')")))
  await at(5, 11)
  await page.keyboard.press('F12')
  await until(async () => (await editor.locator('.active-line-number').innerText().catch(() => '')).trim() !== '5')
  const ownParameter = await cursorIn()
  check("F12 on a function's parameter goes to it, not to the import of the same name", (await shows('own.ts').count()) > 0 && ownParameter.includes("¦openFile: Opener"), ownParameter)
  // Out of that function, the import's: the file that defines it.
  await at(7, 23)
  await page.keyboard.press('F12')
  const imported = await until(async () => (await shows('files.ts').count()) > 0 && (await shown()).some((l) => l.includes('export function openFile')))
  check('and out of the function, to the file the name is imported from', imported)
  if (imported) await page.keyboard.press('ControlOrMeta+W')
  // A member (store.open) is not the file's variable of that name.
  await page.locator('.pane .tab', { hasText: 'own.ts' }).click()
  await until(async () => (await shown()).some((l) => l.includes('store.open()')))
  await at(10, 17)
  await page.keyboard.press('F12')
  const method = await until(async () => (await shows('store.ts').count()) > 0 && (await shown()).some((l) => l.includes('open() {')))
  const methodAt = method ? await cursorIn() : ''
  check('F12 on a member goes to the method, not to a variable of the same name', method && methodAt.includes('¦open() {'), methodAt)
  if (method) await page.keyboard.press('ControlOrMeta+W')

  // Go: F12 on a method called opens where it is defined, at its name.
  await page.locator('.pane .tab', { hasText: 'use.go' }).click()
  await until(async () => (await shown()).some((l) => l.includes('s.Open(')))
  await at(4, 5)
  await page.keyboard.press('F12')
  const go = await until(async () => (await shows('store.go').count()) > 0 && (await shown()).some((l) => l.includes('func (s *Store) Open(')))
  const goAt = go ? await cursorIn() : ''
  check('in Go, F12 opens where a method is defined, at its name', go && goAt.includes('func (s *Store) ¦Open('), `${go ? 'store.go opened' : 'store.go not opened'}: ${goAt}`)
  if (go) await page.keyboard.press('ControlOrMeta+W')

  // Rust: F12 on a method called opens where it is defined in its impl block.
  await page.locator('.pane .tab', { hasText: 'use.rs' }).click()
  await until(async () => (await shown()).some((l) => l.includes('s.open(')))
  await at(2, 8)
  await page.keyboard.press('F12')
  const rust = await until(async () => (await shows('store.rs').count()) > 0 && (await shown()).some((l) => l.includes('pub fn open(')))
  const rustAt = rust ? await cursorIn() : ''
  check('in Rust, F12 opens where a method is defined, at its name', rust && rustAt.includes('pub fn ¦open('), `${rust ? 'store.rs opened' : 'store.rs not opened'}: ${rustAt}`)
  if (rust) await page.keyboard.press('ControlOrMeta+W')

  // C#: F12 on a method called opens where its class defines it.
  await page.locator('.pane .tab', { hasText: 'Use.cs' }).click()
  await until(async () => (await shown()).some((l) => l.includes('s.Open(')))
  await at(5, 29)
  await page.keyboard.press('F12')
  const cs = await until(async () => (await shows('Store.cs').count()) > 0 && (await shown()).some((l) => l.includes('public bool Open(')))
  const csAt = cs ? await cursorIn() : ''
  check('in C#, F12 opens where a method is defined, at its name', cs && csAt.includes('public bool ¦Open('), `${cs ? 'Store.cs opened' : 'Store.cs not opened'}: ${csAt}`)
  if (cs) await page.keyboard.press('ControlOrMeta+W')

  // Java: F12 on a method called opens where its class defines it.
  await page.locator('.pane .tab', { hasText: 'Use.java' }).click()
  await until(async () => (await shown()).some((l) => l.includes('s.open(')))
  await at(2, 38)
  await page.keyboard.press('F12')
  const java = await until(async () => (await shows('Store.java').count()) > 0 && (await shown()).some((l) => l.includes('public boolean open(')))
  const javaAt = java ? await cursorIn() : ''
  check('in Java, F12 opens where a method is defined, at its name', java && javaAt.includes('public boolean ¦open('), `${java ? 'Store.java opened' : 'Store.java not opened'}: ${javaAt}`)
  if (java) await page.keyboard.press('ControlOrMeta+W')

  // Against: the same tabs opened by hand, without a search, launched again.
  await app.close()
  state([tab, `file:${join(work, 'lib', 'files.ts')}`, `file:${join(work, 'src', 'new.ts')}`])
  app = await electron.launch({ executablePath: electronPath, args: ['--js-flags=--expose-gc', ...rootArgs, appDir], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en' } })
  const again = await app.firstWindow()
  const againLines = again.locator('.pane .file-editor .view-lines')
  await againLines.waitFor({ timeout: 30_000 })
  await again.waitForTimeout(1000)
  const handBefore = await memory()
  for (const name of ['files.ts', 'new.ts', 'file0.ts']) {
    await again.locator('.pane .tab', { hasText: name }).click()
    await againLines.waitFor()
    await again.waitForTimeout(300)
  }
  await again.waitForTimeout(1000)
  const handAfter = await memory()
  console.log(`memory with the same tabs opened by hand: ${handBefore} MB before, ${handAfter} MB after (${handAfter - handBefore >= 0 ? '+' : ''}${handAfter - handBefore} MB)`)
  console.log(`memory of Go to Definition itself, the tabs left out: ${after - before - (handAfter - handBefore)} MB`)
} catch (error) {
  failed++
  console.log(`FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  await app.close()
}
process.exit(failed ? 1 : 0)
