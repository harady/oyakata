// The part of far-folder.e2e.mjs about pull requests of folders on another machine: they are read with
// the gh of this computer, which is told only which repository it is, and nothing of them goes to the
// agent there before the person agrees.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { questionsOf } from './dialogs.mjs'

/** A stand-in for gh in the folder `bin`: the branch `fix` has pull request #7 of whatever repository is asked about, with a failing check. It is open until `state.txt` says otherwise. */
export function ghStandIn(bin) {
  const script = join(bin, 'gh.mjs')
  writeFileSync(join(bin, 'state.txt'), 'OPEN')
  writeFileSync(script, `import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(join(bin, 'gh.log'))}, JSON.stringify({ args, repository: process.env.GH_REPO, cwd: process.cwd() }) + '\\n')
const say = (value, code = 0) => { console.log(typeof value === 'string' ? value : JSON.stringify(value)); process.exitCode = code }
const flag = args.indexOf('--repo')
const repository = (flag < 0 ? process.env.GH_REPO ?? '' : args[flag + 1]).replace('github.com/', '')
const pr = (repository) => ({ headRefName: 'fix', number: 7, state: readFileSync(${JSON.stringify(join(bin, 'state.txt'))}, 'utf8'), isDraft: false, url: 'https://github.com/' + repository + '/pull/7', updatedAt: '2026-11-30T00:00:00Z', title: 'Fix the loader' })
const job = 'https://github.com/example/app/actions/runs/11/job/2'
const [what, how] = args
if (what === 'pr' && how === 'list') say(repository ? [pr(repository)] : [])
else if (what === 'pr' && how === 'view') say(readFileSync(${JSON.stringify(join(bin, 'view.json'))}, 'utf8'))
else if (what === 'pr' && how === 'checks') say([{ bucket: 'fail', name: 'build', state: 'FAILURE', link: job, workflow: 'CI' }], 1)
else if (what === 'run') say('the log of the build')
else if (what === 'auth') say('not-a-token')
else if (args.includes('POST')) {
  const input = JSON.parse(readFileSync(0, 'utf8'))
  appendFileSync(${JSON.stringify(join(bin, 'made.log'))}, JSON.stringify({ to: args.find((a) => a.startsWith('repos/')), ...input }) + '\\n')
  say({ html_url: 'https://github.com/example/app/pull/12' })
}
else if (args.includes('user')) say('me')
else if (args.includes('.default_branch')) say('main')
else if (args.some((a) => a.includes('/compare/main...'))) say('Fix the loader there\\n\\nIt read past the end.')
else if (args.includes('.object.sha')) say(readFileSync(${JSON.stringify(join(bin, 'pushed.txt'))}, 'utf8'))
else if (args.includes('graphql')) say({ data: Object.fromEntries([...args.join(' ').matchAll(/(p\\d+): repository/g)].map(([, name]) => [name, { pullRequest: {
  ...pr('example/app'), statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'build', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: job }] } } } }])) })
else process.exitCode = 1
`)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`, { mode: 0o755 })
}

/** `place`: the worktree of `fix`, as the app names it, where a session works whose agent is not installed there; `bin`: where ghStandIn put it; `cut`: has what reads its folder out of reach, until what it gives is called. */
export async function checkPullRequestsThere(page, check, until, { bin, place, userData, shot, cut }) {
  const asked = () => (existsSync(join(bin, 'gh.log')) ? readFileSync(join(bin, 'gh.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
  const session = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => !s.draft && s.cwd === place)
  const row = page.locator(`.sidebar .session[data-session-id="${session?.id}"]`)
  const mark = row.locator('.s-checks')
  check('the pull request of a branch there shows its checks', await until(() => mark.isVisible(), 60_000), `${await row.innerText().catch(() => 'no row')} ${JSON.stringify(asked().slice(-4))}`)
  const lists = asked().filter((a) => a.args[0] === 'pr')
  check('gh here is told the repository, by its remote there', lists.length > 0 && lists.every((a) => a.repository === 'github.com/example/app'), JSON.stringify(lists.slice(0, 3)))

  await row.click()
  const foot = page.locator('.pane .pane-location')
  for (const [chip, item] of [['.loc-folder', 'Open repository on GitHub'], ['.loc-branch', 'Open on GitHub']]) {
    await foot.locator(chip).first().click()
    check(`the foot of the pane offers "${item}"`, await until(() => page.locator('.mi-label').filter({ hasText: new RegExp(`^${item}$`) }).isVisible(), 20_000), await page.locator('[role="menu"]').allInnerTexts().catch(() => ''))
    await page.keyboard.press('Escape')
  }
  // Looked at over and over while it cannot be reached. The connection its sessions run over holds.
  const lookAgain = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const restore = cut()
  const branch = foot.locator('.loc-branch').first()
  check('out of reach, the foot of the pane names no branch', await until(async () => {
    await lookAgain()
    return !(await branch.isVisible())
  }))
  for (let i = 0; i < 8; i++) {
    await lookAgain()
    await page.waitForTimeout(500)
  }
  restore()
  await lookAgain()
  check('and it does again once it is looked at with the machine in reach', await until(async () => (await branch.innerText({ timeout: 500 })) === 'fix'), await foot.first().innerText())

  const questions = questionsOf(page)
  const list = page.getByRole('dialog', { name: 'Checks of pull request #7' })
  const fix = async () => {
    await questions.clear()
    if (!(await list.isVisible())) await mark.click()
    await list.getByRole('button', { name: 'Fix failing checks' }).click()
  }
  const reads = () => asked().filter((a) => a.args[0] === 'run' || a.args[1] === 'checks')
  await questions.sayNoTo('example/app')
  await fix()
  check('before any of it goes to the agent there, the repository, the machine and the folder are named', await until(async () => {
    const said = (await questions.asked()).join('\n')
    return said.includes('Send what GitHub says of example/app to ') && said.includes('/my app')
  }), (await questions.asked()).join(' | '))
  await page.waitForTimeout(1000)
  // With no agent running there the message is copied, and the list says so.
  const given = async () => (await list.allInnerTexts()).some((text) => text.includes('the message was copied'))
  check('a no reads and gives nothing', reads().length === 0 && !(await given()), JSON.stringify(reads()))
  await shot('pull-request')
  await questions.sayNoTo(null)
  await fix()
  check('a yes gives the message', await until(given), (await list.allInnerTexts()).join())
  check('read of the repository agreed to', reads().length === 2 && reads().every((a) => a.args.includes('github.com/example/app')), JSON.stringify(reads()))
  await fix()
  check('and it is asked once', (await until(() => reads().length === 4)) && (await questions.asked()).length === 0, (await questions.asked()).join(' | '))
}

/**
 * A session starts there from pull request #9, from a fork. GitHub says that it is of another repository than was
 * agreed to (this one moved), so that is asked again. `pick`: chooses the repository's folder on the New session page.
 */
export async function checkPullRequestStartsThere(page, check, until, { app, bin, git, repository, place, userData, pick, shot }) {
  // The checks trust everything they make (testData.mjs), what comes from a fork too: here it is to be asked about.
  const trustAll = (value) => app.evaluate((_electron, to) => { process.env.OYAKATA_TRUST_ALL_FOLDERS = to }, value)
  await trustAll('')
  const head = git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'theirs').trim()
  git('push', '-q', 'origin', `${head}:refs/pull/9/head`)
  writeFileSync(join(bin, 'view.json'), JSON.stringify({ number: 9, title: 'Their fix', state: 'OPEN', isDraft: false, url: 'https://github.com/example/moved/pull/9', headRefName: 'main', headRefOid: head, isCrossRepository: true, author: { login: 'bea' } }))
  // On a branch of the pull request's, which stays when the worktree goes: kept apart from those with a branch of their own.
  const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => !s.draft && s.worktreeOnBranch?.branch === 'pr-9')
  const questions = questionsOf(page)
  await questions.clear()
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const draft = page.locator('.new-page')
  await draft.waitFor()
  await pick(draft)
  const chip = draft.locator('.worktree-chip')
  await until(() => chip.isEnabled(), 60_000)
  await chip.click()
  await page.locator('.options-menu [role^="menuitem"]', { hasText: 'New worktree' }).click()
  await page.locator('.wc-mode').getByRole('radio', { name: 'Pull request' }).click()
  await page.getByRole('textbox', { name: 'Pull request number or URL' }).fill('#9')
  const seen = page.locator('.wc-pull-request')
  check('a pull request of the repository there is looked up', await until(async () => /#9 Their fix/.test(await seen.innerText()) && /From a fork/.test(await seen.innerText()), 30_000), (await seen.allInnerTexts()).join())
  await shot('pull-request-choice')
  await page.keyboard.press('Escape')
  await draft.getByRole('radio', { name: /^Shell/ }).click()
  await draft.locator('button.start').click()
  const trust = draft.getByRole('button', { name: 'Trust this pull request' })
  check('one from a fork is asked about by itself', (await until(() => trust.isVisible(), 30_000)) && !saved(), (await draft.allInnerTexts()).join())
  await questions.sayNoTo('example/moved')
  await trust.click()
  check('and that machine is told of it only after a yes for its repository', (await until(async () => (await questions.asked()).some((q) => q.includes('example/moved') && q.includes('Until now it was example/app')))) && !existsSync(`${repository}/.claude/worktrees/pr-9`) && !saved(),
    (await questions.asked()).join(' | '))
  await questions.sayNoTo(null)
  await until(async () => {
    if (saved()) return true
    // Closed or busy once it starts: then there is nothing left to press.
    await (await trust.isVisible() ? trust : draft.locator('button.start')).click({ timeout: 1000 }).catch(() => {})
    return false
  }, 60_000)
  check('a yes starts it there at the commit that was seen', (await until(() => saved()?.cwd === `${place}/.claude/worktrees/pr-9`)) && git('rev-parse', 'refs/heads/pr-9').trim() === head, `${JSON.stringify(saved())} ${(await draft.allInnerTexts()).join()}`)
  check('tied to its pull request', saved()?.worktreeOnBranch.pullRequest === 9, JSON.stringify(saved()?.worktreeOnBranch))
  await trustAll('1')
}

/** A pull request is made of the branch `fix` there, by the gh of this computer, in the repository that was shown and in no other. */
export async function checkPullRequestMadeFromThere(page, check, until, { bin, git, place, userData, shot }) {
  git('remote', 'set-url', 'origin', 'https://github.com/example/app.git')
  const head = git('rev-parse', 'refs/heads/fix').trim()
  writeFileSync(join(bin, 'pushed.txt'), head)
  const made = () => (existsSync(join(bin, 'made.log')) ? readFileSync(join(bin, 'made.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
  const session = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => !s.draft && s.cwd === place)
  const row = page.locator(`.sidebar .session[data-session-id="${session?.id}"]`)
  // By its name: the marks of the pull request in the middle of it open lists of their own.
  const show = () => row.click({ position: { x: 30, y: 12 } })
  await show()
  const side = page.locator('.right-side')
  if (!(await side.isVisible())) await page.locator('.side-toggle').click()
  await side.getByRole('tab', { name: 'Changes' }).click()
  // The session started just before comes to the front once it runs: this one is gone back to then.
  await until(async () => {
    if ((await side.locator('.changes-branch-name .loc-name').innerText({ timeout: 1000 })) === 'fix') return true
    await show()
    await page.waitForTimeout(1500)
    return false
  }, 30_000)
  const open = side.locator('[data-publish-next="pr"], [data-publish-action="pr"]')
  const says = (words) => until(async () => (await open.innerText({ timeout: 1000 }).catch(() => '')).trim() === words, 30_000)
  check('while its branch has an open one, that is opened instead', await says('Open the pull request'), await open.innerText())
  // Merged since: the panel asks again when the window is come back to, and offers another.
  writeFileSync(join(bin, 'state.txt'), 'MERGED')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  // On the main button when that is the next step here, else on the smaller one, whose words end in dots.
  const another = async () => /^Create pull request…?$/.test((await open.innerText({ timeout: 1000 }).catch(() => '')).trim())
  check('once that one is merged, another can be made', await until(another, 30_000), await side.locator('.changes-publish-actions').innerText())
  const dialog = page.locator('.changes-publish-dialog')
  const title = dialog.getByRole('textbox', { name: 'Pull request title' })
  const start = async () => {
    await until(() => open.isEnabled(), 30_000)
    await open.click()
    await until(() => title.isVisible(), 30_000)
  }
  await start()
  check('the dialog names the repository, the branch and the account', /as @me/.test(await dialog.innerText()) && /From fix into main in example\/app/.test(await dialog.innerText()), await dialog.innerText())
  await shot('pull-request-create')
  check('its title is at first that of the one commit it has', (await title.inputValue()) === 'Fix the loader there', await title.inputValue())
  await title.fill('Fix it there')
  git('remote', 'set-url', 'origin', 'https://github.com/example/other.git')
  await dialog.locator('button[type="submit"]').click()
  check('with another origin by then, none is made', (await until(async () => /changed/.test(await dialog.getByRole('alert').innerText()))) && made().length === 0, await dialog.innerText())
  git('remote', 'set-url', 'origin', 'https://github.com/example/app.git')
  await page.keyboard.press('Escape')
  await until(async () => !(await dialog.isVisible()))
  await start()
  await title.fill('Fix it there')
  await dialog.locator('button[type="submit"]').click()
  check('it is made of that branch, in that repository', await until(() => made().length === 1), await dialog.innerText().catch(() => ''))
  const [one] = made()
  check('with what was written', one?.to === 'repos/example/app/pulls' && one.head === 'fix' && one.base === 'main' && one.title === 'Fix it there', JSON.stringify(one))
  check('and can be opened', await until(() => side.getByRole('button', { name: 'Open the pull request' }).isVisible()))
}
