// The chat's scrollbar thumb dragged up fast with the mouse stays under the pointer: while it is
// held, the view is not put anywhere by the app (rows drawn as it passes turn out taller or shorter
// than estimated, and keeping the block read in place would move the thumb away from the pointer).
// Let go, the view keeps to what is read there again.
//
//   pnpm build && node e2e/chat-thumb-drag.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const TURNS = 700

/** Drags the thumb of a conversation whose answers are `answer(i)`. */
async function dragged(name, answer) {
  const userData = tempFolder('chat-thumb-drag-')
  const config = join(userData, 'claude-config')
  const work = join(userData, 'work')
  const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(work)
  mkdirSync(projects, { recursive: true })

  const lines = []
  const line = (o) => lines.push(JSON.stringify(o))
  for (let i = 0; i < TURNS; i++) {
    line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: `Question ${i}` } })
    line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: `Answer ${i}.\n\n` + answer(i) }] } })
  }
  const big = randomUUID()
  writeFileSync(join(projects, `${big}.jsonl`), lines.join('\n') + '\n')

  // A chat-only session's Claude Code: a stand-in that says nothing.
  const script = join(userData, 'stand-in.mjs')
  writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
    workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-big' } }],
    sessions: [{ id: 's-big', vendor: 'claude', cwd: work, title: 'Long', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: big, launch: { permission: 'default' }, chosenPermission: 'default' }],
    settings: { commands: { claude: "node '" + script + "'" } },
  }))

  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
    OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
  } })

  try {
    const page = await app.firstWindow()
    const list = page.locator('.pane .chat .chat-list')
    await list.getByText(`Answer ${TURNS - 1}.`).waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1000)
    const box = await list.boundingBox()
    const x = box.x + box.width - 6
    const geometry = () => list.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }))
    // The times the app itself puts the view somewhere.
    await list.evaluate((el) => {
      const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      window.puts = 0
      Object.defineProperty(el, 'scrollTop', { configurable: true, get() { return own.get.call(this) }, set(v) { window.puts++; own.set.call(this, v) } })
    })
    // The thumb is at the bottom of the track; above the arrow, if there is one.
    let from = null
    for (let up = 6; up <= 40 && from === null; up += 6) {
      const y = box.y + box.height - up
      const was = (await geometry()).top
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x, y - 4)
      await page.waitForTimeout(150)
      const now = (await geometry()).top
      // A press on the arrow moves it a line; on the thumb, a drag moves it far.
      if (was - now > 200) from = y - 4
      else await page.mouse.up()
    }
    assert.ok(from !== null, 'the thumb is taken hold of')
    await page.evaluate(() => (window.puts = 0))
    const start = await geometry()
    let y = from
    const seen = []
    for (let i = 0; i < 12; i++) {
      y -= box.height / 20
      await page.mouse.move(x, y)
      await page.waitForTimeout(60)
      const g = await geometry()
      seen.push(Math.round((g.top / (g.height - g.view)) * 100))
    }
    await page.waitForTimeout(600)
    const held = await geometry()
    const puts = await page.evaluate(() => window.puts)
    // Where the pointer has gone to, as a part of the track, from where it was at the end.
    const moved = (from - y) / box.height
    const went = (start.top - held.top) / (held.height - held.view)
    console.log(`${name}: pointer up ${Math.round(moved * 100)}% of the list, view up ${Math.round(went * 100)}%; on the way ${seen.join(' ')}; put by the app ${puts} times while held`)
    assert.equal(puts, 0, 'the app does not move the view while the thumb is held')
    assert.ok(Math.abs(went - moved) < 0.1, 'the view is where the pointer is')
    assert.ok(Math.abs(held.height - start.height) < held.view, `the list stays as tall as it was: ${start.height} -> ${held.height}`)
    await page.mouse.up()
    await page.waitForTimeout(600)
    const let_ = await geometry()
    assert.ok(Math.abs(let_.top - held.top) < held.view, `let go, the view stays: ${held.top} -> ${let_.top}`)
    // Let go: the block read is kept in place again as before (scrolled by a wheel, it goes on).
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -300)
    await page.waitForTimeout(400)
    const after = await geometry()
    assert.ok(after.top < let_.top, 'the wheel scrolls on from there')
  } finally {
    await app.close().catch(() => {})
  }
}

// Rows lower than estimated (blocks of code, short lists), then rows taller (tables).
await dragged('code and lists', (i) => (i % 3 ? '```\n' + 'a line of code\n'.repeat((i * 7) % 40) + '```' : '- item\n'.repeat((i * 5) % 13)))
await dragged('tables', (i) => '| a | b |\n| - | - |\n' + '| 1 | 2 |\n'.repeat(10 + (i % 30)))
console.log('all passed')
