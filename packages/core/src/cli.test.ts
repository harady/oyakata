import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BROWSER_ACCESS_WAIT_MS } from './browserCommand.ts'
import { cliAnswerMs } from './cli.ts'
import {
  addSession,
  addStartedSession,
  SPLIT_PANES_MAX,
  addWorkbench,
  applyCliRequest,
  CLI_HELP,
  cleanName,
  NAME_MAX,
  cliLauncherFiles,
  createInitialState,
  fileTabId,
  htmlPreviewTabId,
  listFileTabs,
  pane,
  paneHolding,
  panesOf,
  parseCliArgs,
  parseState,
  SESSION_NEW_AGENTS,
  sessionNewPermission,
  readAgentEndedMark,
  drawsText,
  AGENT_ENDED_MARK,
  sessionNewRefusal,
  sessionPermissionLevel,
  setActiveWorkbench,
  setLaunchOptions,
  tabsOf,
  withCliEnv,
  workbenchForSession,
  type AppState,
} from './index.ts'

test('parseCliArgs reads the rename commands', () => {
  assert.deepEqual(parseCliArgs(['session', 'rename', 'Fix login']), { kind: 'session-rename', name: 'Fix login' })
  assert.deepEqual(parseCliArgs(['session', 'rename', 'Fix', 'login']), { kind: 'session-rename', name: 'Fix login' })
  assert.deepEqual(parseCliArgs(['workbench', 'rename', '--name', 'Release']), { kind: 'workbench-rename', name: 'Release' })
  assert.deepEqual(parseCliArgs(['workbench', 'rename', '--name=Release week']), { kind: 'workbench-rename', name: 'Release week' })
  assert.deepEqual(parseCliArgs(['session', 'rename', '  two\nlines  ']), { kind: 'session-rename', name: 'two lines' })
})

test('parseCliArgs answers help and mistakes without asking the app', () => {
  assert.deepEqual(parseCliArgs([]), { ok: true, message: CLI_HELP })
  assert.deepEqual(parseCliArgs(['--help']), { ok: true, message: CLI_HELP })
  assert.equal((parseCliArgs(['session', 'rename']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'rename', '--name']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'delete', 'x']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'rename', 3]) as { ok: boolean }).ok, false)
  // Both forms at once: refused rather than dropping a part.
  assert.equal((parseCliArgs(['session', 'rename', 'foo', '--name', 'bar']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'rename', '--name', 'bar', 'foo']) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'rename', '--name=a', '--name=b']) as { ok: boolean }).ok, false)
})

test('names from the command are cleaned like every other name', () => {
  assert.deepEqual(parseCliArgs(['session', 'rename', 'a\u0007b\tc']), { kind: 'session-rename', name: 'a b c' })
  assert.equal((parseCliArgs(['session', 'rename', 'x'.repeat(250)]) as { name: string }).name.length, NAME_MAX)
  assert.equal(cleanName(' \u0000 '), '')
  assert.equal(cleanName('担当・調査 A2'), '担当・調査 A2')
})

/** Two workbenches; the session is shown in the second one only. */
function twoWorkbenches(): { state: AppState; id: string } {
  let state = createInitialState()
  state = addWorkbench(state, 'Second')
  const added = addSession(state, { vendor: 'claude', cwd: '/work/api' })
  return { state: setActiveWorkbench(added.state, state.workbenches[0]!.id), id: added.session.id }
}

test('workbenchForSession prefers the workbench on screen, then any that shows the session', () => {
  const { state, id } = twoWorkbenches()
  assert.equal(workbenchForSession(state, id)?.name, 'Second')
  const both = { ...state, workbenches: state.workbenches.map((w, i) => (i === 0 ? { ...w, layout: state.workbenches[1]!.layout } : w)) }
  assert.equal(workbenchForSession(both, id)?.name, 'Main')
  assert.equal(workbenchForSession(setActiveWorkbench(both, both.workbenches[1]!.id), id)?.name, 'Second')
  assert.equal(workbenchForSession(state, 'nope'), null)
})

