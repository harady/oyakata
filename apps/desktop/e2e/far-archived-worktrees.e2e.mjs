// End-to-end check of cleaning up archived sessions' worktrees on another machine: none is connected
// to for it, what is in one keeps it, only the chosen ones go, a cut connection says which are left,
// and the session of one that went can have it made again. What a link in one leads to is never
// touched. Last, a session removed by hand leaves its worktree to one that opened it through a link. Hidden like layout.e2e.mjs.
//
// The other machine is whichever there is (see farMachine.mjs): on Linux this one behind a stand-in
// for `ssh`, on Windows a distribution of WSL (OYAKATA_E2E_WSL) or a Windows machine by its name in
// ~/.ssh/config. Without any, it passes. Node is downloaded from nodejs.org.
//
//   pnpm build && pnpm e2e far-archived-worktrees
//   node e2e/far-archived-worktrees.e2e.mjs <host>     on Windows

import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureWindow } from './captureWindow.mjs'
import { questionsOf } from './dialogs.mjs'
import { farMachine, LINK } from './farMachine.mjs'
import { closeApp, rootArgs, tempFolder } from './testData.mjs'

const far = farMachine(process.argv[2])
if (!far) {
  console.log('skipped: it needs Linux, WSL or a host of ~/.ssh/config')
  process.exit(0)
}

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shotsDir = join(resolve(appDir, '../..'), '.scratch', 'e2e')
mkdirSync(shotsDir, { recursive: true })
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const userData = tempFolder()
const { name } = far.machine
const { place } = far
/** Whether each of these is there. */
const there = (...paths) => far.bash('for path; do [ -e "$path" ] && echo yes || echo no; done', ...paths).split(/\s+/).map((said) => said === 'yes')
const NAMES = ['went-in', 'second', 'third', 'changed', 'ahead', 'linked', 'in-use', 'not-ours']
// Below the home folder there, as a git there names it. A folder outside the repository holds what must stay.
const base = far.bash('at=$(mktemp -d "$HOME/oyakata-archived-XXXXXX") && cd "$at" && { pwd -W 2>/dev/null || pwd; }')
const repo = `${base}/work/app`
const trees = Object.fromEntries(NAMES.map((name) => [name, `${repo}/.claude/worktrees/${name}`]))
const outside = `${base}/outside`
const kept = `${outside}/sub/keep.txt`
const alias = `${base}/another name`
const later = `${base}/later name`
const head = far.bash(`set -e
git() { command git -c user.name=Test -c user.email=test@example.com -c commit.gpgSign=false "$@"; }
mkdir -p "$1/work/app" "$1/outside/sub"
echo mine > "$1/outside/sub/keep.txt"
cd "$1/work/app"
git init -q -b main
# A link of the repository's own to a folder elsewhere keeps a worktree on Windows: a small file there.
case "$(uname -s)" in MINGW*|MSYS*) git config core.symlinks false ;; esac
echo '# app' > README.md
echo 'data/' > .gitignore
git add .
git update-index --add --cacheinfo "120000,$(printf %s "$1/outside" | git hash-object -w --stdin),way-out"
git commit -q -m first
git checkout -q -- .
git init -q --bare "$1/remote"
git remote add origin "$1/remote"
git push -q origin main
shift
for name; do
  tree=".claude/worktrees/$name"
  git worktree add -q -b "worktree-$name" "$tree" main
  # As the app marks one it makes there; the last has another's mark.
  mark="mark-$name"
  [ "$name" = not-ours ] && mark=other
  echo "$mark" > "$(git -C "$tree" rev-parse --absolute-git-dir)/oyakata-worktree"
done
echo mine > .claude/worktrees/changed/draft.txt
git -C .claude/worktrees/ahead commit -q --allow-empty -m 'only here'
mkdir .claude/worktrees/linked/data
git rev-parse HEAD`, base, ...NAMES)
far.bash(`${LINK}
link "$1" "$2/data/out"
link "$3" "$4"`, outside, trees.linked, trees['in-use'], alias)
const branches = () => far.bash(`git -C "$1" branch '--format=%(refname:short)'`, repo).split(/\s+/)

