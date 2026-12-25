// What a key typed in a chat's box costs the page, for several builds in turn: the time its thread
// works, from the browser's own counters. The time until the key shows (see perf.mjs) also holds
// the wait for the next frame, which says more of the moment than of the build.
//
//   node e2e/perf-typing.mjs <rounds> <folder of a built app>...

import { _electron as electron } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { tempFolder } from './testData.mjs'

const [rounds, ...targets] = process.argv.slice(2)
const SESSIONS = 8
const TURNS = 1500
const id = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const TEXT = 'the quick brown fox jumps over the lazy dog, twice over and then once more for good'

async function once(target) {
  const userData = tempFolder('typing-')
  const config = join(userData, 'claude-config')
  const project = join(config, 'projects', 'perf-project')
  const work = join(userData, 'work')
  mkdirSync(project, { recursive: true })
  mkdirSync(work)
  const lines = []
  for (let t = 0; t < TURNS; t++) {
    lines.push({ type: 'user', uuid: `u${t}`, message: { role: 'user', content: `Step ${t}: look at module ${t % 37}.` } })
    lines.push({ type: 'assistant', uuid: `a${t}`, message: { content: [{ type: 'text', text: `Step ${t} done. I moved the helper into **its own file**.\n\n\`\`\`ts\nexport const helper${t} = ${t}\n\`\`\`${t === TURNS - 1 ? '\n\nEND-OF-LONG' : ''}` }] } })
  }
  writeFileSync(join(project, `${id(0)}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const fake = join(userData, 'fake-agent.mjs')
  writeFileSync(fake, "process.stdout.write('stand-in agent\\r\\n> ')\nprocess.stdin.resume()\n")
  const sessions = Array.from({ length: SESSIONS }, (_, i) => ({ id: `s${i}`, vendor: 'claude', cwd: work, title: i === 0 ? 'Long conversation' : `Session ${i}`, createdAt: i + 1, lastActiveAt: Date.now() - 3_600_000 + i, vendorSessionId: id(i), ...(i === 0 ? { view: 'chat' } : {}) }))
  writeFileSync(join(userData, 'state.json'), JSON.stringify({
    version: 2, chosenPermissions: true, sessions,
    workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_main', sessionId: 's0', tabs: sessions.map((s) => s.id) } }],
    activeWorkbenchId: 'wb_main',
    settings: { commands: { claude: `node '${fake}'` } },
  }))
  const app = await electron.launch({
    executablePath: createRequire(join(target, 'package.json'))('electron'), args: [target],
    env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_KEEP_SESSIONS: '0', DO_NOT_TRACK: '1', CLAUDE_CONFIG_DIR: config, CODEX_HOME: join(userData, 'codex'), GROK_HOME: join(userData, 'grok'), OYAKATA_ANTIGRAVITY_HOME: join(userData, 'antigravity') },
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.chat').getByText('END-OF-LONG').waitFor({ timeout: 90_000 })
    await page.waitForTimeout(6000 + 2000 * SESSIONS)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const box = page.locator('.chat').getByRole('textbox')
    await box.click()
    await page.evaluate(() => {
      const box = document.querySelector('.chat textarea, .chat [contenteditable="true"]')
      window.__keyTimes = []
      let downAt = 0
      box.addEventListener('keydown', () => (downAt = performance.now()), true)
      box.addEventListener('input', () => requestAnimationFrame(() => window.__keyTimes.push(performance.now() - downAt)))
    })
    await page.keyboard.type(TEXT, { delay: 40 })
    const quietBefore = await read()
    await page.waitForTimeout(4000)
    const before = await read()
    await page.evaluate(() => (window.__keyTimes = []))
    await page.keyboard.type(TEXT, { delay: 40 })
    await page.waitForTimeout(200)
    const after = await read()
    const per = (name) => {
      const quiet = (before[name] - quietBefore[name]) / (before.Timestamp - quietBefore.Timestamp)
      return ((after[name] - before[name] - quiet * (after.Timestamp - before.Timestamp)) * 1000) / TEXT.length
    }
    return { shown: median(await page.evaluate(() => window.__keyTimes)), task: per('TaskDuration'), script: per('ScriptDuration'), style: per('RecalcStyleDuration'), layout: per('LayoutDuration') }
  } finally {
    await app.close().catch(() => {})
  }
}

const got = new Map(targets.map((t) => [t, []]))
for (let round = 1; round <= Number(rounds); round++) {
  // Turned round every other time, so that no build is always the one after another.
  for (const target of round % 2 ? targets : [...targets].reverse()) {
    const one = await once(resolve(target))
    got.get(target).push(one)
    console.log(`round ${round} ${basename(dirname(dirname(resolve(target))))}: ${Object.entries(one).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}`)
  }
}
console.log('\n| Build | works per key ms (range) | script | style | layout | until shown |\n| --- | ---: | ---: | ---: | ---: | ---: |')
for (const [target, all] of got) {
  const mid = (k) => median(all.map((o) => o[k])).toFixed(2)
  const tasks = all.map((o) => o.task)
  console.log(`| ${basename(dirname(dirname(resolve(target))))} | ${mid('task')} (${Math.min(...tasks).toFixed(2)}–${Math.max(...tasks).toFixed(2)}) | ${mid('script')} | ${mid('style')} | ${mid('layout')} | ${mid('shown')} |`)
}
