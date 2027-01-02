// End-to-end check of the `oyakata` command inside a session: it renames the
// session it runs in and the workbench on screen that shows it, and starts
// another session beside it. Drives a build of the app with Playwright.
//
//   pnpm build && pnpm e2e
//
// Runs hidden like layout.e2e.mjs. The session is a plain shell, and the
// command is typed into its terminal as a person or an agent would.

import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(appDir, '../..')
// Japanese in the data folder's name, as in a Windows user name: the launchers must still find their script.
const userData = tempFolder('日本語-')
// Lines for the session's shell: PowerShell on Windows, a POSIX shell elsewhere.
const printCliUrl = process.platform === 'win32' ? 'Write-Output ("URL=" + $env:OYAKATA_CLI_URL + "=END")' : 'echo "URL=$OYAKATA_CLI_URL=END"'
const clearEndedMark = process.platform === 'win32' ? "$env:OYAKATA_AGENT_ENDED = '';" : 'OYAKATA_AGENT_ENDED= '
const electronPath = createRequire(join(appDir, 'package.json'))('electron')

const filesRepo = join(userData, 'files-repo')
mkdirSync(filesRepo)
const filesGit = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args], { cwd: filesRepo, stdio: 'ignore' })
filesGit('init', '-q', '-b', 'main')
writeFileSync(join(filesRepo, 'edit.txt'), 'before\n')
writeFileSync(join(filesRepo, 'removed.txt'), 'before\n')
writeFileSync(join(filesRepo, '.gitignore'), 'ignored.txt\n')
filesGit('add', 'edit.txt', 'removed.txt', '.gitignore')
filesGit('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Start the fixture')
writeFileSync(join(filesRepo, 'edit.txt'), 'staged text\n')
filesGit('add', 'edit.txt')
writeFileSync(join(filesRepo, 'edit.txt'), 'unstaged text\n')
writeFileSync(join(filesRepo, 'new.txt'), 'untracked\n')
writeFileSync(join(filesRepo, 'ignored.txt'), 'ignored\n')
rmSync(join(filesRepo, 'removed.txt'))
const unbornRepo = join(userData, 'unborn-repo')
mkdirSync(unbornRepo)
execFileSync('git', ['-C', unbornRepo, 'init', '-q', '-b', 'main'])
writeFileSync(join(unbornRepo, 'initial.txt'), 'initial contents\n')
const bareRepo = join(userData, 'bare.git')
const linkedCheckout = join(userData, 'checkout with spaces')
// The same folders by another name: a link to the one they are in.
const throughLink = join(userData, 'through-link')
symlinkSync(userData, throughLink, 'junction')
const linkedIssue = 'https://github.com/example/app/issues/42'
const gitBare = (...args) => execFileSync(
  'git',
  [`--git-dir=${bareRepo}`, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args],
  { encoding: 'utf8', input: '' },
).trim()
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bareRepo])
const emptyTree = gitBare('hash-object', '-t', 'tree', '-w', '--stdin')
gitBare('update-ref', 'refs/heads/main', gitBare('commit-tree', emptyTree, '-m', 'Start the fixture'))
gitBare('worktree', 'add', '--quiet', '-b', 'retired', linkedCheckout, 'main')
gitBare('worktree', 'remove', linkedCheckout)
gitBare('branch', '-d', 'retired')
gitBare('worktree', 'add', '--quiet', linkedCheckout, 'main')

// Claude Code's session files live here, so names given with `/rename` can be written by the test.
const claudeDir = tempFolder('claude-')
mkdirSync(join(claudeDir, 'sessions'))
const CONVERSATION = '0f0e0d0c-1111-4222-8333-444455556666'
const OTHER_CONVERSATION = '0f0e0d0c-1111-4222-8333-444455557777'
const claudeFile = (o, sessionId = CONVERSATION, pid = 4242) =>
  writeFileSync(join(claudeDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: repo, updatedAt: Date.now(), ...o }))

// A stand-in for Claude Code, for a session `oyakata session new` starts: it draws a prompt
// (or, in a folder named "trust", asks whether to trust it, as Claude Code does in a new folder;
// in "trust-ruled-1" or "-2", under a rule, its arrow on that choice, as Claude Code 2.1.357 does;
// in "-3", drawn anew a while later; in one named "silent", draws nothing readable, only the codes a
// program sends as it starts)
// and writes down what it is sent, in its folder.
const standIn = join(userData, 'stand-in.mjs')
writeFileSync(
  standIn,
  `import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
// Asked whether it is signed in, as the app does to read its models: no answer, at once.
if (args[0] === 'auth') process.exit(1)
if (args.includes('--model')) appendFileSync('started.txt', JSON.stringify(args))
if (args.includes('-p')) {
  const session_id = args[args.indexOf('--session-id') + 1]
  const out = (value) => console.log(JSON.stringify({ ...value, session_id }))
  out({ type: 'system', subtype: 'init', permissionMode: 'default' })
  createInterface({ input: process.stdin }).on('line', (line) => {
    const message = JSON.parse(line).message
    if (!message) return
    appendFileSync('received.txt', JSON.stringify(message))
    out({ type: 'result', subtype: 'success', is_error: false })
  })
} else {
let asking = basename(process.cwd()).startsWith('trust')
const silent = basename(process.cwd()).startsWith('silent')
const ruled = /^trust-ruled-(\\d)/.exec(basename(process.cwd()))?.[1]
const arrow = (n) => ((ruled === '3' ? '1' : ruled) === n ? '❯' : ' ')
// "trust-ruled-3": a while after the question is drawn, its lines are wiped (what was written under
// them stays) and drawn again a few seconds later, as a terminal can draw a screen anew.
if (ruled === '3') setTimeout(() => {
  process.stdout.write('\\x1b[H' + '\\x1b[2K\\r\\n'.repeat(10))
  setTimeout(() => process.stdout.write('\\x1b[H─'.repeat(1) + '─'.repeat(59) + '\\r\\n Trust this folder?\\r\\n\\r\\n ❯ First choice\\r\\n   Second choice\\r\\n\\r\\n enter to confirm · esc to cancel\\r\\n'), 3000)
}, 2500)
process.stdout.write('\\x1b[?2004h' + (silent ? '\\x1b[?2004l\\r\\x1b[?25l' : ruled ? '─'.repeat(60) + '\\r\\n Trust this folder?\\r\\n ' + process.cwd() + '\\r\\n\\r\\n Files here can run code without asking.\\r\\n\\r\\n ' + arrow('1') + ' First choice\\r\\n ' + arrow('2') + ' Second choice\\r\\n\\r\\n enter to confirm · esc to cancel\\r\\n' : asking ? ' Do you trust the files in this folder?\\r\\n\\r\\n ❯ 1. Yes, proceed\\r\\n   2. No, exit\\r\\n\\r\\n Enter to confirm · Esc to cancel\\r\\n' : 'stand-in ready\\r\\n> '))
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  appendFileSync('received.txt', d)
  // Enter answers the question (the folder is trusted), and the prompt is drawn.
  if (asking && d.includes('\\r')) {
    asking = false
    process.stdout.write('\\x1b[2J\\x1b[H Trusted.\\r\\n> ')
  }
})
}
`,
)

// A stand-in for Codex that ends at once, as one quit with /quit does, leaving its shell open.
const quitter = join(userData, 'quitter.mjs')
writeFileSync(quitter, "process.stdout.write('codex stand-in done\\r\\n')\n")

