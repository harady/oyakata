// Going to a chat with marks at its right (messageRail.tsx) from another tab: the conversation is
// there first and the marks right after it, with none of its text moving; one left at once makes
// none. The room for the marks is right from the first frame, also when the pane was made narrower
// in the meantime, and in a chat with too few messages for marks.
//
//   pnpm build && node e2e/message-rail-switch.e2e.mjs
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
const userData = tempFolder('message-rail-switch-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

/** A conversation of `turns` questions, each with an answer of a few lines. */
const conversation = (name, turns) => {
  const id = randomUUID()
  const lines = Array.from({ length: turns }, (_, i) => [
    { type: 'user', uuid: `${name}-u${i}`, message: { role: 'user', content: `${name} question ${i}` } },
    { type: 'assistant', uuid: `${name}-a${i}`, message: { content: [{ type: 'text', text: `${name} answer ${i}. ` + 'Some words of the answer. '.repeat(20) }] } },
  ]).flat()
  writeFileSync(join(projects, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  return id
}
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
const session = (id, title, turns) => ({ id, vendor: 'claude', cwd: work, title, createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: conversation(title, turns), launch: { permission: 'default' }, chosenPermission: 'default' })
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 'long', tabs: ['long', 'other', 'short'] } }],
  sessions: [session('long', 'Long', 60), session('other', 'Other', 60), session('short', 'Short', 1)],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  /** The chat's room set by the page around it: the window has a least width. */
  const resize = async (width) => {
    await page.evaluate((w) => { document.querySelector('.pane').style.maxWidth = `${w}px` }, width)
    await page.waitForFunction((w) => Math.abs(document.querySelector('.pane').offsetWidth - w) < 2, width, { timeout: 5_000 }).catch(async (error) => {
      console.log('message-rail-switch: the pane is', await page.evaluate(() => [document.querySelector('.pane').offsetWidth, innerWidth]), 'wide, asked', width)
      throw error
    })
  }
  const tab = (title) => page.locator('.pane').getByRole('tab', { name: new RegExp(`^${title}`) })
  const shown = (title, turns) => page.locator('.pane .chat-list').getByText(`${title} question ${turns - 1}`, { exact: true }).waitFor({ timeout: 30_000 })
  /** Goes to a tab, and says what each of the next frames shows of its chat. */
  const goTo = (title, thenTo) => page.evaluate(async ({ title, thenTo }) => {
    const tabOf = (name) => [...document.querySelectorAll('.pane .tab')].find((el) => el.querySelector('.tab-title')?.textContent === name)
    let made = 0
    let moved = 0
    const watching = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'attributes') moved += change.target.classList.contains('chat') ? 1 : 0
        else for (const node of change.addedNodes) if (node.nodeType === 1 && (node.matches('.chat-rail-anchor') || node.querySelector('.chat-rail-anchor'))) made++
      }
    })
    watching.observe(document.querySelector('.pane'), { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
    const look = () => {
      const chat = document.querySelector('.pane .chat')
      const list = chat?.querySelector('.chat-list')
      const row = [...(list?.children ?? [])].findLast((el) => el.textContent.includes(' answer '))?.getBoundingClientRect()
      return {
        row: row ? [row.left, row.top, row.width, row.height].map((n) => Math.round(n * 10) / 10).join(' ') : null,
        marks: !!chat?.querySelector('.chat-rail'),
        room: list ? parseFloat(getComputedStyle(list).paddingRight) - 16 : null,
        width: list?.clientWidth,
      }
    }
    tabOf(title).click()
    // What a press changes is on the page once its event is over.
    await null
    if (thenTo) tabOf(thenTo).click()
    await null
    const frames = [look()]
    for (let i = 0; i < 30; i++) {
      await new Promise(requestAnimationFrame)
      frames.push(look())
    }
    watching.disconnect()
    return { frames, made, moved }
  }, { title, thenTo })
  const still = ({ frames }, what) => {
    assert.ok(frames[0].row, `${what}: the conversation is there at once`)
    assert.deepEqual([...new Set(frames.map((f) => f.row))], [frames[0].row], `${what}: its text does not move`)
  }

  await shown('Long', 60)
  // Narrow enough that the text leaves no room beside it: some is kept for the marks.
  await resize(700)
  await tab('Other').click()
  await shown('Other', 60)
  await tab('Short').click()
  await shown('Short', 1)

  const back = await goTo('Long')
  still(back, 'back at a chat')
  assert.equal(back.frames[0].marks, false, 'the marks are not waited for')
  assert.ok(back.frames.at(-1).marks, 'the marks come right after')
  assert.equal(back.moved, 0, 'the room for them was there, and is not made again')
  assert.ok(back.frames[0].room > 0, `there is room for them: ${JSON.stringify(back.frames[0])}`)

  // Left in the same moment: the marks of the one gone past are never made.
  await tab('Short').click()
  await page.waitForTimeout(300)
  const past = await goTo('Long', 'Short')
  assert.equal(past.made, 0, 'a chat gone past makes no marks')
  assert.equal(past.frames.at(-1).marks, false, 'and leaves none in the next one')

  // Made narrower while it was not shown, with no room for marks: none is left empty.
  await tab('Long').click()
  await page.waitForTimeout(300)
  await tab('Short').click()
  await resize(480)
  const narrow = await goTo('Long')
  assert.ok(narrow.frames[0].width < 512, `the chat is narrow now: ${narrow.frames[0].width}`)
  still(narrow, 'in a narrower pane')
  assert.deepEqual([...new Set(narrow.frames.map((f) => f.room))], [0], 'a narrow chat keeps no room for marks')
  assert.equal(narrow.made, 0, 'and makes none')

  // And wide enough for the text to leave room by itself.
  await tab('Short').click()
  await resize(1000)
  const wide = await goTo('Long')
  still(wide, 'in a wider pane')
  assert.deepEqual([...new Set(wide.frames.map((f) => f.room))], [0], 'a wide chat needs no more room')
  assert.ok(wide.frames.at(-1).marks, 'and has its marks')
  console.log('message-rail-switch: ok')
} finally {
  await app.close()
}