const long = Date.now() - 40 * 24 * 60 * 60 * 1000
writeFileSync(join(userData, 'worktrees-made-elsewhere.json'), JSON.stringify(NAMES.map((name) => ({ root: place(repo), path: place(trees[name]), branch: `worktree-${name}`, mark: `mark-${name}` }))))
writeFileSync(join(userData, 'state.json'), JSON.stringify({
  version: 2,
  chosenPermissions: true,
  // Another session works in one of them, by another name of its folder.
  sessions: [{ id: 's_live', vendor: 'shell', cwd: place(alias), title: 'at work', createdAt: 1 }, { id: 's_later', vendor: 'shell', cwd: place(later), title: 'there later', createdAt: 1 }, ...NAMES.map((name) => ({ id: `s_${name}`, vendor: 'shell', cwd: place(trees[name]), title: name, createdAt: 1, archived: true, archivedAt: long, worktree: { root: place(repo), path: place(trees[name]), branch: `worktree-${name}` } }))],
  workbenches: [{ id: 'wb_main', name: 'Main', layout: { kind: 'pane', id: 'p_1', sessionId: null } }],
  activeWorkbenchId: 'wb_main',
  settings: { trustedFolders: [place(repo)] },
}))
const mergedHeads = join(userData, 'merged-heads.json')
writeFileSync(mergedHeads, JSON.stringify({ 'worktree-went-in': [head] }))
const env = { ...process.env, ...far.env, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_MERGED_HEADS: mergedHeads }

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    try {
      if (await fn()) return true
    } catch {
      // Not there yet.
    }
  }
  return false
}
const launch = () => electron.launch({ executablePath: electronPath, args: [appDir, ...rootArgs], env })