test('file list accepts only an optional --json and cannot target another workbench', () => {
  assert.deepEqual(parseCliArgs(['file', 'list']), { kind: 'file-list', json: false })
  assert.deepEqual(parseCliArgs(['file', 'list', '--json']), { kind: 'file-list', json: true })
  for (const args of [['other'], ['--workbench', 'Main'], ['--staged'], ['--json', '--json'], ['--']]) {
    const reply = parseCliArgs(['file', 'list', ...args])
    assert.ok('ok' in reply && !reply.ok)
  }
})

test('file list uses the caller’s workbench, in pane and tab order, even behind a file', () => {
  const { state, id } = twoWorkbenches()
  state.workbenches[0]!.layout = pane(fileTabId('/elsewhere'))
  const first = fileTabId('/first')
  const draft = fileTabId('/draft')
  const last = fileTabId('/two\nlines')
  state.workbenches[1]!.layout = {
    kind: 'split', id: 'split', direction: 'row', sizes: [0.5, 0.5],
    children: [
      { ...pane(first), tabs: [id, first, 'web:site', htmlPreviewTabId('/preview'), draft] },
      pane(last),
    ],
  }
  const visited: string[] = []
  const reply = listFileTabs(state, id, true, (path) => {
    visited.push(path)
    return path === '/draft'
  })
  assert.ok(reply.ok)
  assert.deepEqual(visited, ['/first', '/draft', '/two\nlines'])
  assert.deepEqual(JSON.parse(reply.message), [
    { path: '/first', active: true, unsaved: false },
    { path: '/draft', active: false, unsaved: true },
    { path: '/two\nlines', active: true, unsaved: false },
  ])
  assert.equal(listFileTabs(state, id, false, (path) => path === '/draft').message,
    'active\tsaved\t/first\nbackground\tunsaved\t/draft\nactive\tsaved\t/two lines')
})

test('file list distinguishes an empty list from a missing caller or workbench', () => {
  const { state, id } = twoWorkbenches()
  const noFiles = () => assert.fail('no editor should be queried')
  assert.deepEqual(listFileTabs(state, id, true, noFiles), { ok: true, message: '[]' })
  assert.deepEqual(listFileTabs(state, id, false, noFiles), { ok: true, message: 'No file tabs open' })
  assert.equal(listFileTabs({ ...state, sessions: [] }, id, true, noFiles).ok, false)
  assert.equal(listFileTabs({ ...state, workbenches: [] }, id, true, noFiles).ok, false)
})

test('applyCliRequest renames the session and its workbench', () => {
  const { state, id } = twoWorkbenches()
  const renamed = applyCliRequest(state, id, { kind: 'session-rename', name: 'Login fix' }, 5000)
  assert.equal(renamed.reply.ok, true)
  assert.equal(renamed.state.sessions[0]!.title, 'Login fix')
  assert.equal(renamed.state.sessions[0]!.titleSince, 5000)
  const wb = applyCliRequest(state, id, { kind: 'workbench-rename', name: 'Auth' }, 5000)
  assert.deepEqual(wb.reply, { ok: true, message: 'Renamed the workbench "Second" to "Auth"' })
  assert.deepEqual(wb.state.workbenches.map((w) => w.name), ['Main', 'Auth'])
  assert.equal(applyCliRequest(state, 'gone', { kind: 'session-rename', name: 'x' }, 5000).reply.ok, false)
})

test('the launcher script holds no paths, and no batch file is written', () => {
  const files = cliLauncherFiles()
  assert.deepEqual(files.map((f) => f.name), ['oyakata'])
  assert.match(files[0]!.content, /^[\x00-\x7f]*$/)
  assert.match(files[0]!.content, /MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='\*' exec "\$OYAKATA_CLI_RUNTIME" "\$script" "\$@"/)
})

