// End-to-end check of the items a person keeps themselves on the items' page: one added with a title
// alone, one that comes after another, one marked done; and a session started from an item of theirs
// is told how to mark it done, may do so, and the person is told of it in Your turn.
//
//   pnpm build && node e2e/item-add.e2e.mjs
//
// The agent is a stand-in for Claude Code that says where the app's command answers and writes down
// what is typed to it.

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeApp, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(appDir, '../..', '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const userData = tempFolder()
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const folder = (name) => {
  const path = join(userData, name)
  mkdirSync(path)
  return path
}
const [site, notes, recent] = ['site', 'notes', 'recent'].map(folder)
mkdirSync(join(userData, 'claude-home'))

const typed = join(userData, 'typed.txt')
const agent = join(userData, 'stand-in-claude.mjs')
writeFileSync(
  agent,
  `import { appendFileSync, writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
if (args[0] === 'auth' || args.includes('--version')) {
  console.log(args[0] === 'auth' ? '{"loggedIn":true}' : '2.1.0 (Claude Code)')
  process.exit(0)
}
if (process.env.OYAKATA_CLI_URL) writeFileSync(${JSON.stringify(userData)} + '/where-' + process.env.OYAKATA_SESSION_ID + '.json', process.env.OYAKATA_CLI_URL)
process.stdout.write('stand-in agent ready\\r\\n> ')
process.stdin.setRawMode?.(true)
process.stdin.on('data', (d) => appendFileSync(${JSON.stringify(typed)}, d))
`,
)
const session = (id, title, cwd, createdAt) => ({ id, vendor: 'claude', cwd, title, createdAt, view: 'terminal', launch: { permission: 'bypassPermissions' }, chosenPermission: 'bypassPermissions' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    chosenPermissions: true,
    sessions: [session('s_lead', 'Release lead', recent, 3), session('s_site', 'Site work', site, 1), session('s_notes', 'Notes work', notes, 2)],
    workbenches: [{ id: 'wb', name: 'Main', layout: { kind: 'pane', id: 'p', sessionId: 's_lead', tabs: ['s_lead'] } }],
    activeWorkbenchId: 'wb',
    settings: { commands: { claude: `node '${agent}'` } },
  }),
)

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const until = async (fn, timeout = 10_000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true
  return false
}
const item = (n) => JSON.parse(readFileSync(join(userData, 'items.json'), 'utf8')).items.find((i) => i.n === n)
const sessions = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions
const started = () => sessions().filter((s) => !s.draft && !['s_lead', 's_site', 's_notes'].includes(s.id))

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && !k.startsWith('CLAUDE_CODE_') && !k.startsWith('OYAKATA_')))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: process.env.OYAKATA_LANGUAGE ?? 'en', CLAUDE_CONFIG_DIR: join(userData, 'claude-home') },
})
const shot = async (name) => {
  const b64 = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents
    wc.invalidate()
    await new Promise((r) => setTimeout(r, 400))
    return (await wc.capturePage()).toPNG().toString('base64')
  })
  writeFileSync(join(shotsDir, name), Buffer.from(b64, 'base64'))
}

