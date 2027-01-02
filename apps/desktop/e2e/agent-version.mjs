// Does the newest Claude Code or Codex, or an older one people still have, work in a published Oyakata? The maker's own installer and the released
// app, on one of GitHub's fresh machines (.github/workflows/agent-versions.yml). No one is signed in: the
// agent's settings name a stand-in for the model service on this computer (standInModels.mjs).
// Each step is told by itself, and the ones after a failed one still run where they can.
//   AGENT=claude|codex  CHECK_ROOT=<a folder for pictures and data>  APP_EXE=<the installed app>
//   AGENT_VERSION=<an older version>  also looks whether the app offers the newer one, and updates with it
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { agent, enter, home, newSession, outside, root, shots, terminal, until, vendor, windows, withApp, worksOutside } from './installedWalk.mjs'
import { standInModels } from './standInModels.mjs'

const summary = (line) => { console.log(line); if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n') }
const older = process.env.AGENT_VERSION
if (!worksOutside(older)) {
  console.log('::error::The installer of ' + vendor.label + ' does not work: its maker\'s server, or a change in how it is installed.')
  process.exit(2)
}
const versionNow = () => /\d+\.\d+\.\d+\S*/.exec(outside((windows ? '$env:PATH += ";$HOME\\.local\\bin"; ' : 'PATH="$HOME/.local/bin:$PATH" ') + vendor.command + ' --version').stdout ?? '')?.[0] ?? '(version not told)'
const version = versionNow()
assert(!older || version === older, 'Another version was installed: ' + version)

const models = await standInModels()
const put = (parts, content) => { mkdirSync(join(home, parts[0]), { recursive: true }); writeFileSync(join(home, ...parts), content) }
if (agent === 'claude') {
  put(['.claude', 'settings.json'], JSON.stringify({ env: { ANTHROPIC_BASE_URL: models.url, ANTHROPIC_AUTH_TOKEN: 'stand-in',
    // An older one would bring itself up to date while it is being looked at.
    ...(older ? { DISABLE_AUTOUPDATER: '1' } : {}) } }))
  const file = join(home, '.claude.json')
  writeFileSync(file, JSON.stringify({ ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}), hasCompletedOnboarding: true, theme: 'dark' }))
} else {
  put(['.codex', 'auth.json'], JSON.stringify({ OPENAI_API_KEY: 'stand-in-key' }))
  put(['.codex', 'config.toml'], `model_provider = "standin"

[model_providers.standin]
name = "Stand-in"
base_url = "${models.url}/v1"
wire_api = "responses"
experimental_bearer_token = "stand-in"
`)
}

const failed = []
let pictures = 0
async function step(page, name, run) {
  try {
    await run()
    console.log('ok ' + name)
  } catch (error) {
    failed.push(name)
    console.log('::error::' + name + ': ' + String(error?.message ?? error).split('\n')[0].slice(0, 300))
  }
  await page.screenshot({ path: join(shots, String(++pictures).padStart(2, '0') + '-' + name.replace(/\W+/g, '-') + '.png') }).catch(() => {})
}
const sent = (message) => models.requests.filter((one) => one.agent === agent && one.texts?.includes(message)).at(-1)
const pane = (page) => page.locator('.pane .chat:visible').last()
const stop = (page) => pane(page).getByRole('button', { name: 'Stop', exact: true })
async function say(page, message) {
  const box = pane(page).locator('.composer-box textarea')
  await box.waitFor()
  await box.fill(message)
  await box.press('Enter')
}
const heard = async (page, message, seconds = 60) => assert(await until(() => pane(page).getByText('Heard: ' + message, { exact: true }).last().isVisible(), seconds), sent(message) ? 'The answer is not shown' : 'The message did not reach the model')
async function start(page, message, how) {
  await newSession(page)
  await page.locator('.new-page .pick-item.more[role=radio]').first().click()
  await wait(1200)
  await page.locator('.new-page textarea').fill(message)
  await page.locator('.new-page').getByRole('button', { name: how }).first().click()
  // The app's own question about the folder.
  for (let i = 0; i < 2; i++) {
    const trust = page.locator('.folder-trust button.primary:visible').first()
    if (await until(() => trust.isVisible(), 4)) await trust.click()
  }
}
/** Has the agent ask to run a command, and says yes. */
async function allow(page, command) {
  await say(page, 'ask: ' + command)
  const card = page.locator('.composer .approval')
  const yes = card.getByRole('button', { name: /^(Yes|Allow)/ }).first()
  assert(await until(() => yes.isVisible(), 40), 'No permission was asked for')
  await yes.click()
}