test('withCliEnv adds the variables and puts the folder first on the existing PATH key', () => {
  const input = { sessionId: 's1', url: 'http://x', runtime: 'C:\\アプリ\\Oyakata.exe', binDir: 'C:\\cli', delimiter: ';' }
  const env = withCliEnv({ Path: 'C:\\bin;C:\\tools', HOME: 'h' }, input)
  assert.equal(env.Path, 'C:\\cli;C:\\bin;C:\\tools')
  assert.equal(env.PATH, undefined)
  assert.equal(env.OYAKATA_SESSION_ID, 's1')
  assert.equal(env.OYAKATA_CLI_URL, 'http://x')
  assert.equal(env.OYAKATA_CLI_RUNTIME, 'C:\\アプリ\\Oyakata.exe')
  assert.equal(env.OYAKATA_CLI_PORT_FILE, undefined)
  assert.equal(withCliEnv({}, { ...input, portFile: 'C:\\data\\cli-port' }).OYAKATA_CLI_PORT_FILE, 'C:\\data\\cli-port')
  assert.equal(withCliEnv({ CODEX_DAEMON_SHUTDOWN_SOCKET: '1' }, input).CODEX_DAEMON_SHUTDOWN_SOCKET, undefined)
  // Run from a session of another app: its folder is not added twice.
  assert.equal(withCliEnv({ PATH: '/cli:/bin' }, { ...input, binDir: '/cli', delimiter: ':' }).PATH, '/cli:/bin')
})

test('parseCliArgs reads session new, with each option once', () => {
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'claude', '--cwd', '../docs', '--name', 'Docs  review', '--message=Look at the README', '--worktree', 'new']), {
    kind: 'session-new',
    agent: 'claude',
    cwd: '../docs',
    name: 'Docs review',
    message: 'Look at the README',
    worktree: 'new',
  })
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent=shell']), { kind: 'session-new', agent: 'shell' })
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'grok', '--view=chat']), { kind: 'session-new', agent: 'grok', view: 'chat' })
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'codex', '--view', 'terminal']), { kind: 'session-new', agent: 'codex', view: 'terminal' })
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'antigravity', '--permission', 'plan', '--view', 'chat']), {
    kind: 'session-new', agent: 'antigravity', permission: 'plan', view: 'chat',
  })
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'copilot']), { kind: 'session-new', agent: 'copilot' })
  const fails = (args: string[], words: string) => {
    const r = parseCliArgs(args)
    assert.ok('ok' in r && !r.ok && r.message.includes(words), `${args.join(' ')} → ${JSON.stringify(r)}`)
  }
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'claude', '--worktree', 'new', '--worktree-name', 'Fix login', '--from=origin/release']), {
    kind: 'session-new', agent: 'claude', worktree: 'new', worktreeName: 'fix-login', worktreeFrom: 'origin/release',
  })
  fails(['session', 'new', '--agent', 'claude', '--worktree-name', 'fix'], 'give --worktree new too')
  fails(['session', 'new', '--agent', 'claude', '--worktree', 'lane', '--from', 'main'], 'give --worktree new too')
  fails(['session', 'new', '--agent', 'claude', '--worktree', 'new', '--worktree-name', '\u4fee\u6b63'], '--worktree-name needs a name')
  for (const from of ['--force', 'main~1', '+x', 'a:b', '']) fails(['session', 'new', '--agent', 'claude', '--worktree', 'new', `--from=${from}`], '--from needs the name of a branch')
  fails(['session', 'new'], '--agent')
  fails(['session', 'new', '--agent', 'not-an-agent'], '--agent')
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'copilot', '--view', 'chat']), { kind: 'session-new', agent: 'copilot', view: 'chat' })
  fails(['session', 'new', '--agent', 'gemini', '--view', 'chat'], 'only start in a terminal')
  assert.ok(CLI_HELP.includes(`session new --agent <${SESSION_NEW_AGENTS.join('|')}>`))
  fails(['session', 'new', '--agent', 'claude', 'extra'], 'unexpected')
  fails(['session', 'new', '--agent', 'claude', '--color', 'red'], 'unknown option')
  fails(['session', 'new', '--agent', 'claude', '--name'], 'needs a value')
  fails(['session', 'new', '--agent', 'claude', '--name', 'a', '--name', 'b'], 'once')
  fails(['session', 'new', '--agent', 'claude', '--message', 'x'.repeat(20001)], 'longer')
  fails(['session', 'new', '--agent', 'claude', '--permission', 'a b'], 'permission')
  // The model and effort go on the agent's command line: a plain name each, never another flag.
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'claude', '--model', 'opus[1m]', '--effort=high']), { kind: 'session-new', agent: 'claude', model: 'opus[1m]', effort: 'high' })
  fails(['session', 'new', '--agent', 'claude', '--model', '--dangerously-skip-permissions'], '--model needs the name of a model')
  fails(['session', 'new', '--agent', 'claude', '--model', 'opus --permission-mode bypassPermissions'], '--model needs the name of a model')
  fails(['session', 'new', '--agent', 'codex', '--effort', 'high -s danger-full-access'], '--effort needs the name of an effort level')
  fails(['session', 'new', '--agent', 'codex', '--model', ''], '--model needs the name of a model')
  fails(['session', 'new', '--agent', 'claude', '--model', 'opus', '--model', 'sonnet'], 'once')
  fails(['session', 'new', '--agent', 'shell', '--model', 'opus'], 'a shell takes no --model')
  fails(['session', 'new', '--agent', 'copilot', '--effort', 'high'], 'copilot takes no --effort')
  fails(['session', 'new', '--agent', 'claude', '--view', 'other'], 'needs "chat" or "terminal"')
  fails(['session', 'new', '--agent', 'shell', '--view', 'chat'], 'only start in a terminal')
  assert.ok(CLI_HELP.includes('session new --agent'))
})