let app = await launch()
try {
  // The app's parts are put there first, as when the worktrees were made.
  let page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane')
  const put = await page.evaluate((machine) => window.oyakata.connectMachine(machine, true), far.machine)
  check('the machine is connected to once', put.ok, JSON.stringify(put))
  check('the app closes by itself', await closeApp(app, 'first'))
  await until(async () => (await far.lines(app)).length === 0)

  app = await launch()
  page = await app.firstWindow({ timeout: 40_000 })
  await page.waitForSelector('.pane')
  const shot = (name) => captureWindow(app, join(shotsDir, `far-archived-${name}.png`)).catch(() => {})
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'View', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Clean up archived worktrees…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Clean up archived worktrees' })
  const text = () => dialog.innerText()
  const apart = dialog.getByText(`Not connected to ${name}. Archived worktrees there: ${NAMES.length}.`)
  check('a machine that is not connected is named, with how many are there', await until(() => apart.isVisible(), 30_000), await text())
  check('and is not connected to by itself', (await far.lines(app)).length === 0)
  await shot('apart')
  const connect = dialog.getByRole('button', { name: 'Connect', exact: true })
  await connect.click()
  const choose = (name) => dialog.getByRole('checkbox', { name: new RegExp(`^${name} `) })
  await dialog.locator('summary', { hasText: /^Kept: / }).click({ timeout: 60_000 })
  check('connected to, those that can go are listed', await until(async () => (await choose('went-in').count()) === 1, 60_000) && (await dialog.getByRole('checkbox').count()) === 3, await text())
  check('each with its machine, branch and path there', (await text()).includes(`${name} · worktree-second · ${trees.second}`), await text())
  check('and whether its branch goes too', (await dialog.getByText('Its pull request was merged: the branch is deleted too.').count()) === 1, await text())
  const keeps = async (reason, tree) => (await text()).includes(`${reason} · ${name} · worktree-${tree}`)
  check('what is in the others keeps them', await keeps('Has changes not committed', 'changed') && await keeps('Has commits not pushed to a remote', 'ahead'), await text())
  check('and a link to a folder elsewhere, also where git ignores it', await keeps('Has changes not committed', 'linked'), await text())
  check('and another session at work in one, by another name of it', await keeps('Could not be checked safely', 'in-use'), await text())
  check('and one the app did not make', await keeps('Could not be checked safely', 'not-ours'), await text())
  await shot('listed')

  const remove = dialog.getByRole('button', { name: 'Remove selected worktrees' })
  await choose('went-in').check()
  await remove.click()
  check('the chosen one goes, with its branch', (await until(() => dialog.getByText('Removed: 1. Kept: 0.').isVisible(), 60_000)) && !there(trees['went-in'])[0] && !branches().includes('worktree-went-in'), await text())
  const left = branches()
  check('and nothing else', there(...NAMES.slice(1).map((name) => trees[name])).every(Boolean) && NAMES.slice(1).every((name) => left.includes(`worktree-${name}`)), left.join())
  check('nor what a link in it leads to', there(kept)[0])

  await until(async () => (await choose('second').count()) === 1)
  await choose('second').check()
  await choose('third').check()
  const restore = await far.cut(app)
  await remove.click()
  check('a cut connection says which are left', await until(() => dialog.getByText(new RegExp(`^The connection to ${name.replaceAll('.', '\\.')} was lost\\. Not removed, or not known to be: (second, third|third, second)\\.`)).isVisible(), 90_000), await text())
  check('and the machine is offered again', await until(() => dialog.getByText(`Not connected to ${name}. Archived worktrees there: ${NAMES.length - 1}.`).isVisible(), 60_000), await text())
  check('none of them went', there(trees.second, trees.third).every(Boolean))
  await shot('cut')
  await restore()
  await connect.click()
  check('connected to again, what is left is listed', await until(async () => (await choose('second').count()) === 1 && (await choose('third').count()) === 1, 60_000), await text())
  await choose('second').check()
  await choose('third').check()
  // A file made since they were listed, and a link.
  far.bash(`${LINK}
echo mine > "$1/late.txt"
mkdir "$2/data" && link "$3" "$2/data/out"`, trees.second, trees.third, outside)
  await remove.click()
  check('those with something new in them stay', (await until(() => dialog.getByText('Removed: 0. Kept: 2.').isVisible(), 60_000)) && there(`${trees.second}/late.txt`, `${trees.third}/data/out`).every(Boolean), await text())
  check('and what the links lead to', there(kept)[0])
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  // The conversation of one that went is kept: opened again, it can have its worktree back.
  far.bash('git -C "$1" branch worktree-went-in main', repo)
  await page.locator('.sidebar .archived .project-toggle').click()
  await page.locator('.sidebar .archived .session', { hasText: 'went-in' }).click()
  const row = page.locator('.sidebar .project:not(.archived) [data-session-id="s_went-in"]')
  await page.locator('dialog.archived-view').getByRole('button', { name: 'Unarchive', exact: true }).click()
  const again = page.locator('.pane').getByRole('button', { name: 'Recreate it' })
  check('its session says that the worktree is gone', await until(() => again.isVisible(), 60_000), await page.locator('.pane').first().innerText())
  await again.click()
  check('and has it made again there', await until(() => there(`${trees['went-in']}/README.md`)[0], 60_000), await page.locator('.pane').first().innerText())
  check('and starts in it', await until(async () => !(await again.isVisible()) && !/Exited|Worktree gone/.test(await row.innerText()), 60_000), await row.innerText())

  // Another session's folder leads to it from now on.
  far.bash(`${LINK}
link "$1" "$2"`, trees['went-in'], later)
  const questions = questionsOf(page)
  await questions.clear()
  await row.click({ button: 'right' })
  await page.locator('.menu-item', { hasText: 'Remove…' }).click()
  check('removed by hand, its session goes', await until(async () => (await row.count()) === 0, 60_000), (await questions.asked()).join(' | '))
  const said = (await questions.asked()).join(' | ')
  check('and it is said that another works in the worktree, which stays', /Another session works in the worktree of "went-in"/.test(said) && said.includes(trees['went-in']), said)
  check('with its files and its branch', there(`${trees['went-in']}/README.md`)[0] && branches().includes('worktree-went-in'), branches().join())
} finally {
  check('the app closes by itself', await closeApp(app))
}
console.log(failed ? `${failed} FAILED` : 'all passed')
process.exit(failed ? 1 : 0)
