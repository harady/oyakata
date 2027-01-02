// A message queued behind a turn that failed waits: as the chat is at work again (going on after its
// usage limit, say), it goes when that turn ends, whatever the page was drawing as the turn began.
// It waits on when that turn fails too. One queued behind a turn that ends well goes at once.
//
//   pnpm build && node e2e/queue-after-failed-turn.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeThatWaits } from './claudeThatWaits.mjs'
import { command } from './commandKey.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const id = '22222222-3333-4444-8555-666666666666'
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if (await fn()) return true } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  return false
}
const data = tempFolder()
const work = join(data, 'work')
const config = join(data, 'claude-config')
const dir = join(config, 'projects', 'e2e-project')
mkdirSync(work, { recursive: true })
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, `${id}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', message: { role: 'user', content: [{ type: 'text', text: 'Earlier' }] } }) + '\n')
// A turn that says "until <word>" goes on until the file `.<word>` is there. One that says "fails" ends as one that failed: no hook says that it stopped.
const script = join(data, 'agent.mjs')
writeFileSync(script, claudeThatWaits
  .replace("(text.includes('wait for it') ? 0 : setTimeout(r, 500))", "{ const until = /until (\\w+)/.exec(text)?.[1]; const look = () => (!until || existsSync(at(until)) ? r() : setTimeout(look, 50)); look() }")
  .replace('is_error: false', "is_error: text.includes('fails')")
  .replace("await hook('Stop')", "if (!text.includes('fails')) await hook('Stop')"))
writeFileSync(join(data, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true,
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Chat', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, chosenPermission: 'default', launch: { permission: 'default' } }],
  workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's' } }], activeWorkbenchId: 'wb',
  settings: { commands: { claude: `node '${script}'` } },
}))
const app = await electron.launch({ executablePath: electronPath, args: [...rootArgs, appDir], env: {
  ...process.env, CLAUDE_CONFIG_DIR: config, OYAKATA_E2E_DIR: data, OYAKATA_USER_DATA: data, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '',
} })
const read = (name) => (existsSync(join(data, `s.${name}`)) ? readFileSync(join(data, `s.${name}`), 'utf8') : '')
try {
  const page = await app.firstWindow()
  const box = page.locator('.composer textarea:not([aria-label="Edit queued message"])')
  await box.waitFor({ timeout: 40000 })
  const times = (words) => read('got').split(words).length - 1
  const end = (word) => writeFileSync(join(data, `s.${word}`), 'x')
  const resume = page.locator('.composer-note').getByRole('button', { name: 'Resume', exact: true })
  const queued = page.getByRole('button', { name: 'Cancel queued message' })
  const atWork = () => page.getByRole('button', { name: 'Stop', exact: true }).count()
  const send = async (words) => {
    await box.fill(words)
    await box.press('Enter')
    return until(async () => times(words) === 1 && (await atWork()) > 0, 40000)
  }
  const queue = async (words) => {
    const before = await queued.count()
    await box.fill(words)
    await box.press(command('Control+Enter'))
    return until(async () => (await queued.count()) === before + 1)
  }

  // The chat is drawn once more, for the session's new name, and what follows a drawing waits its turn,
  // as on a busy computer. The next turn begins then, and only after that the page works on.
  const beginAsDrawn = async (name, words) => {
    await page.evaluate((name) => {
      const post = MessagePort.prototype.postMessage
      const now = performance.now
      const value = Object.getOwnPropertyDescriptor(Node.prototype, 'nodeValue')
      const { appendChild, insertBefore } = Node.prototype
      const held = []
      let later = 0
      let drawn = false
      const look = (words) => { drawn ||= String(words).includes(name) }
      Object.defineProperty(Node.prototype, 'nodeValue', { ...value, set(v) { look(v); value.set.call(this, v) } })
      Node.prototype.appendChild = function (n) { look(n.textContent); return appendChild.call(this, n) }
      Node.prototype.insertBefore = function (n, b) { look(n.textContent); return insertBefore.call(this, n, b) }
      MessagePort.prototype.postMessage = function (...args) { held.push(() => post.apply(this, args)) }
      // Once it is drawn, each look at the clock is a while after the last: one piece of work at a time.
      performance.now = () => now.call(performance) + (drawn ? (later += 10) : 0)
      globalThis.drawOnce = () => new Promise((done) => {
        const end = Date.now() + 10_000
        const step = () => {
          if (drawn && held.length) return done(true)
          if (Date.now() > end) return done(false)
          if (!drawn) held.shift()?.()
          setTimeout(step, 1)
        }
        step()
      })
      globalThis.workOn = () => {
        Object.defineProperty(Node.prototype, 'nodeValue', value)
        Object.assign(Node.prototype, { appendChild, insertBefore })
        MessagePort.prototype.postMessage = post
        performance.now = now
        for (const go of held.splice(0)) go()
      }
    }, name)
    await tell('state:patched', { sessions: { change: [{ id: 's', set: { title: name }, unset: [] }] } }, Number.MAX_SAFE_INTEGER)
    const drawn = await page.evaluate(() => globalThis.drawOnce())
    await tell('agent:status', 's', 'working', 'hooks')
    writeFileSync(join(data, 's.cue'), words)
    const began = await until(() => times(words) === 1)
    await page.evaluate(() => globalThis.workOn())
    return drawn && began && until(async () => (await atWork()) > 0 && (await resume.count()) === 0)
  }
  const tell = (channel, ...args) => app.evaluate(({ BrowserWindow }, [channel, args]) => BrowserWindow.getAllWindows()[0].webContents.send(channel, ...args), [channel, args])

  check('a turn begins', await send('This fails until one'), read('got'))
  check('a message is queued behind it', await queue('Kept for later'))
  end('one')
  check('the turn fails, and the message waits', await until(async () => (await resume.count()) === 1) && times('Kept for later') === 0, read('got'))

  check('the next turn begins as the chat is drawn', await beginAsDrawn('Second name', 'Going on fails until two'), read('got'))
  await page.waitForTimeout(1000)
  check('the message waits for the turn that began', times('Kept for later') === 0 && (await queued.count()) === 1, read('got'))
  end('two')
  check('that one fails too', await until(async () => (await resume.count()) === 1))
  await page.waitForTimeout(1000)
  check('and the message waits on', times('Kept for later') === 0 && (await queued.count()) === 1, read('got'))

  check('another turn begins as the chat is drawn', await beginAsDrawn('Third name', 'Going on until three'), read('got'))
  await page.waitForTimeout(1000)
  check('the message waits for this one', times('Kept for later') === 0 && (await queued.count()) === 1, read('got'))
  end('three')
  check('and goes as it ends', await until(async () => times('Kept for later') === 1 && (await queued.count()) === 0), read('got'))
  check('the chat is at rest', await until(async () => (await atWork()) === 0))
  await page.waitForTimeout(1000)
  check('once', times('Kept for later') === 1, read('got'))

  check('a turn that ends well begins', await send('Working until four'), read('got'))
  check('two messages are queued behind it', await queue('First in line') && await queue('Second in line'))
  await page.waitForTimeout(500)
  check('they wait for its end', times('in line') === 0, read('got'))
  const ended = Date.now()
  end('four')
  const went = await until(async () => times('First in line') === 1 && times('Second in line') === 1 && (await queued.count()) === 0, 10000)
  console.log(`both went ${Date.now() - ended} ms after the turn was let end`)
  check('they go as it ends, in their order, and none is left', went && read('got').indexOf('First in line') < read('got').indexOf('Second in line'), read('got'))
} finally {
  await closeApp(app)
}
process.exit(failed ? 1 : 0)