test('a session never starts one looser than itself', () => {
  // As a person chose it, and as it runs.
  const claude = (permission?: string) => ({ vendor: 'claude' as const, launch: permission ? { permission } : undefined, chosenPermission: permission })
  assert.deepEqual([undefined, 'plan', 'manual', 'acceptEdits', 'auto', 'bypassPermissions'].map((p) => sessionPermissionLevel(claude(p))), [1, 0, 1, 2, 3, 4])
  // What the agent reports of itself only lowers it: anything that can reach its hooks can report.
  assert.equal(sessionPermissionLevel({ vendor: 'claude', chosenPermission: 'auto', launch: { permission: 'bypassPermissions' } }), 3)
  assert.equal(sessionPermissionLevel({ vendor: 'claude', chosenPermission: 'bypassPermissions', launch: { permission: 'plan' } }), 0)
  assert.equal(sessionPermissionLevel({ vendor: 'claude', launch: { permission: 'bypassPermissions' } }), 1)
  // None chosen, and none set in the agent's settings: asking first, whatever the agent's own
  // default (Codex's runs commands).
  assert.equal(sessionPermissionLevel({ vendor: 'codex' }), 1)
  // None chosen: the default the person set in the agent's own settings.
  assert.equal(sessionPermissionLevel({ vendor: 'claude' }, { runs: 'bypassPermissions', own: 'bypassPermissions' }), 4)
  assert.equal(sessionPermissionLevel({ vendor: 'codex' }, { runs: 'full-access', own: 'full-access' }), 4)
  // A folder's settings came with the folder: they lower it, never raise it.
  assert.equal(sessionPermissionLevel({ vendor: 'claude' }, { runs: 'bypassPermissions' }), 1)
  assert.equal(sessionPermissionLevel({ vendor: 'claude' }, { runs: 'plan', own: 'bypassPermissions' }), 0)
  // One chosen, or a mode passed to it, wins over the settings as before (and is not raised by them).
  assert.equal(sessionPermissionLevel({ vendor: 'claude', chosenPermission: 'manual' }, { runs: 'bypassPermissions', own: 'bypassPermissions' }), 1)
  assert.equal(sessionPermissionLevel({ vendor: 'claude', launch: { permission: 'acceptEdits' } }, { runs: 'bypassPermissions', own: 'bypassPermissions' }), 2)
  // A shell: anything may run in it, an agent started by hand among them.
  assert.equal(sessionPermissionLevel({ vendor: 'shell' }), 1)
  // Asked for: refused when looser, kept when not.
  assert.ok('error' in sessionNewPermission(claude('manual'), { agent: 'claude', permission: 'bypassPermissions' }, {}))
  assert.ok('error' in sessionNewPermission(claude('acceptEdits'), { agent: 'codex', permission: 'full-access' }, {}))
  assert.deepEqual(sessionNewPermission(claude('auto'), { agent: 'claude', permission: 'acceptEdits' }, {}), { permission: 'acceptEdits' })
  assert.ok('error' in sessionNewPermission(claude('auto'), { agent: 'claude', permission: 'sideways' }, {}))
  // Not asked for: the default, or brought down to the caller's, and said so.
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'claude' }, {}), { permission: 'manual' })
  const down = sessionNewPermission(claude('acceptEdits'), { agent: 'claude' }, { permission: 'bypassPermissions' })
  assert.ok('permission' in down && down.permission === 'acceptEdits' && down.note?.includes('Bypass permissions'), JSON.stringify(down))
  // Where the agent's own settings cannot be read (on another machine), it is told a mode all the same, whatever they say there.
  for (const agent of ['claude', 'codex', 'grok', 'antigravity'] as const) {
    for (const mode of ['plan', 'manual', 'acceptEdits', 'auto', 'bypassPermissions']) {
      const told = sessionNewPermission(claude(mode), { agent }, {}, { started: {} })
      assert.ok('error' in told || told.permission, `${agent} from ${mode}: ${JSON.stringify(told)}`)
    }
  }
  const codex = sessionNewPermission(claude('manual'), { agent: 'codex' }, {})
  assert.ok('permission' in codex && codex.permission === 'read-only', JSON.stringify(codex))
  // The shell's mark that the agent ended is seen, also when cut in two.
  assert.equal(readAgentEndedMark('', `done\r\n${AGENT_ENDED_MARK}PS> `).seen, true)
  const half = readAgentEndedMark('', `done${AGENT_ENDED_MARK.slice(0, 9)}`)
  assert.deepEqual([half.seen, readAgentEndedMark(half.tail, `${AGENT_ENDED_MARK.slice(9)}PS> `).seen], [false, true])
  assert.equal(readAgentEndedMark('', '\x1b]52741;agent\x07').seen, false)
  // What a terminal or a shell sends as a program starts draws nothing; the agent's screen does.
  assert.equal(drawsText('\x1b[?9001h\x1b[?1004h'), false)
  assert.equal(drawsText('\x1b[?2004l\r\x1b[?2004h\x1b[?2004l\r\r\n'), false)
  assert.equal(drawsText('\x1b]0;claude\x07\x1b[?25l\x1b[2J\x1b[H'), false)
  assert.equal(drawsText('\x1b(B\x1b=\x1b]633;A\x1b\\'), false)
  assert.equal(drawsText('\x1b[1m> \x1b[0m'), true)
  assert.equal(drawsText('\x1b[38;5;174m╭───╮\x1b[39m'), true)
  // Where the agent has ended (its shell), no more than asking first, nor than the agent might.
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'claude', permission: 'acceptEdits', callerEnded: true }, {}))
  assert.deepEqual(sessionNewPermission(claude('bypassPermissions'), { agent: 'claude', callerEnded: true }, {}), { permission: 'manual' })
  const fromPlan = sessionNewPermission(claude('plan'), { agent: 'claude', callerEnded: true }, {})
  assert.ok('permission' in fromPlan && fromPlan.permission === 'plan', JSON.stringify(fromPlan))
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'shell', message: 'npm test', callerEnded: true }, {}))
  // Codex's workspace runs commands in its folder unasked: more than accepting edits.
  const codexFromEdits = sessionNewPermission(claude('acceptEdits'), { agent: 'codex' }, {})
  assert.ok('permission' in codexFromEdits && codexFromEdits.permission === 'read-only', JSON.stringify(codexFromEdits))
  assert.deepEqual(sessionNewPermission(claude('auto'), { agent: 'codex' }, {}), { permission: 'workspace-write' })
  assert.deepEqual(sessionNewPermission(claude('plan'), { agent: 'grok' }, {}), { permission: 'plan', note: 'in Plan mode, not the default Ask permissions, which would let it do more than this session may' })
  // Antigravity's modes are its own. A caller that may edit unasked is brought down to Accept edits,
  // not to its default Auto. Plan is kept only when asked for, or when nothing looser is allowed.
  assert.deepEqual(sessionNewPermission(claude('auto'), { agent: 'antigravity' }, {}), { permission: 'auto' })
  const agyDown = sessionNewPermission(claude('acceptEdits'), { agent: 'antigravity' }, {})
  assert.ok('permission' in agyDown && agyDown.permission === 'acceptEdits' && agyDown.note?.includes('Auto'), JSON.stringify(agyDown))
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'antigravity', permission: 'plan' }, {}), { permission: 'plan' })
  assert.ok('error' in sessionNewPermission(claude('manual'), { agent: 'antigravity', permission: 'auto' }, {}))
  const agyModes = sessionNewPermission(claude('auto'), { agent: 'antigravity', permission: 'workspace-write' }, {})
  assert.ok('error' in agyModes && agyModes.error.includes('acceptEdits, auto, plan, bypassPermissions'), JSON.stringify(agyModes))
  // Asking first has no Antigravity mode that asks: it is not dropped all the way to Plan. Ask for Plan.
  const agyAsk = sessionNewPermission(claude('manual'), { agent: 'antigravity' }, {})
  assert.ok('error' in agyAsk && agyAsk.error.includes('no permission mode'), JSON.stringify(agyAsk))
  // One the page offers only in a terminal has no modes: it starts, and takes no --permission.
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'copilot' }, {}), {})
  const copilotMode = sessionNewPermission(claude('manual'), { agent: 'copilot', permission: 'auto' }, {})
  assert.ok('error' in copilotMode && copilotMode.error.includes('takes no --permission'), JSON.stringify(copilotMode))
  // Its own default is not a mode the app knows, so a first message is only from a session that
  // never asks. Without one, it waits for a person to type, and may start.
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'goose' }, {}), {})
  assert.deepEqual(sessionNewPermission(claude('plan'), { agent: 'goose' }, {}), {})
  const gooseManual = sessionNewPermission(claude('manual'), { agent: 'goose', message: 'x' }, {})
  assert.ok('error' in gooseManual && gooseManual.error.includes('only a session that never asks'), JSON.stringify(gooseManual))
  const goosePlan = sessionNewPermission(claude('plan'), { agent: 'goose', message: 'x' }, {})
  assert.ok('error' in goosePlan && goosePlan.error.includes('only a session that never asks'), JSON.stringify(goosePlan))
  assert.deepEqual(sessionNewPermission(claude('bypassPermissions'), { agent: 'goose', message: 'x' }, {}), {})
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'goose', message: 'x', callerEnded: true }, {}))
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'goose', message: 'x' }, {}, {}, false))
  assert.ok('error' in sessionNewPermission(claude('plan'), { agent: 'codex' }, {}))
  // A caller none chose a mode for, its agent set by the person to never ask: the agent's default,
  // not brought down to read-only.
  const ownBypass = { caller: { runs: 'bypassPermissions', own: 'bypassPermissions' } }
  assert.deepEqual(sessionNewPermission({ vendor: 'claude' }, { agent: 'codex' }, {}, ownBypass), { permission: 'workspace-write' })
  // The one started starts in the default its own settings set, as it would started by hand.
  assert.deepEqual(sessionNewPermission({ vendor: 'claude' }, { agent: 'codex' }, {}, { ...ownBypass, started: { runs: 'full-access', own: 'full-access' } }), { permission: 'full-access' })
  assert.deepEqual(sessionNewPermission({ vendor: 'claude' }, { agent: 'claude' }, {}, { ...ownBypass, started: ownBypass.caller }), { permission: 'bypassPermissions' })
  // ... no looser than the caller, as before.
  const startedDown = sessionNewPermission(claude('acceptEdits'), { agent: 'claude' }, {}, { started: { runs: 'bypassPermissions' } })
  assert.ok('permission' in startedDown && startedDown.permission === 'acceptEdits' && startedDown.note?.includes('Bypass permissions'), JSON.stringify(startedDown))
  // Set only in the caller's folder: as before, asking first.
  const folderOnly = sessionNewPermission({ vendor: 'claude' }, { agent: 'codex' }, {}, { caller: { runs: 'bypassPermissions' } })
  assert.ok('permission' in folderOnly && folderOnly.permission === 'read-only', JSON.stringify(folderOnly))
  // A shell runs its command unasked: only a caller a person let do anything gives it one.
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'shell' }, {}), {})
  assert.ok('error' in sessionNewPermission(claude('auto'), { agent: 'shell', message: 'npm test' }, {}))
  assert.deepEqual(sessionNewPermission(claude('bypassPermissions'), { agent: 'shell', message: 'npm test' }, {}), {})
  assert.ok('error' in sessionNewPermission({ vendor: 'shell' }, { agent: 'shell', message: 'npm test' }, {}))
  assert.ok('error' in sessionNewPermission({ vendor: 'shell' }, { agent: 'claude', permission: 'bypassPermissions' }, {}))
  // An agent's first message starting with ! would run as a shell command, unasked.
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'claude', message: '  !rm -rf build' }, {}))
  // Control characters before it are dropped on the way, so they do not hide it.
  assert.ok('error' in sessionNewPermission(claude('bypassPermissions'), { agent: 'claude', message: '\x07\x1b!rm -rf build' }, {}))
  assert.deepEqual(sessionNewPermission(claude('manual'), { agent: 'claude', message: 'Fix the test! Then report.' }, {}), { permission: 'manual' })
})

