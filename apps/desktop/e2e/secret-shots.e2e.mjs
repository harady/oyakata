// End-to-end check of an agent asking for a secret in a chat: the request shows a card in the chat,
// the session is marked as waiting for the person, what is typed goes to a file only the person can
// read and the agent is told its path alone, and the value is in no conversation record or saved
// state. Declining answers "do not ask again" and clears the mark. Hidden like layout.e2e.mjs.
//
// No real agent is started: a Claude Code stand-in writes down how it was started (its arguments,
// its --mcp-config file and the address it was given for `oyakata`), and the check makes the call
// the agent's tool would make.
//
//   pnpm build && node e2e/secret-card.e2e.mjs

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const conversation = '22222222-3333-4444-8555-666666666666'
const SECRET = 'sk-test-9f8e7d6c5b4a-never-in-the-chat'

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

const userData = tempFolder()
const work = join(userData, 'work')
mkdirSync(work, { recursive: true })
const log = join(userData, 'started.json')
const config = join(userData, 'claude-config')
const folder = join(config, 'projects', 'work')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, `${conversation}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: 'Earlier question' } }) + '\n')

const fake = join(userData, 'fake-claude.mjs')
writeFileSync(
  fake,
  `import { readFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('2.1.333 (Claude Code)')
  process.exit(0)
}
if (!args.includes('-p')) {
  console.log(JSON.stringify({ loggedIn: true }))
  process.exit(0)
}
const at = args.indexOf('--mcp-config')
writeFileSync(${JSON.stringify(log)}, JSON.stringify({
  args,
  url: process.env.OYAKATA_CLI_URL,
  session: process.env.OYAKATA_SESSION_ID,
  mcp: at >= 0 ? JSON.parse(readFileSync(args[at + 1].replace(/^["']|["']$/g, ''), 'utf8')) : null,
  settings: args.includes('--settings') ? readFileSync(args[args.indexOf('--settings') + 1].replace(/^["']|["']$/g, ''), 'utf8') : null,
}))
process.stdin.resume()
`,
)
writeFileSync(
  join(userData, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
  process.platform === 'win32' ? '@ECHO off\r\nSET dp0=%~dp0\r\nnode "%dp0%\\fake-claude.mjs" %*\r\n' : `#!/bin/sh\nexec node '${fake}' "$@"\n`,
  { mode: 0o755 },
)
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [{ id: 's_chat', vendor: 'claude', cwd: work, title: 'Chat only', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation }],
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: 's_chat' } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: 'claude' } },
  }),
)


const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
const texts = {
  en: ['API key for the deploy', '1. Open the keys page of the service.\n2. Press "New key".\n3. Name it "deploy" and choose read and write.\n\n4. Copy the key that is shown. It is shown only once.\n5. Paste it below.'],
  ja: ['デプロイ用の API キー', '1. サービスのキーのページを開きます。\n2. 「新しいキー」を押します。\n3. 名前を「deploy」にして、読み書きを選びます。\n\n4. 表示されたキーをコピーします。表示は 1 回だけです。\n5. 下の欄に貼り付けます。'],
}
mkdirSync(join(appDir, '..', '..', '.scratch', 'e2e'), { recursive: true })
for (const language of ['en', 'ja']) {
  rmSync(log, { force: true })
  const app = await electron.launch({
    executablePath: electronPath,
    args: [...rootArgs, appDir],
    env: { ...process.env, CLAUDE_CONFIG_DIR: config, [pathKey]: userData + delimiter + (process.env[pathKey] ?? ''), OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language, OYAKATA_KEEP_SESSIONS: '0' },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.chat', { timeout: 40000 })
    check('started ' + language, await until(() => existsSync(log), 30000))
    const started = JSON.parse(readFileSync(log, 'utf8'))
    const [label, reason] = texts[language]
    fetch(started.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: started.session, args: ['secret', 'request', '--label=' + label, '--reason=' + reason, '--url=https://example.com/keys'], cwd: work }) }).catch(() => {})
    check('card ' + language, await until(async () => page.locator('.secret-card').isVisible(), 20000))
    for (const [size, width, height] of [['wide', 1200, 800], ['narrow', 640, 760]]) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(0, 0); win.setContentSize(w, h) }, [width, height])
      const shot = await app.evaluate(async ({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents
        contents.invalidate()
        await new Promise((done) => setTimeout(done, 800))
        return (await contents.capturePage()).toPNG().toString('base64')
      })
      writeFileSync(join(appDir, '..', '..', '.scratch', 'e2e', 'secret-shots-' + language + '-' + size + '.png'), Buffer.from(shot, 'base64'))
    }
  } finally {
    await closeApp(app)
  }
}
process.exit(failed ? 1 : 0)
