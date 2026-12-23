// Sees that the Changes panel shows what changed in the folder of the session shown, which is on
// another machine, and offers nothing there that changes it. Used by the checks of each kind of machine.

import { execFileSync } from 'node:child_process'

/** What to run in an empty repository's folder, in any shell with git: a commit, a file changed after it, and a new one. */
const FILES = { 'a.txt': ['one\n', 'one\ntwo é\n'], 'new.txt': [null, 'new\n'] }

/** Makes the folder a repository with changes, `write` a file in it, and `git` run there. */
export function changedRepository(write, git) {
  git('init', '-q', '-b', 'main')
  for (const [name, [before]] of Object.entries(FILES)) if (before !== null) write(name, before)
  git('add', 'a.txt')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'The first commit')
  for (const [name, [, now]] of Object.entries(FILES)) write(name, now)
}

export const gitIn = (folder) => (...args) => execFileSync('git', args, { cwd: folder, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] })

export async function checkChangesThere(page, check, until, shot = async () => {}) {
  const side = page.locator('.right-side')
  if (!(await side.isVisible())) await page.locator('.side-toggle').click()
  await side.getByRole('tab', { name: 'Changes' }).click()
  const group = side.getByRole('region', { name: 'Not committed' })
  const text = () => side.innerText().catch(() => '')
  const row = (name) => group.locator('.changes-file-row').filter({ hasText: name })
  check('what changed there is listed', await until(async () => (await row('a.txt').count()) === 1 && (await row('new.txt').count()) === 1, 60_000), (await text()).slice(0, 800))
  await row('a.txt').click()
  check('a file’s diff opens', await until(async () => /two é/.test(await group.innerText()), 30_000), (await text()).slice(0, 800))
  check('it can be compared with a commit there', await until(async () => /The first commit/.test(await side.locator('.changes-review').allInnerTexts().then((all) => all.join('\n')))), (await text()).slice(0, 800))
  await shot('changes')
  await side.getByLabel('Show uncommitted changes').selectOption('unstaged')
  const unstaged = side.getByRole('region', { name: 'Unstaged changes' })
  check('so are those not staged', await until(async () => /a\.txt/.test(await unstaged.innerText()), 30_000), (await text()).slice(0, 800))
  const offered = await side.getByRole('button', { name: /^(Stage|Unstage|Discard|Commit|Push|Pull|Open file|Switch)/ }).allInnerTexts()
  check('nothing that changes them is offered', offered.length === 0, offered.join())
  await side.getByLabel('Show uncommitted changes').selectOption('all')
}