test('what a person chose is kept apart from what the agent reports', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/w', title: 'A', launch: { permission: 'auto' } }).state
  const id = state.sessions[0]!.id
  assert.equal(state.sessions[0]!.chosenPermission, 'auto')
  // The agent says it runs without asking now: followed, but not taken as chosen.
  state = setLaunchOptions(state, id, { permission: 'bypassPermissions' })
  assert.deepEqual([state.sessions[0]!.launch?.permission, state.sessions[0]!.chosenPermission], ['bypassPermissions', 'auto'])
  assert.equal(sessionPermissionLevel(state.sessions[0]!), 3)
  // A person changes the model from its chip, the mode carried as it is: not taken as chosen.
  state = setLaunchOptions(state, id, { model: 'opus', permission: 'bypassPermissions' })
  assert.deepEqual([state.sessions[0]!.launch?.model, state.sessions[0]!.chosenPermission], ['opus', 'auto'])
  assert.equal(sessionPermissionLevel(state.sessions[0]!), 3)
  // A person picks a mode from its chip: chosen.
  state = setLaunchOptions(state, id, { permission: 'acceptEdits' }, true)
  assert.equal(state.sessions[0]!.chosenPermission, 'acceptEdits')
  // Kept across a restart.
  assert.equal(parseState(JSON.parse(JSON.stringify(state)))!.sessions[0]!.chosenPermission, 'acceptEdits')
})

