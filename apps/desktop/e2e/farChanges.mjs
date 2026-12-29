// Sees that the Changes panel shows what changed in the folder of the session shown, which is on
// another machine, and stages, commits, pushes and makes a branch there. Used by the checks of each
// kind of machine.

import { execFileSync } from 'node:child_process'

/** What to run in an empty repository's folder, in any shell with git: a commit, a file changed after it, and a new one. */
const FILES = { 'a.txt': ['one\n', 'one\ntwo é\n'], 'new.txt': [null, 'new\n'] }

/**
 * Makes the folder a repository with changes, `write` a file in it, and `git` run there. `pushed`: an
 * empty repository made there for it to push to.
 */
export function changedRepository(write, git, pushed) {
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  if (pushed) {
    git('init', '-q', '--bare', pushed)
    git('remote', 'add', 'origin', pushed)
  }
  for (const [name, [before]] of Object.entries(FILES)) if (before !== null) write(name, before)
  git('add', 'a.txt')
  git('commit', '-qm', 'The first commit')
  for (const [name, [, now]] of Object.entries(FILES)) write(name, now)
}

export const gitIn = (folder) => (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })

/** `git`: what a command of git's prints there. */
export async function checkChangesThere(page, check, until, git, { shot = async () => {}, pushes = false } = {}) {
  const side = page.locator('.right-side')
  if (!(await side.isVisible())) await page.locator('.side-toggle').click()
  await side.getByRole('tab', { name: 'Changes' }).click()
  const group = side.getByRole('region', { name: 'Unstaged changes' })
  const text = () => side.innerText().catch(() => '')
  const row = (name) => group.locator('.changes-file-row').filter({ hasText: name })
  check('what changed there is listed', await until(async () => (await row('a.txt').count()) === 1 && (await row('new.txt').count()) === 1, 60_000), (await text()).slice(0, 800))
  await row('a.txt').click()
  check('a file’s diff opens', await until(async () => /two é/.test(await group.innerText()), 30_000), (await text()).slice(0, 800))
  check('it can be compared with a commit there', await until(async () => /The first commit/.test(await side.locator('.changes-review').allInnerTexts().then((all) => all.join('\n')))), (await text()).slice(0, 800))
  await shot('changes')
  const unstaged = side.getByRole('region', { name: 'Unstaged changes' })
  check('so are those not staged', await until(async () => /a\.txt/.test(await unstaged.innerText()), 30_000), (await text()).slice(0, 800))
  await side.getByRole('button', { name: 'Stage a.txt' }).click()
  check('a file is staged there', await until(() => git('diff', '--cached', '--name-only').trim() === 'a.txt', 30_000), (await text()).slice(0, 800))

  const offered = await side.getByRole('button', { name: /^(Open file|Publish to GitHub)/ }).allInnerTexts()
  check('opening a file here and publishing the folder are not offered', offered.length === 0, offered.join())
  const dialog = page.locator('.changes-publish-dialog')
  // Read as it is now: once it has closed, innerText() would wait for it to open again.
  const said = async () => (await dialog.allInnerTexts()).join()
  // The main button commits when a commit is the next step; no second Commit button is beside it then.
  await side.locator('[data-publish-next="commit"], [data-publish-action="commit"]').click()
  await dialog.getByLabel('Commit message').fill('Committed from here')
  await shot('commit')
  check('a draft by an agent is not offered', (await dialog.getByRole('button', { name: 'Generate with AI' }).count()) === 0)
  await dialog.getByRole('button', { name: 'Commit', exact: true }).click()
  const committed = () => git('log', '-1', '--format=%s').trim() === 'Committed from here'
  // Not asked where the check trusts every folder there too.
  const question = page.getByRole('alertdialog', { name: 'Trust this folder?' })
  await until(async () => (await question.count()) > 0 || committed(), 30_000)
  if (await question.count()) {
    await shot('trust')
    await question.getByRole('button', { name: 'Trust this folder' }).click()
  }
  check('it is committed there', await until(committed, 30_000), await said())
  check('and only what was staged', await until(async () => (await row('a.txt').count()) === 0 && (await row('new.txt').count()) === 1, 30_000), (await text()).slice(0, 800))
  if (pushes) {
    await side.locator('[data-publish-next="push"], [data-publish-action="push"]').click()
    await dialog.getByRole('button', { name: 'Push to origin' }).click()
    check('the branch is pushed from there', await until(() => git('ls-remote', 'origin', 'refs/heads/main').startsWith(git('rev-parse', 'HEAD').trim()), 30_000), await said())
  }
  await side.locator('.changes-branch-name').click()
  await page.getByLabel('Search or create a branch…').fill('made-from-here')
  // The branches there are read first: whether the name is a new one is not known before.
  await page.getByRole('menuitemradio', { name: /made-from-here/ }).waitFor()
  await page.getByLabel('Search or create a branch…').press('Enter')
  check('a branch is made and switched to there', await until(async () => git('symbolic-ref', '--short', 'HEAD').trim() === 'made-from-here' && /made-from-here/.test(await side.locator('.changes-branch-name').innerText()), 30_000), (await text()).slice(0, 800))
  await shot('committed')
}
