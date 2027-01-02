// A Codex terminal runs its commands in a process of its own, also where the app cannot give it its
// hooks: its data folder's path has letters the hooks cannot take, and the person's own settings of
// Codex have developer instructions, so it gets no pointer to the guide either. A stand-in command
// writes down what it is started with. Runs hidden.
//
//   pnpm build && node e2e/codex-own-process.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const root = tempFolder()
const userData = join(root, 'Jürgen (home)')
const codexHome = join(root, 'codex-home')
for (const folder of [userData, codexHome]) mkdirSync(folder, { recursive: true })
writeFileSync(join(codexHome, 'config.toml'), 'developer_instructions = "Answer in haiku."\n')
const started = join(root, 'started.txt')
const stand = join(root, 'codex-stand-in.mjs')
writeFileSync(stand, `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'login') process.exit(0)
if (args[0] === 'debug' || args.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
appendFileSync(${JSON.stringify(started)}, JSON.stringify(args) + '\\n')
setInterval(() => {}, 1000)
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  sessions: [{ id: 's_codex', vendor: 'codex', cwd: root, title: 'Codex', createdAt: 1 }],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_codex' } }],
  activeWorkbenchId: 'wb_main',
  settings: { commands: { codex: `node "${stand}"` } },
}))

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', CODEX_HOME: codexHome },
})
let args = []
try {
  await (await app.firstWindow()).waitForSelector('.pane')
  // The app also starts an app-server of its own, for its questions: the terminal's start is the other one.
  const terminal = () => (existsSync(started) ? readFileSync(started, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((a) => a[0] !== 'app-server') : undefined)
  for (const end = Date.now() + 60_000; Date.now() < end && !terminal(); ) await new Promise((r) => setTimeout(r, 200))
  args = terminal() ?? []
} finally {
  await app.close()
}
const given = args.flatMap((arg, i) => (arg === '-c' ? [args[i + 1]] : []))
const ok = given.length === 1 && given[0] === 'projects={}'
console.log(`${ok ? 'PASS' : 'FAIL'} a Codex terminal without the app's hooks runs in a process of its own (${JSON.stringify(args)})`)
if (!ok) process.exit(1)
console.log('all checks passed')