test('a session starts at most 3 others a minute, and all of them together 5', () => {
  const t0 = 1_000_000
  const by = (who: string, ...ats: number[]) => ats.map((at) => ({ at, by: who }))
  assert.equal(sessionNewRefusal(by('a', t0, t0 + 1), 'a', t0 + 2), null)
  assert.ok(sessionNewRefusal(by('a', t0, t0 + 1, t0 + 2), 'a', t0 + 3)?.includes('3 sessions'))
  assert.equal(sessionNewRefusal(by('a', t0, t0 + 1, t0 + 2), 'a', t0 + 60_000), null)
  assert.ok(sessionNewRefusal([...by('a', t0, t0), ...by('b', t0, t0, t0)], 'c', t0 + 5)?.includes('5 sessions'))
})

test('a session started from another is a tab beside it, unread, and what is shown stays', () => {
  let state: AppState = createInitialState()
  state = addSession(state, { vendor: 'claude', cwd: '/work/app', title: 'Lead' }).state
  const lead = state.sessions[0]!
  const r = addStartedSession(state, lead.id, { id: 's_new', vendor: 'codex', cwd: '/work/app', title: 'Helper', launch: { permission: 'read-only' }, now: 5 })
  assert.deepEqual([r.session.unread, r.session.startedBy, r.session.launch, r.session.title], [true, 'Lead', { permission: 'read-only' }, 'Helper'])
  const holder = paneHolding(r.state.workbenches[0]!.layout, lead.id)!
  assert.deepEqual([holder.sessionId, tabsOf(holder)], [lead.id, [lead.id, 's_new']])
  // Without a name, it is named as any new session is; a shell keeps no launch options.
  const shell = addStartedSession(state, lead.id, { id: 's_sh', vendor: 'shell', cwd: '/work/web', launch: { permission: 'x' }, now: 6 }).session
  assert.deepEqual([shell.title, shell.launch], ['Shell · web', undefined])
})

