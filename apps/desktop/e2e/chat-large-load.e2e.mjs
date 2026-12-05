// Three ways a very long conversation can go wrong while it is read, that the other long-conversation
// checks (chat-from-the-end, chat-full-scrollbar) do not take:
//
//  1. Turns with pictures and long code: the parts not read take the room their turns are estimated
//     to (shared/chatOutline.ts), and this estimate is not the drawn height. The whole length must
//     still be about the drawn one, and a scrollbar dragged to a place must land on the turns there.
//  2. A conversation so tall that its parts not read are shrunk to fit the page (UNREAD_MAX_PX): the
//     list must stay within what a browser lays out, and the scrollbar still lands on its turns.
//  3. The tab of a conversation still being read is left and come back to: every tab shows its own
//     conversation, the read finishes, and the chat ends up at its end.
//
//   pnpm build && node e2e/chat-large-load.e2e.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

/** The end of a conversation the page is given at first (END_BYTES in chatRead.ts). */
const END_BYTES = 8 * 1024 * 1024
/** The most room the parts not read take: UNREAD_MAX_PX in chat.tsx, and some for the blocks above the ones drawn. */
const UNREAD_MAX_PX = 8_000_000
/** Rows read but not drawn also take room above and below (more of them with the height ledger), so the cap is only a bound on both together. */
const SLACK_PX = 4_000_000
const PAGE_MAX_PX = 16_000_000

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder('chat-large-load-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

/** A picture that is not one pixel: a plain 640 x 320 one. */
function png() {
  const w = 640
  const h = 320
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80)
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** Writes a conversation of `turns` turns, each made by `turn(i)` (lines), padded with the output of a command to `bytes`. */
function conversation(name, turns, turn, bytes) {
  const lines = []
  const line = (o) => lines.push(JSON.stringify(o))
  const output = 'output line of the command, long enough to make the conversation long\n'.repeat(Math.ceil(bytes / turns / 70))
  for (let i = 0; i < turns; i++) {
    const t = turn(i)
    line({ type: 'user', uuid: `u${i}`, message: { role: 'user', content: t.question } })
    line({ type: 'assistant', uuid: `a${i}`, message: { content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `echo ${i}`, description: `Run step ${i}` } }] } })
    line({ type: 'user', uuid: `r${i}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: output }] } })
    line({ type: 'assistant', uuid: `t${i}`, message: { content: [{ type: 'text', text: t.answer }] } })
  }
  const id = randomUUID()
  writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')
  const size = statSync(join(projects, `${id}.jsonl`)).size
  assert.ok(size > 2.5 * END_BYTES, `${name}: ${size} bytes, not enough to leave a part not read`)
  return id
}

const picture = png().toString('base64')
// 1. Questions with a picture, answers with a long piece of code.
const code = Array.from({ length: 40 }, (_, k) => `  const value${k} = compute(${k}); // a line of the example`).join('\n')
const PICS = 1100
const pics = conversation('pics', PICS, (i) => ({
  question: [{ type: 'text', text: `Pics question ${i}` }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture } }],
  answer: `Pics answer ${i}\n\n\`\`\`js\n${code}\n\`\`\``,
}), 24 * 1024 * 1024)
// 2. Answers of a thousand lines of code: all the turns together are taller than a page can be.
const HUGE = 330
// (as a block of code: a plain text's single line breaks are not lines in what is drawn)
const tall = '```\n' + Array.from({ length: 1500 }, (_, k) => `line ${k}`).join('\n') + '\n```'
const huge = conversation('huge', HUGE, (i) => ({ question: `Huge question ${i}`, answer: `Huge answer ${i}\n${tall}` }), 24 * 1024 * 1024)
// A short one to leave from.
const smallId = randomUUID()
writeFileSync(join(projects, `${smallId}.jsonl`), [
  { type: 'user', uuid: 'su', message: { role: 'user', content: 'Small question' } },
  { type: 'assistant', uuid: 'sa', message: { content: [{ type: 'text', text: 'Small answer' }] } },
].map((o) => JSON.stringify(o)).join('\n') + '\n')