try {
  const page = await app.firstWindow()
  await page.waitForSelector('.pane .xterm')
  const where = join(userData, 'where-s_lead.json')
  check('the session that keeps the items is running', await until(() => existsSync(where), 20_000))
  const oyakata = async (id, ...args) => (await fetch(readFileSync(join(userData, `where-${id}.json`), 'utf8'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: id, args, cwd: recent }) })).json()

  const items = page.locator('.items-page')
  const openItems = () => page.locator('.sidebar .side-nav', { hasText: 'Items' }).click()
  const row = (title) => items.locator('.items-row', { has: page.locator('.items-title', { hasText: title }) })
  const group = (name) => items.locator('.items-group', { has: page.locator('summary', { hasText: name }) })
  const form = items.locator('.items-add')
  const add = items.getByRole('button', { name: 'Add item' })
  const titleBox = form.getByRole('textbox', { name: 'Title' })
  const openRow = async (title) => {
    await openItems()
    if ((await row(title).locator('.items-pick').getAttribute('aria-expanded')) !== 'true') await row(title).locator('.items-pick').click()
    return row(title)
  }

  await openItems()
  await items.getByRole('radio', { name: /^Items/ }).click()
  await add.click()
  check('the keyboard goes to the title', await titleBox.evaluate((el) => el === document.activeElement))
  check('with no other item there is nothing to come after', (await form.locator('select').count()) === 0)
  check('nothing is added without a title', await form.getByRole('button', { name: 'Add', exact: true }).isDisabled())
  await titleBox.fill('Release 1.2')
  await titleBox.press('Enter')
  check('a title alone adds an item, the person’s own and planned', await until(() => existsSync(join(userData, 'items.json')) && item(1)?.owner === 'person' && item(1).state === 'planned'), JSON.stringify(existsSync(join(userData, 'items.json')) && item(1)))
  check('the form closes, and the new item is in view with the keyboard on it', await until(async () => (await form.count()) === 0 && (await row('Release 1.2').isVisible()) && (await row('Release 1.2').locator('.items-pick').evaluate((el) => el === document.activeElement))))

  await group('Planned').locator('summary').click()
  await add.click()
  await titleBox.fill('Update the guide')
  await form.getByRole('textbox', { name: 'Details (optional)' }).fill('With new pictures')
  await form.getByRole('combobox', { name: 'Comes after' }).selectOption('1')
  await shot('item-add-form.png')
  // Another tab shown meanwhile takes the page away, not what was typed.
  await page.locator('.tab', { hasText: 'Release lead' }).first().click()
  await until(async () => (await items.count()) === 0)
  await openItems()
  check('what was typed is there after another tab', (await titleBox.inputValue()) === 'Update the guide' && (await form.getByRole('combobox').inputValue()) === '1')
  await form.getByRole('button', { name: 'Add', exact: true }).click()
  check('one can come after another', await until(() => item(2)?.after === 1 && item(2).goal === 'With new pictures'), JSON.stringify(item(2)))
  check('a folded group unfolds to show it, and its row says what it comes after', await until(async () => (await row('Update the guide').isVisible()) && (await row('Update the guide').locator('.items-said').innerText()) === 'After #1'))
  const first = await openRow('Release 1.2')
  check('the one before is not offered the one after it', (await first.getByRole('combobox', { name: 'Comes after' }).count()) === 0)

  // The same from an agent's command, and what it refuses.
  await oyakata('s_lead', 'item', 'add', 'Tell people', '--after', '2')
  check('an agent can say so too', item(3)?.after === 2, JSON.stringify(item(3)))
  const circle = await oyakata('s_lead', 'item', 'set', '3', '--after', '3')
  check('and is refused what cannot be', circle.ok === false && /cannot come after itself/.test(circle.message), circle.message)
  const guide = await openRow('Update the guide')
  const offered = await guide.getByRole('combobox', { name: 'Comes after' }).locator('option').allInnerTexts()
  check('no item is offered that would go round in a circle', offered.join('|') === 'None|#1 Release 1.2', offered.join('|'))
  await guide.getByRole('combobox', { name: 'Comes after' }).selectOption('')
  check('it can be taken away', await until(() => item(2).after === undefined && item(3).after === 2))
  await guide.getByRole('combobox', { name: 'Comes after' }).selectOption('1')
  await until(() => item(2).after === 1)
  await shot('item-add-after.png')

  // A session started from the person's own item can finish it.
  await (await openRow('Release 1.2')).getByRole('button', { name: 'Start session' }).click()
  const draft = page.locator('.new-page')
  const message = draft.locator('.composer-box textarea')
  const told = 'When this is done, mark the item done with: oyakata item done 1 --result "<what came of it>"'
  check('the first message says how to mark it done', await until(async () => (await message.inputValue()) === `Release 1.2\n\n${told}`), await message.inputValue().catch(() => 'no page'))
  await shot('item-add-start.png')
  await draft.locator('.composer-note[role="note"]').getByRole('button', { name: 'Do not link' }).click()
  check('not linked, it does not', await until(async () => (await message.inputValue()) === 'Release 1.2'), await message.inputValue())
  check('and the item is still the person’s', item(1).owner === 'person')
  await (await openRow('Release 1.2')).getByRole('button', { name: 'Start session' }).click()
  await until(async () => (await message.inputValue()).includes(told))
  await draft.getByRole('button', { name: /Start in the terminal/ }).click()
  check('started, the session has the item', await until(() => started().length === 1 && item(1).owner.session === started()[0].id), JSON.stringify(item(1).owner))
  const worker = started()[0].id
  check('it runs', await until(() => existsSync(join(userData, `where-${worker}.json`)), 20_000))
  const finished = await oyakata(worker, 'item', 'done', '1', '--result', 'Published')
  check('and can mark it done', finished.ok && item(1).state === 'done', finished.message)
  await openItems()
  check('what came after it says so no more', await until(async () => (await row('Update the guide').locator('.items-said').count()) === 0))
  await page.locator('.side-turn').click()
  check('Your turn tells the person', await page.locator('[role="dialog"] .turn-title', { hasText: 'Release 1.2' }).waitFor({ timeout: 10_000 }).then(() => true, () => false))
  await page.keyboard.press('Escape')

  // An open item's title and details can be corrected.
  const wrong = await openRow('Update the guide')
  const edit = wrong.getByRole('button', { name: 'Edit…' })
  const editor = wrong.getByRole('form', { name: 'Edit…' })
  await edit.click()
  check('while it is changed, the item’s own buttons are away', (await wrong.getByRole('button', { name: 'Cancel item' }).count()) === 0 && (await wrong.getByRole('button', { name: 'Mark as done' }).count()) === 0)
  await editor.getByRole('textbox', { name: 'Title' }).fill('not kept')
  await page.keyboard.press('Escape')
  check('Escape leaves it as it was, with the keyboard back on the button', await until(async () => (await editor.count()) === 0 && (await edit.evaluate((el) => el === document.activeElement))) && item(2).title === 'Update the guide')
  await edit.click()
  check('the form has what the item says', (await editor.getByRole('textbox', { name: 'Title' }).inputValue()) === 'Update the guide' && (await editor.getByRole('textbox', { name: 'Details (optional)' }).inputValue()) === 'With new pictures')
  await editor.getByRole('textbox', { name: 'Title' }).fill('Rewrite the guide')
  await editor.getByRole('textbox', { name: 'Details (optional)' }).fill('With newer pictures')
  await shot('item-edit.png')
  await editor.getByRole('button', { name: 'Save' }).click()
  check('the title and details are changed, under the same number', await until(() => item(2).title === 'Rewrite the guide' && item(2).goal === 'With newer pictures' && item(2).after === 1), JSON.stringify(item(2)))
  check('and its log says so', item(2).log.slice(-2).map((l) => l.what).join('|') === 'Renamed|Changed the goal')
  await shot('item-edited.png')

  await (await openRow('Rewrite the guide')).getByRole('button', { name: 'Mark as done' }).click()
  check('the person marks one done', await until(() => item(2).state === 'done' && item(2).log.at(-1).by === 'person'), JSON.stringify(item(2).log))
  check('which is no news to them', item(2).doneUnseen === undefined)

  await add.click()
  await titleBox.fill('x'.repeat(121))
  check('a title too long is said, not cut', (await form.locator('[role="alert"]').innerText()).includes('longer than 120') && await form.getByRole('button', { name: 'Add', exact: true }).isDisabled())
  await titleBox.press('Escape')
  check('Escape gives it up, with the keyboard back on the button', await until(async () => (await form.count()) === 0 && (await add.evaluate((el) => el === document.activeElement))) && item(4) === undefined)
  // What is being typed stays while the item changes under it: its agent moves it, another view is shown.
  const added = await oyakata(worker, 'item', 'add', 'Tidy the notes', '--goal', 'In one place')
  await until(() => item(4)?.title === 'Tidy the notes')
  const typing = await openRow('Tidy the notes')
  await typing.getByRole('button', { name: 'Edit…' }).click()
  await typing.getByRole('textbox', { name: 'Title' }).fill('Half-typed title')
  // The row is then found by the saved title, which is not the typed one.
  const inGroup = (name) => group(name).locator('.items-row', { has: page.locator('.items-title', { hasText: 'Tidy the notes' }) }).getByRole('textbox', { name: 'Title' })
  const value = (box) => box.inputValue({ timeout: 2_000 }).catch(() => null)
  const moved = await oyakata(worker, 'item', 'set', '4', '--active')
  check('moved to another group, the form keeps what is typed', await until(async () => (await value(inGroup('In progress'))) === 'Half-typed title'), added.message + ' / ' + moved.message)
  check('with the keyboard still in it', await until(() => inGroup('In progress').evaluate((el) => el === document.activeElement, null, { timeout: 2_000 }).catch(() => false), 5_000))
  await items.getByRole('radio', { name: /^Pull requests/ }).click()
  await items.getByRole('radio', { name: /^Items/ }).click()
  check('and it is there again after another view', (await value(inGroup('In progress'))) === 'Half-typed title')
  // Another window writes the details meanwhile; saving the title leaves them.
  await page.evaluate(() => window.oyakata.editItem(4, undefined, 'In two places'))
  await until(() => item(4).goal === 'In two places')
  await row('Tidy the notes').getByRole('button', { name: 'Save' }).click()
  check('saving leaves what was not typed in as it is now', await until(() => item(4).title === 'Half-typed title' && item(4).goal === 'In two places'), JSON.stringify([item(4).title, item(4).goal]))
  const saved = await openRow('Half-typed title')
  await saved.getByRole('button', { name: 'Edit…' }).click()
  check('once saved, nothing typed is left over', (await value(saved.getByRole('textbox', { name: 'Details (optional)' }))) === 'In two places')
  // Done while it is typed in: the words stay, to be copied, or saved once it is open again.
  await saved.getByRole('textbox', { name: 'Title' }).fill('Typed as it closed')
  const done = await oyakata(worker, 'item', 'done', '4')
  check('the agent closes it', await until(() => item(4).state === 'done'), done.message)
  const closed = row('Half-typed title')
  check('closed meanwhile, what is typed is not lost', await until(async () => (await value(closed.getByRole('textbox', { name: 'Title' }))) === 'Typed as it closed' && (await closed.getByRole('button', { name: 'Save' }).isDisabled())))
  await closed.getByRole('button', { name: 'Cancel', exact: true }).click()
  await closed.getByRole('button', { name: 'Open again' }).click()
  await until(() => item(4).state !== 'done')
  const again = await openRow('Half-typed title')
  await again.getByRole('button', { name: 'Edit…' }).click()
  check('canceled, nothing typed is left over', (await value(again.getByRole('textbox', { name: 'Title' }))) === 'Half-typed title')
} finally {
  await closeApp(app)
}
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