test('session new --split shows it in a pane beside the caller, and as a tab where the workbench is full', () => {
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'claude', '--split']), { kind: 'session-new', agent: 'claude', split: true })
  let state: AppState = addSession(createInitialState(), { vendor: 'claude', cwd: '/work/app', title: 'Lead' }).state
  const lead = state.sessions[0]!
  const start = (id: string) => {
    const r = addStartedSession(state, lead.id, { id, vendor: 'codex', cwd: '/work/app', now: 5, split: true })
    state = r.state
    return r.shown
  }
  const panes = () => panesOf(state.workbenches[0]!.layout)
  // The empty pane first, then ones split off, with the caller shown in its own all along.
  const before = panes().length
  assert.ok(panes().some((p) => tabsOf(p).length === 0))
  assert.equal(start('s_1'), 'pane')
  assert.equal(panes().length, before)
  for (let n = before; n < SPLIT_PANES_MAX; n++) assert.equal(start(`s_${n}`), 'pane')
  assert.equal(panes().length, SPLIT_PANES_MAX)
  assert.ok(panes().every((p) => tabsOf(p).length === 1))
  assert.equal(start('s_last'), 'tab')
  assert.equal(panes().length, SPLIT_PANES_MAX)
  const holder = paneHolding(state.workbenches[0]!.layout, lead.id)!
  assert.deepEqual([holder.sessionId, tabsOf(holder)], [lead.id, [lead.id, 's_last']])
  // A caller on no workbench: it is shown nowhere, as without --split.
  assert.equal(addStartedSession(state, 's_gone', { id: 's_x', vendor: 'codex', cwd: '/work/app', now: 6, split: true }).shown, undefined)
})

