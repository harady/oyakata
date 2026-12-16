// A tool call Claude Code's auto mode did not let run is not shown as failed, with the long text
// written to the agent: its row says it was blocked and why, on one line, and the whole text is
// there once the row is opened. A folded run counts it as blocked, not failed.
//
//   pnpm build && node e2e/chat-auto-mode-blocked.e2e.mjs
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const shots = resolve(appDir, '..', '..', '.scratch', 'e2e')
mkdirSync(shots, { recursive: true })
const userData = tempFolder('auto-mode-blocked-')
const config = join(userData, 'claude-config')
const work = join(userData, 'work')
const projects = join(config, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(work)
mkdirSync(projects, { recursive: true })

const reason = 'Pushes straight to main, and the user asked for a pull request so that someone else can read the change before it lands'
const toAgent = "If you have other tasks that don't depend on this action, continue working on those. IMPORTANT: If another way does not do what was denied, take it."
const denied = (why) => `Permission for this action was denied by the Claude Code auto mode classifier. Reason: ${why}. ${toAgent}`
const lines = []
const line = (o) => lines.push(JSON.stringify(o))
const reply = (id, text) => line({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } })
const call = (id, command, result, error) => {
  line({ type: 'assistant', uuid: `a-${id}`, message: { content: [{ type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: { command } }] } })
  line({ type: 'user', uuid: `r-${id}`, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${id}`, content: result, ...(error ? { is_error: true } : {}) }] } })
}
line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Publish the change' } })
call('push', 'git push origin HEAD:main --follow-tags --set-upstream --progress --verbose', denied(reason), true)
reply('t1', 'That was blocked. Trying the rest.')
call('clean', 'rm -r build', denied('Blocked by classifier'), true)
call('test', 'pnpm test', 'exit 1', true)
call('list', 'ls', 'README.md')
reply('t2', 'One more.')
call('later', 'curl -X POST http://localhost/deploy', 'claude-sonnet-5-5 is temporarily unavailable (overloaded), so auto mode cannot determine the safety of Bash right now. Wait a moment and then try this action again.', true)
const id = randomUUID()
writeFileSync(join(projects, `${id}.jsonl`), lines.join('\n') + '\n')

// A chat-only session's Claude Code: a stand-in that says nothing.
const script = join(userData, 'stand-in.mjs')
writeFileSync(script, `if (process.argv.includes('--version')) { console.log('2.1.348 (Claude Code)'); process.exit(0) }
process.stdin.resume()
`)
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2, chosenPermissions: true, activeWorkbenchId: 'wb',
  workbenches: [{ id: 'wb', name: 'Bench', layout: { kind: 'pane', id: 'p', sessionId: 's' } }],
  sessions: [{ id: 's', vendor: 'claude', cwd: work, title: 'Publish', createdAt: 1, view: 'chat', chatOnly: true, vendorSessionId: id, launch: { permission: 'default' }, chosenPermission: 'default' }],
  settings: { commands: { claude: "node '" + script + "'" } },
}))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}

for (const language of ['en', 'ja']) {
  const app = await electron.launch({ executablePath: electronPath, args: [appDir], env: {
    ...process.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: language,
    OYAKATA_CLI_URL: '', OYAKATA_SESSION_ID: '', CLAUDE_CONFIG_DIR: config,
  } })
  try {
    const page = await app.firstWindow()
    const chat = page.locator('.pane .chat-list, .pane .chat').first()
    const alone = chat.locator('.chat-tool', { hasText: 'git push' })
    await alone.waitFor({ timeout: 20_000 })
    const said = alone.locator('.tool-stopped')
    const wait = { en: `Blocked by auto mode: ${reason}`, ja: `auto モードがブロックしました：${reason}` }[language]
    check(`${language}: a blocked call says so, and why`, (await said.innerText()) === wait, await said.innerText())
    check(`${language}: its mark is not the failed one`, (await alone.locator('.tool-icon').innerText()) === '⊘' && !(await alone.getAttribute('class')).includes('error'))
    check(`${language}: the words for the agent stay folded`, !(await alone.innerText()).includes('IMPORTANT'))
    const lone = await said.evaluate((el) => ({ height: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).fontSize) * 2, below: el.getBoundingClientRect().top >= el.parentElement.querySelector('.tool-name').getBoundingClientRect().bottom - 1 }))
    check(`${language}: on one line of its own, under the call`, lone.height < lone.line && lone.below, JSON.stringify(lone))

    const run = chat.locator('.chat-tool-run')
    const sentence = (await run.locator('> summary').innerText()).replace(/\s+/g, ' ')
    check(`${language}: a run counts blocked and failed calls apart`, (language === 'en' ? /1 failed · 1 blocked/ : /1 件失敗 · 1 件ブロック/).test(sentence), sentence)
    await run.locator('> summary').click()
    const plain = run.locator('.chat-tool', { hasText: 'rm -r build' }).locator('.tool-stopped')
    check(`${language}: words that give no reason are left out`, (await plain.innerText()) === { en: 'Blocked by auto mode', ja: 'auto モードがブロックしました' }[language], await plain.innerText())
    const color = (text) => run.locator('.tool-run-calls .chat-tool', { hasText: text }).locator('.tool-icon').evaluate((el) => getComputedStyle(el).color)
    const colors = [await color('rm -r build'), await color('pnpm test'), await color('ls')]
    check(`${language}: each call in the run keeps the color of its own mark`, new Set(colors).size === 3, colors.join(' '))
    const unchecked = chat.locator('.chat-tool', { hasText: 'localhost/deploy' }).locator('.tool-stopped')
    check(`${language}: a call with no verdict says it was not run`, (await unchecked.innerText()) === { en: "Not run · auto mode's check had no usable answer", ja: '実行していません · auto モードの確認で判定できませんでした' }[language], await unchecked.innerText())
    await captureWindow(app, join(shots, `chat-auto-mode-blocked-${language}.png`))
    await alone.locator('summary').click()
    check(`${language}: opened, the row has the whole text`, (await alone.locator('.tool-result').innerText()).includes('IMPORTANT'))
  } finally {
    await closeApp(app)
  }
}
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