/** What the agents ask in a terminal the first time, answered as someone who wants to go on. */
const QUESTIONS = [
  [/Trust this folder\?|Do you trust|Quick safety check/, /(❯|›|>)\s*(\d\. )?(Yes|Trust and continue)/],
  [/Set up the Codex agent sandbox/, /(❯|›|>)\s*(\d\. )?Use non-admin sandbox/],
]
async function answerQuestions(page) {
  const text = await terminal(page)
  const [, wanted] = QUESTIONS.find(([question]) => question.test(text)) ?? []
  if (!wanted) return
  await page.locator('.xterm:visible').last().click()
  await page.keyboard.press(wanted.test(text) ? 'Enter' : 'ArrowDown')
  await wait(1500)
}

await withApp('chat', async (page) => {
  await step(page, 'start a chat', async () => {
    await start(page, 'Paint the boat blue', /^Start chat/)
    await heard(page, 'Paint the boat blue')
  })
  await step(page, 'send a message', async () => {
    await say(page, 'Paint the mast red')
    await heard(page, 'Paint the mast red')
  })
  await step(page, 'answer a permission', async () => {
    const before = models.requests.length
    await allow(page, 'mkdir example-made')
    assert(await until(() => models.requests.slice(before).some((one) => one.agent === agent && one.result), 40), 'The command did not run after Yes')
    const state = JSON.parse(readFileSync(join(root, 'data', 'state.json'), 'utf8'))
    assert(state.sessions.some((one) => one.cwd && existsSync(join(one.cwd, 'example-made'))), 'The command did not do its work')
  })
  await step(page, 'switch the model', async () => {
    const used = models.requests.filter((one) => one.agent === agent && one.texts?.includes('Paint the mast red')).at(-1)?.body.model
    await page.locator('.pane .model-chip:visible').last().click()
    const rows = page.locator('.options-menu .menu-scroll .menu-item')
    assert(await until(async () => await rows.count() > 2, 30), 'No models are listed')
    console.log('Models: ' + (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).join(' | '))
    // The models follow the default, which is the first row; one running that no list names is added last.
    const other = await until(async () => {
      for (let i = await rows.count() - 1; i > 0; i--) if (await rows.nth(i).getAttribute('aria-checked') !== 'true') return rows.nth(i)
    })
    await other.click()
    await wait(3000)
    await say(page, 'Paint the oars black')
    await heard(page, 'Paint the oars black')
    const now = sent('Paint the oars black').body.model
    console.log('Model: ' + used + ', then ' + now)
    assert(now && now !== used, 'The model did not change')
  })
  await step(page, 'stop a turn', async () => {
    await allow(page, windows ? 'ping -n 90 127.0.0.1' : 'sleep 90')
    assert(await until(() => stop(page).isVisible(), 20), 'There is no Stop while a command runs')
    await wait(3000)
    await stop(page).click()
    assert(await until(async () => !await stop(page).isVisible(), 20), 'The turn did not stop')
    // The first message after it can go to the model together with what became of the command.
    await say(page, 'Paint the deck green')
    assert(await until(() => models.requests.some((one) => one.agent === agent && JSON.stringify(one.body).includes('Paint the deck green')), 60), 'The message after it did not reach the model')
    assert(await until(async () => !await stop(page).isVisible(), 30), 'The turn after it did not end')
    await say(page, 'Paint the hull white')
    await heard(page, 'Paint the hull white')
  })
})
await withApp('opened-again', async (page) => {
  await step(page, 'go on after opening Oyakata again', async () => {
    await say(page, 'Name the boat')
    await heard(page, 'Name the boat')
    assert(JSON.stringify(sent('Name the boat').body).includes('Paint the boat blue'), 'What was said before is not known')
  })
  await step(page, 'start in a terminal', async () => {
    await start(page, 'Raise the sail', /Start in the terminal/)
    const reached = await until(async () => { await answerQuestions(page); return sent('Raise the sail') }, 90)
    console.log(await terminal(page))
    assert(reached, 'The message did not reach the model')
    assert(await until(async () => (await terminal(page)).includes('Heard: Raise the sail'), 30), 'The answer is not shown')
  })
  if (older) await step(page, 'update from the New session page', async () => {
    await newSession(page)
    const offer = page.locator('.new-page button').filter({ hasText: /^Update$/ }).first()
    assert(await until(() => offer.isVisible(), 40), 'No newer version is offered')
    await page.screenshot({ path: join(shots, 'offer.png') })
    await offer.click()
    await enter(page, 'update')
    assert(await until(() => versionNow() !== older, 180), 'It is still the older version')
    console.log('Updated to ' + versionNow())
  })
})
models.close()
summary(`${vendor.label} ${version} with Oyakata ${process.env.VERSION ?? ''} on ${process.platform}: ${failed.length ? 'FAILED at ' + failed.join(', ') : 'works'}`)
process.exit(failed.length ? 1 : 0)