test('parseCliArgs reads debug profile, with how long to measure', () => {
  assert.deepEqual(parseCliArgs(['debug', 'profile']), { kind: 'debug-profile', seconds: 60 })
  assert.deepEqual(parseCliArgs(['debug', 'profile', '--seconds', '20']), { kind: 'debug-profile', seconds: 20 })
  for (const bad of [['--seconds', '2'], ['--seconds', '301'], ['--seconds', 'x'], ['--seconds'], ['20']]) {
    const reply = parseCliArgs(['debug', 'profile', ...bad])
    assert.equal('ok' in reply && reply.ok, false, bad.join(' '))
  }
  assert.match(CLI_HELP, /debug profile/)
})

test('session new links the new session to an item by its number', () => {
  assert.deepEqual(parseCliArgs(['session', 'new', '--agent', 'claude', '--item', '3']), { kind: 'session-new', agent: 'claude', item: 3 })
  for (const bad of ['0', '-1', '2.5', 'three', '']) {
    const read = parseCliArgs(['session', 'new', '--agent', 'claude', '--item', bad])
    assert.ok('ok' in read && read.ok === false && /--item needs the number of an item/.test(read.message), bad)
  }
})

test('the host waits for an answer longer than the command may take', () => {
  assert.equal(cliAnswerMs(['ask', '--agent', 'codex', 'Why?']), 630_000)
  assert.equal(cliAnswerMs(['ask', '--agent', 'codex', '--timeout', '1800', 'Why?']), 1_830_000)
  assert.equal(cliAnswerMs(['session', 'send', '--to', 'x', '--message', 'y', '--wait', '--timeout', '900']), 930_000)
  // The card that asks for the browser waits 10 minutes.
  assert.ok(cliAnswerMs(['browser', 'open', 'https://example.com/']) > BROWSER_ACCESS_WAIT_MS)
  for (const args of [['ask', '--agent', 'codex', '--timeout', '30', 'Why?'], ['session', 'list'], ['no such command'], null]) {
    assert.equal(cliAnswerMs(args), 170_000, JSON.stringify(args))
  }
})