const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.337 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
const sessions = [
  { id: 's-small', title: 'Small', vendorSessionId: smallId },
  { id: 's-pics', title: 'Pics', vendorSessionId: pics },
  { id: 's-huge', title: 'Huge', vendorSessionId: huge },
].map((s, i) => ({ ...s, vendor: 'claude', cwd: work, createdAt: i + 1, view: 'chat', chatOnly: true, launch: { permission: 'default' }, chosenPermission: 'default' }))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's-small', tabs: sessions.map((s) => s.id) } }],
  sessions,
  settings: { commands: { claude: "node '" + script + "'" } },
}))

const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
  ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en',
  OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
} })

try {
  const page = await app.firstWindow()
  const chat = page.locator('.pane .chat')
  const list = chat.locator('.chat-list')
  const tab = (title) => page.locator('.pane .tab').filter({ has: page.getByText(title, { exact: true }) })
  const loading = chat.getByText('Loading the conversation')
  const geometry = () => list.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight }))
  const roomAbove = () => list.evaluate((el) => (el.firstElementChild?.classList.contains('chat-history-space') ? el.firstElementChild.offsetHeight : 0))
  const roomBelow = () => list.evaluate((el) => (el.lastElementChild?.classList.contains('chat-history-space') ? el.lastElementChild.offsetHeight : 0))
  /** The number in the question at the top of the view. */
  const topQuestion = (prefix) => list.evaluate((el, prefix) => {
    const rows = [...el.querySelectorAll(':scope > .chat-user')]
    const row = rows.find((c) => c.offsetTop + c.offsetHeight > el.scrollTop) ?? rows.at(-1)
    return Number(row?.textContent.match(new RegExp(`${prefix} question (\\d+)`))?.[1] ?? -1)
  }, prefix)
  /** Drags the scrollbar to `fraction` of the list, and checks the turns there and the scrollbar staying. */
  const dragTo = async (fraction, prefix, turns, thumbSlack = 0.08) => {
    const { height, view } = await geometry()
    await list.evaluate((el, top) => {
      el.scrollTop = top
      el.dispatchEvent(new Event('scroll'))
    }, Math.round(fraction * height - view / 2))
    await loading.waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {})
    await loading.waitFor({ state: 'detached', timeout: 60_000 })
    await page.waitForTimeout(500)
    const at = await geometry()
    const question = await topQuestion(prefix)
    const where = (at.top + at.view / 2) / at.height
    console.log(`${prefix}: dragged to ${Math.round(fraction * 100)}%: question ${question} at the top (${Math.round((question / turns) * 100)}% of the turns), the scrollbar at ${Math.round(where * 100)}%`)
    assert.ok(question >= 0, `${prefix}: no question at the top of the view`)
    assert.ok(Math.abs(question / turns - fraction) < 0.12, `${prefix}: the turns there: question ${question} of ${turns}`)
    assert.ok(Math.abs(where - fraction) < thumbSlack, `${prefix}: the scrollbar stays about where it was let go: ${Math.round(where * 100)}%`)
  }

  // 1. Pictures and long code: the estimate against what is drawn.
  await tab('Pics').click()
  await list.getByText(`Pics answer ${PICS - 1}`).waitFor({ timeout: 90_000 })
  await loading.waitFor({ state: 'detached', timeout: 60_000 })
  await page.waitForFunction(() => {
    const el = document.querySelector('.pane .chat .chat-list')
    return el.firstElementChild?.classList.contains('chat-history-space') && el.firstElementChild.offsetHeight > el.scrollHeight / 2
  }, null, { timeout: 60_000 })
  await page.waitForTimeout(500) // the pictures drawn
  const drawn = await list.evaluate((el) => {
    const tops = [...el.querySelectorAll(':scope > .chat-user')].map((c) => c.offsetTop)
    return tops.length > 1 ? (tops.at(-1) - tops[0]) / (tops.length - 1) : 0
  })
  const picsWhole = await geometry()
  const ratio = picsWhole.height / (drawn * PICS)
  console.log(`pics: ${picsWhole.height} px tall, ${drawn.toFixed(1)} px a turn drawn: ${ratio.toFixed(2)} of what all ${PICS} turns take drawn`)
  assert.ok(ratio > 0.7 && ratio < 1.4, `pics: the whole length against the drawn turns: ${ratio.toFixed(2)}`)
  assert.ok(picsWhole.height - picsWhole.top - picsWhole.view < 60, 'pics: the view stays at the end')
  await dragTo(0.3, 'Pics', PICS)
  await dragTo(0.75, 'Pics', PICS)

  // 2. So tall that the parts not read are shrunk.
  await tab('Huge').click()
  await list.getByText(`Huge answer ${HUGE - 1}`).waitFor({ timeout: 90_000 })
  await loading.waitFor({ state: 'detached', timeout: 60_000 })
  await page.waitForFunction(() => {
    const el = document.querySelector('.pane .chat .chat-list')
    return el.firstElementChild?.classList.contains('chat-history-space') && el.firstElementChild.offsetHeight > 1_000_000
  }, null, { timeout: 60_000 })
  await page.waitForTimeout(500)
  const hugeWhole = await geometry()
  const above = await roomAbove()
  console.log(`huge: ${hugeWhole.height} px tall, ${above} px of it above what is drawn`)
  assert.ok(hugeWhole.height < PAGE_MAX_PX, `huge: ${hugeWhole.height} px is more than a page is laid out`)
  assert.ok(above <= UNREAD_MAX_PX + SLACK_PX, `huge: the part not read above takes ${above} px, more than ${UNREAD_MAX_PX}`)
  // The parts not read are shrunk here, so the thumb is not in line with the turns: only keep it near.
  await dragTo(0.5, 'Huge', HUGE, 0.2)
  const hugeMiddle = await geometry()
  assert.ok(hugeMiddle.height < PAGE_MAX_PX, `huge: ${hugeMiddle.height} px once in the middle`)
  assert.ok(await roomAbove() + await roomBelow() <= UNREAD_MAX_PX + SLACK_PX, 'huge: the parts not read take no more than they may, from the middle')

  // 3. Away from a conversation while it is read, and back. A tab keeps where it was left, so put each at its end first.
  const toEnd = async () => {
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      el.dispatchEvent(new Event('scroll'))
    })
    await loading.waitFor({ state: 'attached', timeout: 3_000 }).catch(() => {})
    await loading.waitFor({ state: 'detached', timeout: 60_000 })
    await page.waitForTimeout(500)
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight })
  }
  await toEnd()
  await tab('Pics').click()
  await toEnd()
  await tab('Small').click()
  await chat.getByText('Small answer').waitFor({ timeout: 30_000 })
  for (const [leave, back] of [['Small', 'Huge'], ['Pics', 'Huge'], ['Small', 'Pics']]) {
    // Back to the end of each, leaving before the read is over.
    await tab(back === 'Huge' ? 'Pics' : 'Huge').click()
    await tab(leave).click()
    await tab(back).click()
    await page.waitForTimeout(150)
    await tab(leave).click()
    await tab(back).click()
  }
  await tab('Huge').click()
  // The last answer is a tall block, so its text is never on screen at the end: wait on the question and position.
  for (let i = 0; i < 180; i++) {
    const g = await geometry()
    if (g.top > 0 && g.height - g.top - g.view < 60 && (await topQuestion('Huge')) === HUGE - 1) break
    await page.waitForTimeout(500)
  }
  await loading.waitFor({ state: 'detached', timeout: 60_000 })
  const back = await geometry()
  assert.ok(back.height - back.top - back.view < 60, `huge: back at its end after leaving while read: ${back.height - back.top - back.view} px from it`)
  assert.equal(await chat.getByText('Pics answer').count(), 0, 'huge: shows nothing of the other conversation')
  await tab('Pics').click()
  await list.getByText(`Pics answer ${PICS - 1}`).waitFor({ timeout: 90_000 })
  await loading.waitFor({ state: 'detached', timeout: 60_000 })
  assert.equal(await chat.getByText('Huge answer').count(), 0, 'pics: shows nothing of the other conversation')
  console.log('chat-large-load: ok')
} finally {
  await app.close().catch(() => {})
}
