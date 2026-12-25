// A trial, not to be merged: the agents' own terminal screens and a long colored log, with the contrast kept and not.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { captureWindow } from './captureWindow.mjs'
import { standInModels } from './standInModels.mjs'
import { tempFolder } from './testData.mjs'
const out = resolve('shots'); mkdirSync(out, { recursive: true })
const appDir = resolve(import.meta.dirname, '..'), home = homedir()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const assets = join(appDir, 'out/renderer/assets')
const files = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => join(assets, f)).filter((f) => /\? ?7 ?: ?4\.5/.test(readFileSync(f, 'utf8')))
const whole = files.map((f) => readFileSync(f, 'utf8'))
if (!files.length) throw Error('the ratio is not in the build')
const keep = (on) => files.forEach((f, i) => writeFileSync(f, on ? whole[i] : whole[i].replace(/\? ?7 ?: ?4\.5/g, '? 7 : 1')))
const models = await standInModels()
delete process.env.CLAUDE_CONFIG_DIR; process.env.CODEX_HOME = join(home, '.codex')
mkdirSync(join(home, '.claude'), { recursive: true }); mkdirSync(join(home, '.codex'), { recursive: true })
writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }))
const work = join(home, 'my-app'); mkdirSync(work, { recursive: true })
const app$ = async (theme, use) => {
  const userData = tempFolder()
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme, projects: { [work.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }, [work]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }))
  writeFileSync(join(home, '.codex/config.toml'), `model_provider = "standin"\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${models.url}/v1"\nwire_api = "responses"\nexperimental_bearer_token = "stand-in"\n[projects.'${work}']\ntrust_level = "trusted"\n`)
  writeFileSync(join(userData, 'state.json'), JSON.stringify({ version: 2, chosenPermissions: true, sessions: [{ id: 's_1', vendor: 'shell', cwd: work, title: 'Shell', createdAt: 1 }],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_1' } }], activeWorkbenchId: 'wb', settings: { theme } }))
  const app = await electron.launch({ executablePath: electronPath, args: [appDir, '--no-sandbox'], env: { ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', DO_NOT_TRACK: '1' } })
  try { const page = await app.firstWindow(); await page.locator('.pane .xterm').first().waitFor(); await sleep(3000); await page.locator('.pane .xterm').first().click(); await use(page, app) } finally { await app.close().catch(() => {}) }
}
writeFileSync(join(work, 'log.mjs'), `let s='';for(let i=0;i<60000;i++){s+='\\x1b[90m'+i+'\\x1b[0m \\x1b['+(30+i%8)+'mword\\x1b[0m \\x1b['+(90+i%8)+'mbright\\x1b[0m \\x1b[38;5;'+(i%256)+'mpalette\\x1b[0m \\x1b[38;2;'+(i%256)+';'+(i*7%256)+';'+(i*13%256)+'mtrue color\\x1b[0m \\x1b[4'+(i%8)+';3'+((i+3)%8)+'mon a color\\x1b[0m\\n';if(i%200===199){process.stdout.write(s);s=''}}console.log('END-OF-'+'LOG')`)
const show = async (page, app, line, name) => {
  await page.keyboard.type(line); await page.keyboard.press('Enter'); await sleep(12000)
  await page.keyboard.type('Tell me what is here'); await sleep(800); await page.keyboard.press('Enter'); await sleep(6000)
  await captureWindow(app, join(out, name + '-1.png'))
  await page.keyboard.type('/'); await sleep(2500); await captureWindow(app, join(out, name + '-2.png'))
}
for (const on of [false, true, false, true, false, true, false, true]) {
  keep(on)
  await app$('dark', async (page) => {
    await page.keyboard.type('codex'); await page.keyboard.press('Enter'); await sleep(10000)
    await page.keyboard.type('Tell me what is here'); await sleep(800); await page.keyboard.press('Enter'); await sleep(6000)
    const line = await page.evaluate(() => { const row = [...document.querySelectorAll('.pane .xterm-rows > div')].filter((r) => /my-app.*Tell me/.test(r.textContent)).pop(); return row ? [...row.querySelectorAll('span')].filter((s) => s.textContent.trim()).map((s) => s.textContent.trim() + ' = ' + getComputedStyle(s).color) : ['no line'] })
    console.log('RESULT color', on ? 'after ' : 'before', JSON.stringify(line))
  }).catch((e) => console.log('STOP', e.message.split('\n')[0]))
}
const times = { before: [], after: [] }
for (let round = 0; round < 0; round++) for (const on of round % 2 ? [true, false] : [false, true]) {
  keep(on)
  await app$('light', async (page) => {
    const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable')
    const spent = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter((m) => /^(ScriptDuration|TaskDuration)$/.test(m.name)).map((m) => [m.name, m.value]))
    const was = await spent(), from = Date.now()
    await page.keyboard.type('node log.mjs'); await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.pane .xterm-rows')?.textContent.includes('END-OF-LOG'), null, { timeout: 120000 })
    await sleep(500); const now = await spent()
    times[on ? 'after' : 'before'].push({ s: (Date.now() - from) / 1000, script: now.ScriptDuration - was.ScriptDuration, busy: now.TaskDuration - was.TaskDuration })
  })
}
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1].toFixed(2)
if (times.before.length) for (const [k, v] of Object.entries(times)) console.log(`RESULT ${k}: to the end ${mid(v.map((t) => t.s))} s, script ${mid(v.map((t) => t.script))} s, busy ${mid(v.map((t) => t.busy))} s | ${JSON.stringify(v.map((t) => [t.s.toFixed(1), t.busy.toFixed(2)]))}`)
models.close(); process.exit(0)
