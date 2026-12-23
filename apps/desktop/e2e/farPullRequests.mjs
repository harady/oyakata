// The part of far-folder.e2e.mjs about pull requests of folders on another machine: they are read with
// the gh of this computer, which is told only which repository it is, and nothing of them goes to the
// agent there before the person agrees.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { questionsOf } from './dialogs.mjs'

/** A stand-in for gh in the folder `bin`: the branch `fix` has pull request #7 of whatever repository is asked about, with a failing check. */
export function ghStandIn(bin) {
  const script = join(bin, 'gh.mjs')
  writeFileSync(script, `import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(join(bin, 'gh.log'))}, JSON.stringify({ args, repository: process.env.GH_REPO, cwd: process.cwd() }) + '\\n')
const say = (value, code = 0) => { console.log(typeof value === 'string' ? value : JSON.stringify(value)); process.exitCode = code }
const flag = args.indexOf('--repo')
const repository = (flag < 0 ? process.env.GH_REPO ?? '' : args[flag + 1]).replace('github.com/', '')
const pr = (repository) => ({ headRefName: 'fix', number: 7, state: 'OPEN', isDraft: false, url: 'https://github.com/' + repository + '/pull/7', updatedAt: '2026-11-30T00:00:00Z', title: 'Fix the loader' })
const job = 'https://github.com/example/app/actions/runs/11/job/2'
const [what, how] = args
if (what === 'pr' && how === 'list') say(repository ? [pr(repository)] : [])
else if (what === 'pr' && how === 'checks') say([{ bucket: 'fail', name: 'build', state: 'FAILURE', link: job, workflow: 'CI' }], 1)
else if (what === 'run') say('the log of the build')
else if (args.includes('graphql')) say({ data: Object.fromEntries([...args.join(' ').matchAll(/(p\\d+): repository/g)].map(([, name]) => [name, { pullRequest: {
  ...pr('example/app'), statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [{ name: 'build', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: job }] } } } }])) })
else process.exitCode = 1
`)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`, { mode: 0o755 })
}

/** `place`: the worktree of `fix`, as the app names it, where a session works whose agent is not installed there; `bin`: where ghStandIn put it. */
export async function checkPullRequestsThere(page, check, until, { bin, place, userData, shot }) {
  const asked = () => (existsSync(join(bin, 'gh.log')) ? readFileSync(join(bin, 'gh.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
  const session = JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8')).sessions.find((s) => !s.draft && s.cwd === place)
  const row = page.locator(`.sidebar .session[data-session-id="${session?.id}"]`)
  const mark = row.locator('.s-checks')
  check('the pull request of a branch there shows its checks', await until(() => mark.isVisible(), 60_000), `${await row.innerText().catch(() => 'no row')} ${JSON.stringify(asked().slice(-4))}`)
  const lists = asked().filter((a) => a.args[0] === 'pr')
  check('gh here is told the repository, by its remote there', lists.length > 0 && lists.every((a) => a.repository === 'github.com/example/app'), JSON.stringify(lists.slice(0, 3)))

  await row.click()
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
