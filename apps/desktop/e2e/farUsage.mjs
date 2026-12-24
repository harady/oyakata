// What a session on another machine used, in the usage breakdown (for far-acp-chat.e2e.mjs): counted
// there while that machine is connected, shown as counted last while it is not, and gone with the
// last session there. On a Windows machine it says that it is not counted.

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { captureWindow } from './captureWindow.mjs'

const THERE = '77777777-2222-4333-8444-555555555555'
const MOVED = '88888888-2222-4333-8444-555555555555'
/** $20 a million output tokens. */
const reply = (id, sessionId, output, cwd) =>
  `${JSON.stringify({ type: 'assistant', sessionId, timestamp: new Date(Date.now() - 2 * 3_600_000).toISOString(), cwd, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 0, output_tokens: output }, content: [] } })}\n`

/** The records: $40 used there, and $20 here in a conversation that was moved from there, copied with those $40. */
export function writeUsageRecords({ claudeHere, homeThere, makeThere, writeThere, slash }) {
  const there = [homeThere, '.claude', 'projects', 'work'].join(slash)
  makeThere(there)
  writeThere([there, `${THERE}.jsonl`].join(slash), reply('m1', THERE, 2_000_000, '/work/far docs'))
  mkdirSync(join(claudeHere, 'projects', 'work'), { recursive: true })
  writeFileSync(join(claudeHere, 'projects', 'work', `${MOVED}.jsonl`), reply('m1', THERE, 2_000_000, '/work/far docs') + reply('m2', MOVED, 1_000_000, '/work/here'))
}

export function usageFixture(userData) {
  const file = join(userData, 'usage-fixture.json')
  writeFileSync(file, JSON.stringify([{ vendor: 'claude', state: 'ok', readAt: -60_000, windows: [{ label: 'Week', usedPercent: 42, resetsAt: 3 * 86_400_000 }] }]))
  return file
}

async function breakdown(page) {
  await page.locator('footer.usage-bar .usage-summary').click()
  await page.getByRole('dialog', { name: 'Usage', exact: true }).getByRole('button', { name: 'Usage by session' }).click()
  const dialog = page.getByRole('dialog', { name: 'Usage breakdown' })
  await dialog.locator('.usage-breakdown-counted').waitFor({ timeout: 60_000 })
  const rows = await dialog.locator('.usage-breakdown-row:not(.head) .usage-breakdown-name').allInnerTexts()
  const machines = dialog.locator('.usage-breakdown-machines')
  return { rows: rows.map((r) => r.trim().replace(/\s*\n\s*/g, ' / ')), total: await dialog.locator('.usage-breakdown-total').innerText(), machines: (await machines.count()) ? await machines.innerText() : '' }
}

/** `name`: the machine as the app shows it. `restart(change)`: opens the app again with its state changed. */
export async function checkUsageThere({ app, page, check, until, name, windowsThere, userData, homeThere, modeThere, shotsDir, restart }) {
  const kept = join(userData, 'usage-elsewhere.json')
  let said = await breakdown(page)
  await captureWindow(app, join(shotsDir, 'far-usage.png')).catch(() => {})
  if (windowsThere) return check('a Windows machine is said not to be counted', said.machines === `${name}: not counted yet`, JSON.stringify(said))
  const counted = (s) => s.total.startsWith('Total $60 ') && s.rows.join() === `far docs / ${name},here` && new RegExp(`^${name.replace(/[()]/g, '\\$&')}: counted `).test(s.machines)
  check('what was used there is counted, once, and says where', counted(said), JSON.stringify(said))
  const id = readFileSync(join(userData, 'far-id'), 'utf8').trim()
  const mode = modeThere(`${homeThere}/.oyakata/data/${id}/usage-by-session.json`)
  check('what is kept there is for that account alone', mode === '600', mode)
  if (process.platform !== 'win32') check('and here', (statSync(kept).mode & 0o777) === 0o600)

  const apart = await restart((state) => ({ ...state, workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: null } }], activeWorkbenchId: 'wb_main' }))
  said = await breakdown(apart)
  check('not connected, it is shown as counted last', counted(said), JSON.stringify(said))

  const none = await restart((state) => ({ ...state, sessions: [] }))
  said = await breakdown(none)
  check('with no session there any more, it goes', said.machines === '' && !said.rows.some((r) => r.includes(name)), JSON.stringify(said))
  check('and what was kept of it here', await until(() => !existsSync(kept)))
}