// Stand-ins for the vendors' CLIs that `oyakata ask` runs by name, first on PATH: each answers with
// how it was started and the question it read on stdin (a question saying "slowly" takes long).
const askBin = join(userData, 'ask-bin')
mkdirSync(askBin)
const askStandIn = join(askBin, 'stand-in.mjs')
writeFileSync(
  askStandIn,
  `let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => (input += d))
process.stdin.on('end', () => {
  const [vendor, ...args] = process.argv.slice(2)
  const answer = 'answered by ' + vendor + ' [' + args.join(' ') + '] in ' + process.cwd() + ': ' + input
  const reply = () => {
    if (vendor === 'agy') {
      const question = JSON.parse(input.trim()).message.content[0].text
      process.stdout.write(JSON.stringify({ event: 'init' }) + '\\n' + JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'answered by agy [' + args.join(' ') + ']: ' + question } }) + '\\n')
    } else {
      // In two pieces, cut inside a character of more than one byte when there is one.
      const bytes = Buffer.from(answer)
      const cut = bytes.findIndex((b) => b > 127) + 1
      process.stdout.write(bytes.subarray(0, cut))
      setTimeout(() => process.stdout.write(bytes.subarray(cut)), cut ? 300 : 0)
    }
  }
  if (input.includes('slowly')) setTimeout(reply, 60_000)
  else reply()
})
`,
)
for (const vendor of ['codex', 'grok', 'agy']) {
  if (process.platform === 'win32') writeFileSync(join(askBin, `${vendor}.cmd`), `@node "%~dp0stand-in.mjs" ${vendor} %*\r\n`)
  else writeFileSync(join(askBin, vendor), `#!/bin/sh\nexec node "$(dirname "$0")/stand-in.mjs" ${vendor} "$@"\n`, { mode: 0o755 })
}
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'

// The session is shown in both workbenches; "Review" is on screen, so it is the one renamed.
// The Claude Code session is in no workbench, so it is listed but never started.
const pane = (id) => ({ kind: 'pane', id, sessionId: 's_cli' })
writeFileSync(
  join(userData, 'state.json'),
  JSON.stringify({
    version: 2,
    sessions: [
      { id: 's_cli', vendor: 'shell', cwd: repo, title: 'Shell', createdAt: Date.now() },
      { id: 's_cli_files', vendor: 'shell', cwd: filesRepo, title: 'Files shell', createdAt: Date.now() - 500 },
      { id: 's_cli_unborn', vendor: 'shell', cwd: unbornRepo, title: 'Initial files shell', createdAt: Date.now() - 700 },
      { id: 's_linked', vendor: 'shell', cwd: linkedCheckout, title: 'Linked checkout', createdAt: Date.now() - 500 },
      ...['s_reference', 's_reference_copy'].map((id) => ({
        id, vendor: 'shell', cwd: linkedCheckout, title: id, createdAt: Date.now() - 600, archived: true,
        worktreeOnBranch: { root: bareRepo, path: linkedCheckout, branch: 'main', githubLink: `${linkedIssue}?source=sidebar` },
      })),
      {
        id: 's_link_reference', vendor: 'shell', cwd: linkedCheckout, title: 'Opened through a link', createdAt: Date.now() - 650, archived: true,
        worktreeOnBranch: { root: join(throughLink, 'bare.git'), path: join(throughLink, 'checkout with spaces'), branch: 'main', githubLink: 'https://github.com/example/app/issues/43' },
      },
      {
        id: 's_retired_reference', vendor: 'shell', cwd: linkedCheckout, title: 'Retired worktree', createdAt: Date.now() - 700, archived: true,
        worktreeOnBranch: { root: bareRepo, path: linkedCheckout, branch: 'retired', githubLink: 'https://github.com/example/app/issues/98' },
      },
      { id: 's_plain_folder', vendor: 'shell', cwd: userData, title: 'Plain folder', createdAt: Date.now() - 800 },
      // Started by the one before, in the same folder: listed right under it, a step in.
      { id: 's_plain_child', vendor: 'shell', cwd: userData, title: 'Plain child', createdAt: Date.now() - 900, startedBy: 'Plain folder', startedById: 's_plain_folder' },
      { id: 's_plain_grand', vendor: 'shell', cwd: userData, title: 'Plain grandchild', createdAt: Date.now() - 950, startedBy: 'Plain child', startedById: 's_plain_child' },
      { id: 's_claude', vendor: 'claude', cwd: repo, title: 'Claude Code', createdAt: Date.now() - 1000, vendorSessionId: CONVERSATION },
      { id: 's_claude_other', vendor: 'claude', cwd: repo, title: 'Other talk', createdAt: Date.now() - 1100, vendorSessionId: OTHER_CONVERSATION },
      // Chosen by a person to run without asking, in no workbench until the test shows it.
      { id: 's_ended', vendor: 'codex', cwd: repo, title: 'Ended agent', createdAt: Date.now() - 2000, launch: { permission: 'full-access' }, chosenPermission: 'full-access' },
    ],
    workbenches: [
      { id: 'wb_main', name: 'Main', layout: pane('p_1') },
      { id: 'wb_review', name: 'Review', layout: pane('p_2') },
    ],
    activeWorkbenchId: 'wb_review',
    // The project of the folder the helper is started in has an effort of its own.
    settings: {
      commands: { claude: `node '${standIn}'`, codex: `node '${quitter}'` },
      repositoryPreferences: [{ folder: join(userData, 'helper'), agent: 'claude', launch: { claude: { effort: 'low' } } }],
    },
  }),
)

// What GitHub says of a pull request in another repository.
const linkedPull = 'https://github.com/example/api/pull/30'
const linkedPulls = join(userData, 'linked-pulls.json')
writeFileSync(linkedPulls, JSON.stringify({ [linkedPull]: { number: 30, title: 'Keys', url: linkedPull, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: null, statusCheckRollup: null } }))

let failed = 0
const check = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}
const saved = () => JSON.parse(readFileSync(join(userData, 'state.json'), 'utf8'))
// Positive save checks can proceed as soon as the asynchronously written state matches.
const waitForSaved = async (matches, timeout = 5000) => {
  const end = Date.now() + timeout
  do {
    if (matches()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  } while (Date.now() < end)
  return matches()
}

// As started from the desktop, where cmd.exe looks in a command's own folder first (an agent running
// this check may have turned that off for what it starts).
const desktopEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'))
const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  env: { ...desktopEnv, [pathKey]: `${askBin}${delimiter}${process.env[pathKey] ?? ''}`, OYAKATA_USER_DATA: userData, OYAKATA_HIDDEN: '1', OYAKATA_LANGUAGE: 'en', OYAKATA_E2E_LINKED_PULL_REQUESTS: linkedPulls, CLAUDE_CONFIG_DIR: claudeDir },
})
const page = await app.firstWindow()
const terminalText = () => page.evaluate(() => document.querySelector('.pane .xterm-rows')?.textContent ?? '')
const waitForText = (pattern, timeout = 20_000) =>
  page
    .waitForFunction((source) => new RegExp(source).test(document.querySelector('.pane .xterm-rows')?.textContent ?? ''), pattern.source, { timeout })
    .then(() => true, () => false)
const run = async (command) => {
  await page.locator('.pane .xterm').click()
  // Send a line of input in one browser event, then submit it through the terminal as usual.
  await page.keyboard.insertText(command)
  await page.keyboard.press('Enter')
}

