import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addSession,
  addWorkbench,
  applyCliRequest,
  CLI_HELP,
  cliLauncherFiles,
  createInitialState,
  parseCliArgs,
  setActiveWorkbench,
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
  assert.equal((parseCliArgs(['session', 'rename', 'x'.repeat(201)]) as { ok: boolean }).ok, false)
  assert.equal((parseCliArgs(['session', 'rename', 3]) as { ok: boolean }).ok, false)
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

test('cliLauncherFiles quotes paths for each shell', () => {
  const win = cliLauncherFiles('C:\\Program Files\\App\\App.exe', 'C:\\Data\\cli\\oyakata-cli.js', 'win32')
  assert.deepEqual(win.map((f) => f.name), ['oyakata', 'oyakata.cmd'])
  assert.match(win[0]!.content, /exec 'C:\/Program Files\/App\/App\.exe' 'C:\/Data\/cli\/oyakata-cli\.js' "\$@"/)
  assert.match(win[1]!.content, /@"C:\\Program Files\\App\\App\.exe" "C:\\Data\\cli\\oyakata-cli\.js" %\*/)
  const mac = cliLauncherFiles("/Apps/It's.app/x", '/data/cli.js', 'darwin')
  assert.deepEqual(mac.map((f) => f.name), ['oyakata'])
  assert.match(mac[0]!.content, /'\/Apps\/It'\\''s\.app\/x'/)
})

test('withCliEnv adds the variables and puts the folder first on the existing PATH key', () => {
  const env = withCliEnv({ Path: 'C:\\bin;C:\\tools', HOME: 'h' }, { sessionId: 's1', url: 'http://x', binDir: 'C:\\cli', delimiter: ';' })
  assert.equal(env.Path, 'C:\\cli;C:\\bin;C:\\tools')
  assert.equal(env.PATH, undefined)
  assert.equal(env.OYAKATA_SESSION_ID, 's1')
  assert.equal(env.OYAKATA_CLI_URL, 'http://x')
  // Run from a session of another app: its folder is not added twice.
  assert.equal(withCliEnv({ PATH: '/cli:/bin' }, { sessionId: 's', url: 'u', binDir: '/cli', delimiter: ':' }).PATH, '/cli:/bin')
})
