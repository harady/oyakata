// The part of far-folder.e2e.mjs about worktrees: a session on another machine starts in one that
// is there already, and is kept as one of its repository's.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** `repository`: its folder there, with a worktree of the branch `fix` at `tree`. `place`: a folder there, as the app names it. */
export async function checkWorktreesThere(page, check, until, { userData, repository, tree, place, shot }) {
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await draft.getByRole('radio', { name: /^my app/ }).click()
  const chip = draft.locator('.worktree-chip')
  check('worktrees are offered for a repository there', await until(async () => await chip.isEnabled(), 30_000), await draft.innerText())
  await chip.click()
  const entries = async () => (await page.getByRole('menuitemradio').allInnerTexts()).map((text) => text.split('\n')[0])
  check('those that are there are listed, and none is made there yet', await until(async () => (await entries()).join() === 'None,the fix'), (await entries()).join())
  await shot('worktrees')
  await page.getByRole('menuitemradio', { name: /^the fix/ }).click()
  check('one is chosen, in the folder of its repository', (await until(async () => /the fix/.test(await chip.innerText()))) && (await draft.getByRole('radio', { name: /^my app/ }).getAttribute('aria-checked')) === 'true', await draft.innerText())
  await draft.getByRole('radio', { name: /^Claude/ }).click()
  await draft.getByRole('button', { name: /^Start in the terminal/ }).click()
  const started = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => !s.draft && s.cwd === place(tree))
  check('the session starts in it, and never deletes it', await until(() => {
    const kept = started()?.existingWorktree
    return kept?.root === place(repository) && kept.path === place(tree) && kept.branch === 'fix'
  }, 60_000), JSON.stringify(started()))
  const location = page.locator('.pane .pane-location')
  check('its pane names the worktree and the branch', await until(async () => /Worktree the fix/.test(await location.innerText()) && /\bfix$/.test((await location.locator('.loc-branch').innerText()).trim()), 30_000), await location.innerText())
  await shot('in-worktree')
}