try {
  await page.waitForSelector('.pane .xterm-rows')
  // Wait for the shell's prompt before typing.
  await waitForText(/>\s*$|\$\s*$/)

  await run('oyakata session rename "Login fix"')
  const renamed = await waitForText(/Renamed the session to "Login fix"/)
  check('the command says it renamed the session', renamed, renamed ? '' : (await terminalText()).slice(-300))
  const renameSaved = await waitForSaved(() => saved().sessions[0].title === 'Login fix')
  check('the tab shows the new name', (await page.locator('.pane .tab-title').first().textContent()) === 'Login fix', await page.locator('.pane header').first().textContent())
  check('the sidebar shows the new name', (await page.locator('.s-title', { hasText: 'Login fix' }).count()) === 1)
  check('the new name is saved', renameSaved)

  await run('oyakata workbench rename --name Auth')
  const wbRenamed = await waitForText(/Renamed the workbench "Review" to "Auth"/)
  check('the command renames the workbench on screen', wbRenamed, wbRenamed ? '' : (await terminalText()).slice(-300))
  check('the other workbench keeps its name', await waitForSaved(() => saved().workbenches.map((w) => w.name).join(',') === 'Main,Auth'), saved().workbenches.map((w) => w.name).join(','))

  // The launcher finds its script from where it is, whatever the folder's name. cmd is Windows only.
  if (process.platform === 'win32') {
    await run('cmd /c oyakata session rename "From cmd"')
    check('cmd runs the command from a folder with Japanese in its name', await waitForText(/Renamed the session to "From cmd"/), (await terminalText()).slice(-300))
  }

  // What a command is given reaches the app as written: no shell on the way reads it again, so
  // "&" runs nothing, "%OS%" stays, and a second line is kept.
  // The second line typed as each shell writes one (PowerShell's `n, bash's $'…\n…').
  await run(process.platform === 'win32' ? 'oyakata session note "A&ver`nsecond %OS% a>b | c"' : "oyakata session note $'A&ver\\nsecond %OS% a>b | c'")
  await waitForText(/Noted on "/)
  check('a note reaches the app as typed, line breaks and the marks of cmd included', await waitForSaved(() => saved().sessions[0].note === 'A&ver\nsecond %OS% a>b | c'), JSON.stringify(saved().sessions[0].note))
  await run('oyakata session note --clear')
  await waitForText(/Took the note away/)

  // A pull request of another repository: kept once GitHub has said it is there.
  await run(`oyakata pr link ${linkedPull}/files`)
  check('a pull request is linked to the session by its address', await waitForSaved(() => saved().sessions[0].pullRequestLinks?.join() === linkedPull, 15_000), (await terminalText()).slice(-300))
  await run('oyakata pr list')
  check('and listed with it', await waitForText(/example\/api#30 +"Keys" +no checks, not reviewed/), (await terminalText()).slice(-300))
  await run('oyakata pr link https://github.com/example/api/pull/31')
  check('one GitHub does not tell of is refused', (await waitForText(/example\/api#31 could not be read/)) && saved().sessions[0].pullRequestLinks.length === 1, (await terminalText()).slice(-300))
  await run(`oyakata pr unlink ${linkedPull}`)
  check('and unlinked again', await waitForSaved(() => saved().sessions[0].pullRequestLinks === undefined), JSON.stringify(saved().sessions[0].pullRequestLinks))

  await run('oyakata session rename')
  check('a missing name is explained', await waitForText(/give the new name/))
  await run('oyakata help')
  check('help lists the commands', await waitForText(/file open-changed/) && (await terminalText()).includes('worktree current'))

  // A session's address works only for that session: its token cannot speak for another.
  await run(printCliUrl)
  await waitForText(/URL=http\S+=END/)
  const cliUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  check('the session’s address carries its own token and ID', /\/cli\/[0-9a-f]{64}\?session=s_cli$/.test(cliUrl), cliUrl)
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  // Use the command's actual session endpoint and match by path, which also works on a detached HEAD.
  const inspect = (args, cwd = repo) => post(cliUrl, { args: ['worktree', ...args], cwd }).then((r) => r.json())
  const checkoutList = await inspect(['list', '--json'])
  const checkout = await inspect(['current', '--json'], appDir)
  const here = checkout.ok ? JSON.parse(checkout.message) : null
  const checkoutPath = normalize(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: repo, encoding: 'utf8' }).trimEnd())
  const shownByPath = await inspect(['show', '--worktree', `path:${checkoutPath}`, '--json'])
  const checkoutAlias = join(userData, 'checkout-alias')
  symlinkSync(checkoutPath, checkoutAlias, 'junction')
  try {
    const shownByAlias = await inspect(['show', '--worktree', `path:${checkoutAlias}`, '--json'])
    check('worktree show resolves an alias to the registered checkout', shownByAlias.ok && shownByAlias.message === checkout.message)
  } finally {
    unlinkSync(checkoutAlias)
  }
  const elsewhere = await inspect(['current', '--json'], userData)
  const unknownBranch = await inspect(['show', '--worktree', 'branch:no-such-branch---', '--json'])
  check('worktree list includes the calling checkout', checkoutList.ok && JSON.parse(checkoutList.message).worktrees.some((entry) => normalize(entry.path) === checkoutPath))
  check('worktree current resolves a folder inside the checkout', here && normalize(here.path) === checkoutPath, here?.path ?? checkout.message)
  check('worktree show returns the same data as current for its path', shownByPath.ok && shownByPath.message === checkout.message)
  check('worktree current and show refuse locations outside the repository or absent selectors', !elsewhere.ok && !unknownBranch.ok)
  const inventory = async (...args) => {
    const reply = await post(cliUrl, { args: [...args, '--json'], cwd: userData }).then((r) => r.json())
    if (!reply.ok) throw new Error(reply.message)
    return JSON.parse(reply.message)
  }
  const repos = (await inventory('repo', 'list')).map((row) => normalize(row.path))
  const commonGitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).trimEnd()
  const repositoryPath = dirname(normalize(commonGitDir))
  check('repo list finds open projects once, including unborn and bare-backed repositories', new Set(repos).size === repos.length &&
    [repositoryPath, filesRepo, unbornRepo, bareRepo].map(normalize).every((path) => repos.includes(path)) && !repos.includes(normalize(userData)), JSON.stringify(repos))
  const occupied = await inventory('worktree', 'ps')
  check('worktree ps lists the actual running shell in its own repository, even when the command cwd differs', occupied.length === 1 &&
    normalize(occupied[0].path) === checkoutPath && JSON.stringify(occupied[0].sessionIds) === JSON.stringify(['s_cli']), JSON.stringify(occupied))
  const terminals = await inventory('terminal', 'list')
  check('terminal list includes the live shell, not saved sessions that never started', terminals.length === 1 &&
    terminals[0].id === 's_cli' && terminals[0].agent === 'shell' && normalize(terminals[0].folder) === normalize(repo), JSON.stringify(terminals))
  // Its terminal read: the command run there and its output, a line typed over as it was left.
  const readTerminal = (...args) => post(cliUrl, { args: ['terminal', 'read', ...args], cwd: repo }).then((r) => r.json())
  await page.locator('.pane .xterm:visible').first().click()
  writeFileSync(join(userData, 'build.mjs'), "process.stdout.write(`50%\\r100%\\n${6 * 7}-read-me\\n`)\n")
  await page.keyboard.type(`node "${join(userData, 'build.mjs')}"`)
  await page.keyboard.press('Enter')
  let read
  for (let i = 0; i < 100 && !/^42-read-me$/m.test(read?.message ?? ''); i++) {
    await page.waitForTimeout(100)
    read = await readTerminal('s_cli')
  }
  check('terminal read prints the command and its output as the terminal shows them', read.ok && /build\.mjs/.test(read.message) && /^100%\n42-read-me$/m.test(read.message) && !/\x1b|\r/.test(read.message), JSON.stringify(read.message.slice(-400)))
  const two = await readTerminal('s_cli', '--lines', '2')
  check('and only as many lines as asked for', two.ok && /the latest 2 lines of its terminal\n\n[^\n]+\n[^\n]+$/.test(two.message), JSON.stringify(two.message))
  const still = await readTerminal('s_claude')
  check('one that is not running says so', !still.ok && /is not running/.test(still.message), still.message)
  const agents = await inventory('agent', 'installed')
  check('agent installed finds a command on PATH and honors the configured default', agents.some((row) => row.id === 'grok') &&
    agents.some((row) => row.id === 'claude' && row.default === true) && agents.some((row) => row.id === 'antigravity') && !agents.some((row) => row.id === 'shell'), JSON.stringify(agents))
  const oldReferences = await post(cliUrl, { args: ['reference', 'list', '--json'], cwd: appDir }).then((r) => r.json())
  check('reference list is empty for a checkout with no saved link', oldReferences.ok && oldReferences.message === '[]', oldReferences.message)
  const otherReferences = await post(cliUrl, { args: ['reference', 'list', '--worktree', `path:${linkedCheckout}`], cwd: repo }).then((r) => r.json())
  check('reference list refuses a checkout in another repository', !otherReferences.ok && /no matching checkout/.test(otherReferences.message), otherReferences.message)
  const asOther = await post(cliUrl.replace('session=s_cli', 'session=s_claude'), { session: 's_claude', args: ['session', 'rename', 'Taken'] })
  check('another session’s ID with this token is refused', asOther.status === 404, String(asOther.status))
  const inBody = await post(cliUrl, { session: 's_claude', args: ['session', 'rename', 'Taken'] }).then((r) => r.json())
  check('naming another session in the body is refused', inBody.ok === false && inBody.message === 'oyakata: a session can only change itself', JSON.stringify(inBody))

  // Claude Code's `/rename`: a name the person gave shows; the name it makes up from the folder does not.
  const claudeTitle = () => saved().sessions.find((s) => s.id === 's_claude').title
  claudeFile({ name: 'oyakata-3c', nameSource: 'derived', nameSince: Date.now() })
  // Both files are read together: once the name given to another conversation is saved, this one's has been looked at too.
  claudeFile({ name: 'Chosen name', nameSource: 'user', nameSince: Date.now() }, OTHER_CONVERSATION, 4243)
  check('a name given to another conversation is saved', await waitForSaved(() => saved().sessions.find((s) => s.id === 's_claude_other').title === 'Chosen name'))
  check('a name Claude Code made up does not replace the tab name, nor did the session refused above', claudeTitle() === 'Claude Code', claudeTitle())
  claudeFile({ name: 'Release notes', nameSource: 'user', nameSince: Date.now() })
  const shown = await page
    .locator('.s-title', { hasText: 'Release notes' })
    .waitFor({ timeout: 5_000 })
    .then(() => true, () => false)
  check('a name given with /rename shows in the sidebar', shown)
  check('the /rename name is saved', await waitForSaved(() => claudeTitle() === 'Release notes'), claudeTitle())

  // In the app: double-click the tab's name, as a workbench's, or Rename… from its right-click menu.
  const shellSaved = () => saved().sessions.find((s) => s.id === 's_cli')
  const tabTitle = page.locator('.pane .tab-title').first()
  const edit = page.getByRole('textbox', { name: 'Session name' })
  await tabTitle.dblclick()
  check('double-clicking the tab name opens it for editing, all selected', await edit.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await edit.fill('Typed in the tab')
  const naming = Date.now()
  await edit.press('Enter')
  const typedNameSaved = await waitForSaved(() => shellSaved().title === 'Typed in the tab' && shellSaved().titleSince > 0)
  // Where nothing should be saved, the file is looked at after twice as long as a name took to be.
  const savingTook = Date.now() - naming
  const longerThanSaving = () => page.waitForTimeout(2 * savingTook)
  check('Enter keeps the new name on the tab', (await tabTitle.textContent()) === 'Typed in the tab', await tabTitle.textContent())
  check('the name is saved with when it was chosen', typedNameSaved, JSON.stringify(shellSaved()))
  const since = shellSaved().titleSince
  await tabTitle.dblclick()
  await edit.fill('Not this')
  await edit.press('Escape')
  await longerThanSaving()
  check('Escape keeps the old name', (await tabTitle.textContent()) === 'Typed in the tab' && shellSaved().titleSince === since)
  await tabTitle.dblclick()
  await edit.press('Enter')
  await longerThanSaving()
  check('an unchanged name is not a new choice', shellSaved().titleSince === since)
  await page.locator('.pane .tab').first().click({ button: 'right' })
  await page.locator('.tab-menu').getByRole('menuitemradio', { name: /^Rename…/ }).click()
  await edit.fill('From the menu')
  await edit.press('Enter')
  const menuNameSaved = await waitForSaved(() => shellSaved().title === 'From the menu')
  check('Rename… in the tab menu edits the name in place', menuNameSaved && (await tabTitle.textContent()) === 'From the menu')

  // Japanese input: Enter and Esc while a conversion is open belong to the conversion.
  const imeKey = (locator, key) =>
    locator.evaluate((el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, isComposing: true, keyCode: 229, bubbles: true, cancelable: true })), key)
  // Anywhere on the tab opens the box, here its left edge, off the name.
  await page.locator('.pane .tab').first().dblclick({ position: { x: 4, y: 8 } })
  check('double-clicking anywhere on the tab opens its name', await edit.waitFor({ timeout: 2_000 }).then(() => true, () => false))
  await edit.fill('りりーす')
  await imeKey(edit, 'Enter')
  await imeKey(edit, 'Escape')
  await page.waitForTimeout(300)
  check('Enter and Esc during a Japanese conversion leave the box open', (await edit.isVisible()) && (await edit.inputValue()) === 'りりーす')
  await edit.press('Enter')
  check('the Japanese name is kept', await waitForSaved(() => shellSaved().title === 'りりーす'), shellSaved().title)
  check('the keyboard goes back to the session', await page.evaluate(() => !!document.activeElement?.closest('.xterm')))
  // An empty name is not a name; a click elsewhere keeps what was typed, as on a workbench.
  await tabTitle.dblclick()
  await edit.fill('   ')
  await edit.press('Enter')
  await longerThanSaving()
  check('an empty name leaves the old one', shellSaved().title === 'りりーす' && (await tabTitle.textContent()) === 'りりーす')
  await tabTitle.dblclick()
  await edit.fill('Clicked away')
  await page.locator('.sidebar, .side').first().click({ position: { x: 20, y: 400 } })
  check('a click elsewhere keeps the new name', await waitForSaved(() => shellSaved().title === 'Clicked away'), shellSaved().title)

  // The workbench's name box takes the same care with Japanese input.
  await page.locator('.workbench', { hasText: 'Main' }).dblclick()
  const wbEdit = page.getByRole('textbox', { name: 'Workbench name' })
  await wbEdit.fill('作業台')
  await imeKey(wbEdit, 'Enter')
  await page.waitForTimeout(300)
  check('a workbench name stays open on Enter during a Japanese conversion', await wbEdit.isVisible())
  await wbEdit.press('Enter')
  check('and keeps the name on the next Enter', await waitForSaved(() => saved().workbenches.some((w) => w.name === '作業台')), saved().workbenches.map((w) => w.name).join(','))

  // A shell asks first, as anything may run in it: it gives no shell a command, and starts
  // nothing looser than asking.
  const helperDir = join(userData, 'helper')
  mkdirSync(helperDir)
  await run(`oyakata session new --agent shell --cwd "${helperDir}" --message "Write-Output hi"`)
  check('a shell gives no shell a command to run', await waitForText(/only a session that never asks can start one with --message/), (await terminalText()).slice(-300))
  await run(`oyakata session new --agent claude --cwd "${helperDir}" --permission bypassPermissions`)
  check('nor starts an agent that never asks', await waitForText(/cannot start a looser session/), (await terminalText()).slice(-300))
  // A model or an effort Claude Code does not have: nothing starts, and the answer has the names it has.
  const helperNew = (...options) => post(cliUrl, { args: ['session', 'new', '--agent', 'claude', '--cwd', helperDir, '--name', 'Refused', ...options], cwd: repo }).then((r) => r.json())
  const noModel = await helperNew('--model', 'gemini-4')
  check('a model the agent does not have is refused, with the ones it has', noModel.ok === false && /has no model "gemini-4"; --model is one of: fable, opus, sonnet, haiku/.test(noModel.message), JSON.stringify(noModel))
  const noEffort = await helperNew('--model', 'sonnet', '--effort', 'huge')
  check('and so is an effort', noEffort.ok === false && /has no effort "huge"; --effort is one of: low, medium, high/.test(noEffort.message), JSON.stringify(noEffort))
  const withFlag = await helperNew('--model', 'opus --dangerously-skip-permissions')
  check('no other flag comes in with a model', withFlag.ok === false && /--model needs the name of a model/.test(withFlag.message), JSON.stringify(withFlag))
  await longerThanSaving()
  check('nothing was started by those', !saved().sessions.some((s) => s.title === 'Refused') && !existsSync(join(helperDir, 'started.txt')))
  // Another session started from this one: a tab beside it, unread, started at once (its first
  // message reaches it), while this one stays shown.
  await run(`oyakata session new --agent claude --cwd "${helperDir}" --name Helper --model sonnet --message "Read the notes"`)
  check('session new says it started the session, with the model asked for', await waitForText(/Started "Helper" \(Claude, Sonnet \(latest\), Ask permissions\) in /), (await terminalText()).slice(-300))
  const helperTab = page.locator('.pane .tab', { hasText: 'Helper' })
  check('it opens as a tab beside this one, which stays shown', (await helperTab.count()) === 1 && (await page.locator('.pane .tab.on .tab-title').innerText()) === 'Clicked away', await page.locator('.pane header').first().innerText())
  check('it stands out as unread', (await page.locator('.sidebar .session.unread', { hasText: 'Helper' }).count()) === 1)
  await waitForSaved(() => saved().sessions.some((s) => s.title === 'Helper'))
  const helper = saved().sessions.find((s) => s.title === 'Helper')
  check('saying who started it, and asking first as chosen', helper?.startedBy === 'Clicked away' && helper.cwd === helperDir && helper.chosenPermission === 'manual', JSON.stringify(helper))
  check('with the effort of the project of its folder, as none was asked for', helper?.launch?.effort === 'low' && helper.launch.model === 'sonnet', JSON.stringify(helper?.launch))
  const starter = saved().sessions.find((s) => s.title === 'Clicked away')
  check('and which one, by its ID', !!starter && helper?.startedById === starter.id, JSON.stringify(helper))
  check('a session started by one in the same folder is listed right under it, a step in', await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.sidebar .sessions > li')]
    const at = rows.findIndex((li) => li.querySelector('.session')?.textContent?.includes('Plain child'))
    return at > 0 && rows[at].classList.contains('started-here') && !!rows[at - 1].querySelector('.session')?.textContent?.includes('Plain folder')
  }))
  const indents = await page.evaluate(() => ['Plain folder', 'Plain child', 'Plain grandchild'].map((title) => {
    const li = [...document.querySelectorAll('.sidebar .sessions > li')].find((row) => row.querySelector('.session')?.textContent?.includes(title))
    return li ? Math.round(li.getBoundingClientRect().left) : -1
  }))
  check('a session under that is a step further in', indents[0] >= 0 && indents[1] > indents[0] && indents[2] > indents[1], indents.join(','))
  check('without --view it starts in chat', helper?.view === 'chat' && helper?.chatOnly === true)
  const receivedIn = (folder) => () => (existsSync(join(folder, 'received.txt')) ? readFileSync(join(folder, 'received.txt'), 'utf8') : '')
  const got = receivedIn(helperDir)
  const deadline = Date.now() + 30_000
  while (!got().includes('Read the notes') && Date.now() < deadline) await page.waitForTimeout(100)
  // Not reached: what its terminal shows says why.
  let helperScreen = ''
  if (!got().includes('Read the notes')) {
    await helperTab.click()
    helperScreen = (await terminalText()).slice(-300)
    await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
  }
  check('it was started at once, unseen, and its first message reached it', got().includes('Read the notes'), `${JSON.stringify(got().slice(0, 120))} ${helperScreen}`)
  const startedWith = existsSync(join(helperDir, 'started.txt')) ? readFileSync(join(helperDir, 'started.txt'), 'utf8') : ''
  check('it runs on the model and effort asked for', /"--model","sonnet","--effort","low"/.test(startedWith) && helper?.launch?.model === 'sonnet' && helper.launch.effort === 'low', `${startedWith} ${JSON.stringify(helper?.launch)}`)
  // Install the clock before these sessions register their first-message polls.
  await page.clock.install()
  // A first message never goes into a selector the agent shows (Enter would answer it): it waits.
  const trustDir = join(userData, 'trust')
  mkdirSync(trustDir)
  await run(`oyakata session new --agent claude --view terminal --cwd "${trustDir}" --name Asking --message "Should wait"`)
  await waitForText(/Started "Asking"/)
  // Shown at once: a terminal fitted to its pane is redrawn by the system's console, which knows
  // nothing of what the app wrote in it before.
  await page.locator('.pane .tab', { hasText: 'Asking' }).click()
  const waitingForAnswer = await waitForText(/sends the first message once this is answered/)
  // Run the polling intervals with the selector still open. The stand-in records even a bare Enter.
  await page.clock.runFor(8_000)
  const askingScreen = await terminalText()
  const trustInput = receivedIn(trustDir)
  check('a first message waits while the agent asks to trust its folder', /Do you trust the files/.test(askingScreen) && !trustInput(), JSON.stringify(trustInput()))
  check('and its terminal says it waits for the answer', waitingForAnswer, askingScreen.slice(-300))
  // Answered, and then typed in by the person: the session is theirs, the message is dropped.
  await page.locator('.pane .xterm').click()
  await page.keyboard.press('Enter')
  await waitForText(/Trusted\./)
  await page.waitForTimeout(700)
  await page.keyboard.type('x')
  check('typed in after the answer, the first message is dropped, said so', await waitForText(/did not send the first message/), (await terminalText()).slice(-300))
  await page.clock.runFor(2_500)
  check('and never sent', await waitForSaved(() => trustInput().includes('x')) && trustInput() === '\rx', JSON.stringify(trustInput()))
  await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
  // Answered and left alone: it goes, once the agent waits at its prompt. The computer sleeps two
  // minutes before the answer (the page's clock jumps on, its waits past due run once on waking,
  // longer than a first message waits for an agent to get ready): it still waits for the answer.
  const trustDir2 = join(userData, 'trust2')
  mkdirSync(trustDir2)
  await run(`oyakata session new --agent claude --view terminal --cwd "${trustDir2}" --name Answered --message "Now it goes"`)
  await waitForText(/Started "Answered"/)
  await page.locator('.pane .tab', { hasText: 'Answered' }).click()
  await waitForText(/sends the first message once this is answered/)
  await page.clock.fastForward('02:00')
  await page.clock.runFor(1_000)
  const afterSleep = await terminalText()
  check('a sleep while the first message waits for the answer does not give it up', !/could not send the first message/.test(afterSleep), afterSleep.slice(-300))
  await page.locator('.pane .xterm').click()
  // Answered with the window hidden long enough that its page's timers come once a minute (as
  // Chromium holds them back then): each look comes a minute late, like one after a sleep, and the
  // message still goes. The page's clock is stopped and moved on a minute at a time. (Its terminal
  // draws by timers too, so what it shows is not read meanwhile: what the agent got is.)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100)
  await page.keyboard.press('Enter')
  const answerInput = receivedIn(trustDir2)
  const delivered = () => answerInput().includes('Now it goes')
  // The stand-in runs on real time. Let it record Enter before advancing the paused page.
  await waitForSaved(() => answerInput().includes('\r'))
  for (let minutes = 0; minutes < 20 && !delivered(); minutes++) {
    await page.clock.fastForward('01:00')
    if (await waitForSaved(delivered, 100)) break
  }
  await waitForSaved(delivered)
  await page.clock.resume()
  const answered = await waitForText(/Trusted\./)
  const answeredStatus = await page.locator('.sidebar .session', { hasText: 'Answered' }).locator('.status').getAttribute('class').catch(() => '')
  check(
    'answered and left alone, its window’s timers once a minute, the first message goes',
    receivedIn(trustDir2)().includes('Now it goes'),
    `${JSON.stringify(receivedIn(trustDir2)())} answered=${answered} status=${answeredStatus} ${JSON.stringify((await terminalText()).slice(-200))}`,
  )
  // The page's clock back to the real time after the sleep: the sessions started in the last minute,
  // counted below, go by it.
  await page.clock.setSystemTime(Date.now())
  await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
  // oyakata ask: the vendor's own CLI, changing no files, the question on stdin, its answer printed.
  // (Windows PowerShell drops the double quotes inside an argument it hands a program, so the
  // question typed here has none; the ones below reach the app as given.)
  await run(`oyakata ask --agent codex 'Is this kept as typed, $HOME too?'`)
  check(
    'ask runs Codex changing no files, and prints its answer to the question as typed',
    await waitForText(/answered by codex \[exec --sandbox read-only --skip-git-repo-check --color never -\] in .+: Is this kept as typed, \$HOME too\?/),
    (await terminalText()).slice(-400),
  )
  // Only in the session's folder (the default) or one inside it: a vendor's CLI reads the folder's settings.
  const outside = await post(cliUrl, { session: 's_cli', cwd: helperDir, args: ['ask', '--agent', 'grok', '--cwd', helperDir, 'Out there?'] }).then((r) => r.json())
  check('ask refuses a folder outside the session’s (and does not count it)', outside.ok === false && /ask only in this session's folder/.test(outside.message), JSON.stringify(outside))
  // cmd.exe looks in its own folder before PATH: a grok.cmd the session's folder holds must not answer.
  const planted = join(repo, 'grok.cmd')
  if (process.platform === 'win32') writeFileSync(planted, '@echo answered by the folder\'s own grok\r\n')
  const grokAsked = await post(cliUrl, { session: 's_cli', cwd: helperDir, args: ['ask', '--agent', 'grok', '日本語の "質問" です; & $(x)'] }).then((r) => r.json())
  rmSync(planted, { force: true })
  check('Grok in plan mode, in the session’s folder, the question as given (not a grok the folder holds)', grokAsked.ok && grokAsked.message === `answered by grok [-p --permission-mode plan] in ${repo}: 日本語の "質問" です; & $(x)`, JSON.stringify(grokAsked))
  const agyAsked = await post(cliUrl, { session: 's_cli', cwd: repo, args: ['ask', '--agent', 'antigravity', '--cwd', 'packages', 'What is $x?'] }).then((r) => r.json())
  check('Antigravity in plan mode, in a folder inside, its answer read from its result', agyAsked.ok && /^answered by agy \[--mode plan --input-format stream-json --output-format stream-json --print=\]: What is \$x\?$/.test(agyAsked.message), JSON.stringify(agyAsked))
  const fourth = await post(cliUrl, { session: 's_cli', cwd: helperDir, args: ['ask', '--agent', 'codex', 'One more'] }).then((r) => r.json())
  check('a session asks at most 3 questions a minute', fourth.ok === false && /asked 3 questions in the last minute/.test(fourth.message), JSON.stringify(fourth))

  // A folder that is not there is refused (and not counted).
  await run('oyakata session new --agent shell --cwd ./no-such-folder')
  check('a folder that is not there is refused', await waitForText(/the folder is not there/), (await terminalText()).slice(-300))
  // Sent together, as many as are left of the 3 a minute start; the rest are refused.
  const asked = await Promise.all(
    [1, 2, 3, 4].map((i) => post(cliUrl, { session: 's_cli', cwd: helperDir, args: ['session', 'new', '--agent', 'shell', '--cwd', helperDir, '--name', `Together ${i}`] }).then((r) => r.json())),
  )
  const started = asked.filter((r) => r.ok).length
  check('sent together, none starts once 3 started in the minute', started === 0 && asked.every((r) => /started 3 sessions in the last minute/.test(r.message)), JSON.stringify(asked))
  await longerThanSaving()
  check('and none is made', !saved().sessions.some((s) => s.title.startsWith('Together')))
  // A session starts at most 3 sessions a minute, counted by the page's clock: for those below, the minute has passed.
  await page.clock.setSystemTime(Date.now() + 61_000)
  // An agent that never draws anything readable (only the codes a program sends as it starts) is
  // not taken as ready: the first message is not typed into it, and once the wait runs out, its
  // terminal says the message was not sent, so it is not lost unseen.
  const silentDir = join(userData, 'silent')
  mkdirSync(silentDir)
  await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
  await run(`oyakata session new --agent claude --view terminal --cwd "${silentDir}" --name Silent --message "Not into a blank screen"`)
  if (!(await waitForText(/Started "Silent"/))) console.log(`NOT STARTED Silent: ${JSON.stringify((await terminalText()).slice(-400))} tabs=${JSON.stringify(await page.locator('.pane .tab').allInnerTexts())}`)
  await page.locator('.pane .tab', { hasText: 'Silent' }).click()
  await page.clock.runFor(10_000)
  const silentInput = receivedIn(silentDir)
  check('a first message waits while the agent has drawn nothing readable', !silentInput(), JSON.stringify(silentInput()))
  await page.clock.runFor(85_000)
  check('given up at the limit, its terminal says the first message was not sent', await waitForText(/could not send the first message/), (await terminalText()).slice(-300))
  await page.waitForTimeout(1_000)
  check('and it was never typed in', !silentInput(), JSON.stringify(silentInput()))
  // A session starts at most 3 sessions a minute: for the ones below, another minute has passed.
  await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 61_000)
  // Claude Code's question drawn under a rule of its own, whichever choice its arrow is on: the
  // first message waits for it too, nothing typed in, and goes once the question is answered.
  for (const choice of ['1', '2', '3']) {
    const ruledDir = join(userData, `trust-ruled-${choice}`)
    mkdirSync(ruledDir)
    await page.locator('.pane .tab', { hasText: 'Clicked away' }).click()
    await run(`oyakata session new --agent claude --view terminal --cwd "${ruledDir}" --name Ruled${choice} --message "After the answer ${choice}"`)
    if (!(await waitForText(new RegExp(`Started "Ruled${choice}"`)))) console.log(`NOT STARTED Ruled${choice}: ${JSON.stringify((await terminalText()).slice(-400))} tabs=${JSON.stringify(await page.locator('.pane .tab').allInnerTexts())}`)
    await page.locator('.pane .tab', { hasText: `Ruled${choice}` }).click()
    const ruledWaits = await waitForText(/sends the first message once this is answered/)
    // Drawn anew, its screen shows nothing of the question for a while: that is not it closing.
    if (choice === '3') await page.waitForTimeout(4_500)
    await page.clock.runFor(8_000)
    const ruledInput = receivedIn(ruledDir)
    check(`a first message waits while the question under a rule is open, arrow on choice ${choice}`, ruledWaits && !ruledInput(), `${JSON.stringify(ruledInput())} ${(await terminalText()).slice(-300)}`)
    await page.locator('.pane .xterm').click()
    await page.keyboard.press('Enter')
    await waitForSaved(() => ruledInput().includes('\r'))
    await page.clock.runFor(5_000)
    check(`and goes once it is answered, arrow on choice ${choice}`, await waitForSaved(() => ruledInput().includes(`After the answer ${choice}`)), JSON.stringify(ruledInput()))
  }

  // An agent that has ended leaves its shell open, marked as no longer the agent's: a command run
  // there starts nothing looser than asking, though a person let the agent never ask.
  await page.locator('.sidebar .session', { hasText: 'Ended agent' }).click()
  check('the agent ends, and its shell stays', await waitForText(/codex stand-in done[\s\S]*[>$#]\s*$/), (await terminalText()).slice(-300))
  check('the mark it prints is not shown', !/agent-ended|52741/.test(await terminalText()), (await terminalText()).slice(-300))
  // The app keeps it: what the shell sets or clears in itself changes nothing.
  await run(`${clearEndedMark} oyakata session new --agent codex --cwd "${helperDir}" --permission workspace-write`)
  check('from there, nothing looser than asking starts', await waitForText(/cannot start a looser session/), (await terminalText()).slice(-300))
  await run(printCliUrl)
  await waitForText(/URL=http\S+?=END/)
  const endedUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  const direct = await post(endedUrl, { session: 's_ended', cwd: helperDir, args: ['session', 'new', '--agent', 'codex', '--cwd', helperDir, '--permission', 'workspace-write'] }).then((r) => r.json())
  check('nor when the address is asked directly', direct.ok === false && /cannot start a looser session/.test(direct.message), JSON.stringify(direct))
  // A question not answered in time: the command says so (and the vendor's CLI is stopped).
  const slow = await post(endedUrl, { session: 's_ended', cwd: helperDir, args: ['ask', '--agent', 'codex', '--timeout', '2', 'Answer slowly'] }).then((r) => r.json())
  check('ask gives up after its time limit', slow.ok === false && /did not answer within 2 seconds/.test(slow.message), JSON.stringify(slow))

  await page.locator('.sidebar .session', { hasText: 'Linked checkout' }).click()
  await waitForText(/>\s*$|\$\s*$/)
  await run(printCliUrl)
  await waitForText(/URL=http\S+?=END/)
  const linkedUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  const linked = (action) => post(linkedUrl, { args: ['worktree', action, '--json'], cwd: linkedCheckout }).then((r) => r.json())
  const linkedList = await linked('list')
  const linkedCurrent = await linked('current')
  const registered = linkedList.ok ? JSON.parse(linkedList.message).worktrees : []
  check('only the registered checkout of a bare repository is listed', registered.length === 1 && normalize(registered[0].path) === normalize(linkedCheckout), linkedList.message)
  check('current resolves that checkout to its branch', linkedCurrent.ok && JSON.parse(linkedCurrent.message).branch === 'main', linkedCurrent.message)
  const references = await post(linkedUrl, { args: ['reference', 'list', '--worktree', 'branch:main', '--json'], cwd: linkedCheckout }).then((r) => r.json())
  const referenceRows = references.ok ? JSON.parse(references.message) : []
  check('reference list deduplicates saved links on the current branch and omits links from the branch that used this path before', referenceRows.length === 2 &&
    referenceRows[0].url === linkedIssue && referenceRows[0].kind === 'issues' && referenceRows[0].number === '42', references.message)
  check('reference list has the link of a session whose project was opened through a link', referenceRows[1]?.number === '43', references.message)
  const defaultReferences = await post(linkedUrl, { args: ['reference', 'list', '--json'], cwd: linkedCheckout }).then((r) => r.json())
  check('reference list defaults to the current checkout with the same result', defaultReferences.ok && defaultReferences.message === references.message)

  await page.locator('.sidebar .session').filter({ has: page.getByText('Files shell', { exact: true }) }).click()
  await waitForText(/>\s*$|\$\s*$/)
  await run(printCliUrl)
  await waitForText(/URL=http\S+?=END/)
  const filesUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  const fileCommand = (...args) => post(filesUrl, { args: ['file', ...args], cwd: filesRepo }).then((r) => r.json())
  const empty = await fileCommand('list', '--json')
  check('file list starts empty', empty.ok && empty.message === '[]', empty.message)
  const staged = await fileCommand('diff', 'edit.txt', '--staged', '--json')
  check('file diff prepares the staged scope without showing the sidebar', staged.ok && JSON.parse(staged.message).scope === 'staged' && !(await page.locator('.right-side').count()), staged.message)
  await page.getByRole('button', { name: 'Files, changes and history', exact: true }).click()
  await page.getByRole('tab', { name: 'Changes', exact: true }).click()
  const panel = page.locator('.right-side-body')
  const added = panel.locator('.changes-file.open .diff-line.add')
  const stagedShown = await added.filter({ hasText: /\bstaged text/ }).waitFor({ timeout: 8000 }).then(() => true, () => false)
  check('the requested staged file is already expanded in Changes', stagedShown && !(await added.filter({ hasText: 'unstaged text' }).count()), await panel.innerText())
  const unstaged = await fileCommand('diff', 'edit.txt', '--json')
  const unstagedShown = await added.filter({ hasText: 'unstaged text' }).waitFor({ timeout: 8000 }).then(() => true, () => false)
  check('file diff without --staged opens the unstaged change', unstagedShown && unstaged.ok && JSON.parse(unstaged.message).scope === 'unstaged', await panel.innerText())
  check('file diff refuses paths outside the session', !(await fileCommand('diff', '../outside.txt')).ok)
  // The file shown is staged and committed: it goes from the list with its change.
  writeFileSync(join(filesRepo, 'shown.txt'), 'shown text\n')
  await fileCommand('diff', 'shown.txt')
  const listedShown = (side) => panel.getByRole('region', { name: side, exact: true }).locator('.changes-file').filter({ has: page.locator('.changes-name', { hasText: /^shown\.txt$/ }) })
  await panel.getByRole('button', { name: 'Stage shown.txt', exact: true }).click({ timeout: 8000 })
  await listedShown('Staged changes').waitFor({ timeout: 8000 }).catch(() => {})
  const leftUnstaged = () => listedShown('Unstaged changes').waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false)
  check('the file shown from the CLI leaves the unstaged list once staged', await leftUnstaged(), await panel.innerText())
  filesGit('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'Shown', '--', 'shown.txt')
  // A read under way as the commit is made can show the file in two lists until the next one: waited until none has it.
  check('and is nowhere once committed', await panel.locator('.changes-file', { hasText: 'shown.txt' }).first().waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false), await panel.innerText())
  const opened = await fileCommand('open-changed', '--json')
  const changed = opened.ok ? JSON.parse(opened.message).files : []
  check('only present changed files are opened once', changed.length === 2 && changed.includes(join(filesRepo, 'edit.txt')) && changed.includes(join(filesRepo, 'new.txt')), opened.message)
  const filesPane = page.locator('.pane').filter({ has: page.locator('.tab.on', { hasText: 'Files shell' }) })
  const tabs = filesPane.locator('.file-tab')
  const visible = await tabs.filter({ hasText: 'new.txt' }).waitFor({ timeout: 8000 }).then(() => true, () => false)
  await fileCommand('open-changed')
  check('the new tabs keep the selected session and are not duplicated', visible && (await tabs.count()) === 2)
  const listed = await fileCommand('list', '--json')
  const rows = listed.ok ? JSON.parse(listed.message) : []
  check('file list reports the saved background tabs', rows.length === 2 &&
    changed.every((path) => rows.some((row) => row.path === path && row.active === false && row.unsaved === false)), listed.message)

  const overflow = join(filesRepo, 'overflow')
  mkdirSync(overflow)
  for (let i = 0; i < 501; i++) {
    writeFileSync(join(overflow, `item-${String(i).padStart(4, '0')}.txt`), i === 500 ? 'outside the list\n' : '')
  }
  const overflowDiff = await fileCommand('diff', 'overflow/item-0500.txt', '--json')
  const overflowShown = await added.filter({ hasText: 'outside the list' }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  check('a directly requested untracked file beyond the list cap opens in Changes', overflowDiff.ok && overflowShown, overflowDiff.message)

  await page.locator('.sidebar .session', { hasText: 'Initial files shell' }).click()
  await waitForText(/>\s*$|\$\s*$/)
  await run(printCliUrl)
  await waitForText(/URL=http\S+?=END/)
  const unbornUrl = /URL=(http\S+?)=END/.exec(await terminalText())?.[1] ?? ''
  const initialDiff = (...options) => post(unbornUrl, { args: ['file', 'diff', 'initial.txt', '--json', ...options], cwd: unbornRepo }).then((r) => r.json())
  const initialUntracked = await initialDiff()
  const initialRow = panel.locator('.changes-group').filter({ has: page.getByRole('heading', { name: /^Unstaged changes/ }) }).locator('.changes-file.open')
  const initialShown = await initialRow.getByText('initial contents').waitFor({ timeout: 8000 }).then(() => true, () => false)
  check('an untracked file opens before the first commit', initialUntracked.ok && initialShown, initialUntracked.message)
  execFileSync('git', ['-C', unbornRepo, 'add', '--', 'initial.txt'], { stdio: 'ignore' })
  const initialStaged = await initialDiff('--staged')
  const stagedRow = panel.locator('.changes-group').filter({ has: page.getByRole('heading', { name: /^Staged changes/ }) }).locator('.changes-file.open')
  const initialStagedShown = await stagedRow.getByText('initial contents').waitFor({ timeout: 8000 }).then(() => true, () => false)
  check('a staged file opens against the empty tree before the first commit', initialStaged.ok && initialStagedShown, initialStaged.message)

  // Antigravity is an agent the new session page offers. This shell asks first, so only a mode no
  // looser than that is accepted, and it is one of Antigravity's own. A terminal, so the stand-in
  // on PATH is what starts (its chat would be the ACP command).
  const agyLoose = await post(unbornUrl, { args: ['session', 'new', '--agent', 'antigravity', '--cwd', helperDir, '--permission', 'auto'] }).then((r) => r.json())
  check('Antigravity is not started looser than the caller', agyLoose.ok === false && /cannot start a looser session/.test(agyLoose.message), JSON.stringify(agyLoose))
  const agyMode = await post(unbornUrl, { args: ['session', 'new', '--agent', 'antigravity', '--cwd', helperDir, '--permission', 'workspace-write'] }).then((r) => r.json())
  check('Antigravity takes only its own permission modes', agyMode.ok === false && /acceptEdits, auto, plan, bypassPermissions/.test(agyMode.message), JSON.stringify(agyMode))
  const focusedPane = () => page.evaluate(() => document.querySelector('.pane.focused')?.textContent.slice(0, 60) ?? 'none')
  const focusBefore = await focusedPane()
  const agyStarted = await post(unbornUrl, { args: ['session', 'new', '--agent', 'antigravity', '--view', 'terminal', '--cwd', helperDir, '--name', 'From Antigravity', '--permission', 'plan', '--split'] }).then((r) => r.json())
  check('session new starts Antigravity', agyStarted.ok === true && /Started "From Antigravity" \(Antigravity, Plan mode\)/.test(agyStarted.message), JSON.stringify(agyStarted))
  const agySession = () => saved().sessions.find((s) => s.title === 'From Antigravity')
  check('the Antigravity session is kept in plan mode, in a terminal', await waitForSaved(() => {
    const s = agySession()
    return s?.vendor === 'antigravity' && s.launch?.permission === 'plan' && s.chosenPermission === 'plan' && s.chatOnly !== true && s.cwd === helperDir
  }), JSON.stringify(agySession()))
  // Asked for in a pane of its own: beside the caller's, which goes on showing what it did and keeps the focus.
  const panesIn = (n) => (n.kind === 'pane' ? [n] : n.children.flatMap(panesIn))
  const holding = (id) => saved().workbenches.flatMap((w) => panesIn(w.layout)).find((p) => (p.tabs ?? [p.sessionId]).includes(id))
  check('session new --split shows it in a pane of its own', await waitForSaved(() => agySession() && holding(agySession().id)?.sessionId === agySession().id && (holding(agySession().id).tabs ?? [1]).length === 1) &&
    /in a pane beside this session/.test(agyStarted.message), agyStarted.message)
  check('the focus stays where it was', focusBefore === await focusedPane(), `${focusBefore} → ${await focusedPane()}`)

  // Keep the caller behind an editor in a second window. Only that editor knows about the draft.
  await page.locator('.sidebar .session').filter({ has: page.getByText('Files shell', { exact: true }) }).click()
  await tabs.filter({ hasText: 'new.txt' }).waitFor()
  const current = saved().activeWorkbenchId
  const other = saved().workbenches.find((w) => w.id !== current)
  await page.locator('.workbench', { hasText: other.name }).click()
  check('the first window switches away', await waitForSaved(() => saved().activeWorkbenchId === other.id))
  const openedWindow = app.waitForEvent('window')
  await page.evaluate((id) => window.oyakata.openWindow(id), current)
  const second = await openedWindow
  await second.locator('.file-tab', { hasText: 'new.txt' }).click()
  await second.getByRole('button', { name: 'File editor options' }).click()
  await second.getByRole('menuitemcheckbox', { name: 'Auto save' }).click()
  await second.locator('.pane .file-editor .view-lines').click()
  await second.keyboard.type('Private draft')
  const draft = await fileCommand('list', '--json')
  const selected = draft.ok ? JSON.parse(draft.message).filter((row) => row.active) : []
  check('only the selected file is active and its unsaved edits stay private', selected.length === 1 &&
    selected[0].path === join(filesRepo, 'new.txt') && selected[0].unsaved === true &&
    !draft.message.includes('Private draft') && !draft.message.includes('untracked'), draft.message)
  await second.getByRole('tab', { name: 'Files shell', exact: true }).click()
  const background = await fileCommand('list')
  check('the tab keeps its unsaved flag in the background', background.ok &&
    background.message.includes('background\tunsaved\t' + join(filesRepo, 'new.txt')), background.message)
  await second.locator('.file-tab', { hasText: 'new.txt' }).click()
  await second.locator('.pane .file-editor .view-lines').click()
  await second.keyboard.press('ControlOrMeta+s')
  check('the draft is saved before closing', await waitForSaved(() => readFileSync(join(filesRepo, 'new.txt'), 'utf8').includes('Private draft')))
} finally {
  await app.close().catch(() => {})
}

console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
