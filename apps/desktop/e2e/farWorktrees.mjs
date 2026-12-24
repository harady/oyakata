// The part of far-folder.e2e.mjs about worktrees on another machine: a session starts in one that
// is there already, and in one made there for it, which goes with the session.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { questionsOf } from './dialogs.mjs'

/**
 * `repository`: its folder there, with a worktree of the branch `fix` at `tree`. `place`: a folder there, as the app names it.
 * `pick`: chooses the repository's folder on the New session page. `exists`, `write` and `branches` look at that machine.
 * `link`: makes a link (on Windows a junction) to a folder there, at a path. `takeAway`: has git there remove a worktree. `cut`: has it out of reach from then on, until what it gives is called.
 */
export async function checkWorktreesThere(page, check, until, { userData, repository, tree, place, pick, exists, write, branches, link, takeAway, cut, shot }) {
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
  const draft = page.locator('.new-page')
  const chip = draft.locator('.worktree-chip')
  const openNew = async () => {
    await page.getByRole('button', { name: 'New session', exact: true }).click()
    await draft.waitFor()
    await pick(draft)
    await until(() => chip.isEnabled(), 60_000)
    await chip.click()
  }
  const startAgent = async () => {
    await draft.getByRole('radio', { name: /^Claude/ }).click()
    await draft.getByRole('button', { name: /^Start in the terminal/ }).click()
  }
  const startShell = async () => {
    await draft.getByRole('radio', { name: /^Shell/ }).click()
    await draft.locator('button.start').click()
  }

  await openNew()
  const entries = async () => (await page.locator('.options-menu [role^="menuitem"]').allInnerTexts()).map((text) => text.split('\n')[0].replace(/^\d+\s*/, ''))
  check('the worktrees of a repository there are offered, and a new one', await until(async () => (await entries()).join() === 'None,New worktree,the fix', 30_000), (await entries()).join())
  await shot('worktrees')
  await page.locator('.options-menu [role^="menuitem"]', { hasText: 'the fix' }).click()
  check('one that is there is chosen', await until(async () => /the fix/.test(await chip.innerText())), await draft.innerText())
  // An agent's pane says where it works; a shell's does not.
  await startAgent()
  const inTree = () => saved().sessions.find((s) => !s.draft && s.cwd === place(tree))
  check('the session starts in it, and never deletes it', await until(() => {
    const kept = inTree()?.existingWorktree
    return kept?.root === place(repository) && kept.path === place(tree) && kept.branch === 'fix'
  }, 60_000), JSON.stringify(inTree()))
  const location = page.locator('.pane .pane-location')
  check('its pane names the worktree and the branch', await until(async () => /Worktree the fix/.test(await location.innerText()) && (await location.locator('.loc-branch').innerText()).trim() === 'fix', 30_000), await location.innerText())
  const machine = decodeURIComponent(/^\w+:\/\/([^/]+)/.exec(place(repository))[1])
  check('and the machine they are on', (await location.locator('.loc-machine').innerText()) === machine, await location.innerText())
  await shot('in-worktree')

  // One made there for the session, after the person says that they trust the repository.
  const made = (name) => ({ path: `${repository}/.claude/worktrees/${name}`, session: () => saved().sessions.find((s) => !s.draft && s.worktree?.branch === `worktree-${name}`) })
  const makeOne = async (name) => {
    await openNew()
    await page.locator('.options-menu [role^="menuitem"]', { hasText: 'New worktree' }).click()
    const field = page.getByRole('textbox', { name: 'Worktree name' })
    await field.fill(name)
    check('it starts from a branch of that repository', await until(async () => (await page.locator('.wc-branches').innerText()).includes('fix')), await page.locator('.wc-branches').innerText())
    check('or it is made on a branch or a pull request', (await page.locator('.wc-mode').getByRole('radio').allInnerTexts()).join() === 'New branch,Existing branch,Pull request', await page.locator('.wc-mode').innerText())
    if (name === 'try-it') await shot('new-worktree')
    await page.keyboard.press('Escape')
    await startShell()
  }
  const first = made('try-it')
  await makeOne('try-it')
  const trust = draft.getByRole('button', { name: 'Trust this folder' })
  check('it is asked first whether the repository is trusted', (await until(() => trust.isVisible(), 30_000)) && !exists(first.path), await draft.innerText().catch(() => ''))
  await shot('trust')
  // What the repository asks for in a new worktree, and before one is deleted.
  write(`${repository}/oyakata.yaml`, 'scripts: { setup: "echo ready > set-up.txt", archive: "echo bye > ../said.txt" }')
  await trust.click()
  check('the session starts in a worktree made there', await until(() => first.session()?.cwd === place(first.path) && first.session().worktree.root === place(repository), 120_000), JSON.stringify(saved().sessions.map((s) => [s.cwd, s.worktree])))
  check('with its folder and branch', exists(first.path) && branches().includes('worktree-try-it'), branches().join())

  const bar = page.locator('.pane').getByRole('button', { name: 'Run it', exact: true })
  check('the setup command of the repository there is asked about first', (await until(() => bar.isVisible(), 60_000)) && !exists(`${first.path}/set-up.txt`), await page.locator('.pane').first().innerText())
  await shot('setup')
  await bar.click()
  check('and runs in the worktree there', await until(() => exists(`${first.path}/set-up.txt`), 60_000))
  // Its terminal goes once it has succeeded: until then it works in the worktree too. Looked for on the
  // screen as well: a command that is quick may be done before the app has saved that there is one.
  const alone = (name) => until(async () => (await page.locator('.sidebar .session', { hasText: `Setup: worktree-${name}` }).count()) === 0 && saved().sessions.filter((s) => !s.draft && s.cwd === place(made(name).path)).length === 1, 60_000)
  check('its terminal goes when it is done', await alone('try-it'), JSON.stringify(saved().sessions.map((s) => [s.title, s.cwd])))

  // Taken away there outside the app, once nothing runs in it.
  const row = page.locator(`.sidebar .session[data-session-id="${first.session().id}"]`)
  await row.click({ position: { x: 30, y: 12 } })
  const pane = page.locator('.pane').first()
  await until(async () => {
    await pane.locator('.xterm').click()
    await page.keyboard.type('exit')
    await page.keyboard.press('Enter')
    return until(async () => (await row.innerText()).includes('Exited'), 5000)
  }, 60_000)
  check('git there removes it', await until(() => takeAway(first.path) || !exists(first.path), 30_000))
  await pane.getByRole('button', { name: 'Restart', exact: true }).first().click()
  check('its session does not start without it, and its pane says why', await until(() => pane.locator('.pane-gone').isVisible(), 60_000), await pane.innerText())
  await shot('gone')
  await pane.getByRole('button', { name: 'Recreate it' }).click()
  check('it is made again there, with its setup command', await until(() => exists(`${first.path}/a.txt`) && exists(`${first.path}/set-up.txt`), 90_000), await pane.innerText())
  check('and the session starts in it', await until(async () => !(await pane.locator('.pane-gone').isVisible()) && !/Exited|Worktree gone/.test(await row.innerText()), 60_000), await row.innerText())
  await alone('try-it')

  // What the page asked since the last removal began; it says yes by itself, unless told not to.
  const questions = questionsOf(page)
  const asked = async () => (await questions.asked()).join(' | ')
  const remove = async (session) => {
    await questions.clear()
    await page.locator(`.sidebar .session[data-session-id="${session.id}"]`).click({ button: 'right' })
    await page.locator('.menu-item', { hasText: 'Remove…' }).click()
  }
  write(`${first.path}/note.txt`)
  await questions.sayNoTo('note.txt')
  await remove(first.session())
  check('removing the session asks about what is not committed there, and a no keeps it', (await until(async () => /note\.txt/.test(await asked()), 60_000)) && !!first.session() && exists(`${first.path}/note.txt`), await asked())
  await questions.sayNoTo(null)
  // A link in it to the other worktree, which holds a file of its own.
  write(`${tree}/kept.txt`)
  link(tree, `${first.path}/way-out`)
  check('a link in it leads to another folder', exists(`${first.path}/way-out/kept.txt`))
  await remove(first.session())
  const command = page.getByRole('button', { name: 'Run it', exact: true })
  check('the archive command is asked about too', await until(() => command.isVisible(), 60_000), await asked())
  await shot('archive')
  await command.click()
  check('a yes deletes the worktree there, and its branch', (await until(() => !first.session(), 90_000)) && (await until(() => !exists(first.path))) && !branches().includes('worktree-try-it'), `${await asked()} ${branches().join()}`)
  check('after the command ran in it', exists(`${repository}/.claude/worktrees/said.txt`))
  check('and nothing of the one that was there, which a link in it led to', exists(`${tree}/kept.txt`) && exists(`${tree}/a.txt`) && branches().includes('fix'), branches().join())

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.locator('.modal.settings')
  await settings.locator('.settings-nav button', { hasText: 'New sessions' }).click()
  const where = settings.locator('.setting', { has: page.locator('.worktree-location') })
  check('the settings say that worktrees there go in the repository, not in the folder chosen for this computer', /elsewhere[\s\S]*For folders over SSH.*inside the repository/.test(await where.innerText()), await where.innerText())
  await where.scrollIntoViewIfNeeded()
  await shot('location')
  await page.keyboard.press('Escape')

  if (cut) {
    const second = made('kept-there')
    await makeOne('kept-there')
    check('a repository trusted once is not asked about again', await until(() => second.session()?.cwd === place(second.path), 120_000), await draft.innerText().catch(() => ''))
    check('nor a command allowed once', (await until(() => exists(`${second.path}/set-up.txt`), 60_000)) && (await alone('kept-there')), await page.locator('.pane').first().innerText())
    const restore = cut()
    await remove(second.session())
    check('out of reach, the session can go without the worktree, and where it stays is said', (await until(() => !second.session(), 90_000)) && (await questions.asked()).some((q) => q.includes(second.path) && /keep the worktree/.test(q)), await asked())
    restore()
    check('which is still there', exists(second.path) && branches().includes('worktree-kept-there'), branches().join())
  }
}
