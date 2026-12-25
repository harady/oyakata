import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  botSendPermission,
  chatPromptRefusal,
  createInitialState,
  editedTask,
  findScheduledTask,
  newBot,
  parseCliArgs,
  parseScheduleCommand,
  scheduleAddPermission,
  scheduleListText,
  scheduleStartRefusal,
  scheduleStopRefusal,
  type ScheduleCaller,
  type ScheduleEditRequest,
  type ScheduledTask,
} from './index.ts'

const add = (...extra: string[]) => parseCliArgs(['schedule', 'add', '--name', 'Check', '--agent', 'claude', ...extra])

test('schedule add reads each way of saying when', () => {
  const when = (...flags: string[]) => {
    const read = add(...flags, '--prompt', 'Look')
    return 'kind' in read && read.kind === 'schedule' && read.action === 'add' ? read.schedule : read
  }
  assert.deepEqual(when('--hourly', '5'), { kind: 'hourly', minute: 5 })
  assert.deepEqual(when('--daily', '9:30'), { kind: 'daily', hour: 9, minute: 30 })
  assert.deepEqual(when('--weekdays', '09:00'), { kind: 'weekdays', hour: 9, minute: 0 })
  assert.deepEqual(when('--weekly', 'thu,mon 18:00'), { kind: 'weekly', days: [1, 4], hour: 18, minute: 0 })
  assert.deepEqual(when('--cron', '0 */2 * * *'), { kind: 'cron', expression: '0 */2 * * *' })
  assert.deepEqual(when('--manual'), { kind: 'manual' })
})

test('schedule add refuses what it cannot take, and says so', () => {
  for (const args of [
    ['--prompt', 'Look'],
    ['--daily', '25:00', '--prompt', 'Look'],
    ['--hourly', '', '--prompt', 'Look'],
    ['--weekly', 'someday 09:00', '--prompt', 'Look'],
    ['--daily', '09:00', '--manual', '--prompt', 'Look'],
    ['--manual'],
    ['--manual', '--prompt', 'Look', '--file', 'task.md'],
    ['--manual', '--prompt', 'Look', '--model', 'a b;c'],
  ]) {
    const read = add(...args)
    assert.equal('ok' in read && read.ok, false, args.join(' '))
  }
  const extra = parseCliArgs(['schedule', 'add', '--name', 'x', '--agent', 'aider', '--manual', '--prompt', 'p'])
  assert.equal('ok' in extra && extra.ok, false)
})

test('the other schedule commands name one task', () => {
  assert.deepEqual(parseCliArgs(['schedule', 'run', 'Check']), { kind: 'schedule', action: 'run', task: 'Check' })
  assert.deepEqual(parseCliArgs(['schedule', 'list', '--json']), { kind: 'schedule', action: 'list', json: true })
  const none = parseCliArgs(['schedule', 'remove'])
  assert.equal('ok' in none && none.ok, false)
})

const task = (patch: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: 't1',
  name: 'Check',
  enabled: true,
  schedule: { kind: 'daily', hour: 9, minute: 0 },
  vendor: 'claude',
  cwd: '/work',
  prompt: 'Look',
  createdAt: 0,
  ...patch,
})

const edit = (...args: string[]) => parseCliArgs(['schedule', 'edit', ...args]) as ScheduleEditRequest

test('schedule edit reads one task and only what is to change', () => {
  assert.deepEqual(edit('Check', '--weekdays', '10:00'), { kind: 'schedule', action: 'edit', task: 'Check', clear: [], schedule: { kind: 'weekdays', hour: 10, minute: 0 } })
  assert.deepEqual(edit('t1', '--name', 'New', '--clear', 'precheck,on-pr', '--manual'), { kind: 'schedule', action: 'edit', task: 't1', clear: ['precheck', 'on-pr'], name: 'New', schedule: { kind: 'manual' } })
  assert.deepEqual(edit('t1', '--prompt', '--clear'), { kind: 'schedule', action: 'edit', task: 't1', clear: [], prompt: '--clear' })
  for (const args of [
    [],
    ['--name', 'New'],
    ['Check'],
    ['Check', '--name', ' '],
    ['Check', '--daily', '25:00'],
    ['Check', '--daily', '09:00', '--manual'],
    ['Check', '--prompt', 'a', '--file', 'b.md'],
    ['Check', '--clear'],
    ['Check', '--clear', 'prompt'],
    ['Check', '--clear', 'model', '--model', 'sonnet'],
    ['Check', '--clear', 'on-pr', '--on-pr', '4'],
    ['Check', '--on', 'checks'],
  ]) {
    const read: object = edit(...args)
    assert.equal('ok' in read && read.ok, false, args.join(' '))
  }
})

test('an edited task keeps all that was not given', () => {
  const kept = task({ launch: { model: 'sonnet', effort: 'low', permission: 'manual' }, precheck: 'git fetch', worktree: true, pullRequest: { number: 4 }, enabled: false })
  const changed = (args: string[], folder?: string, prompt?: string) => editedTask(kept, edit('t1', ...args), folder, prompt) as ScheduledTask
  assert.deepEqual(changed(['--daily', '10:00']), { ...kept, schedule: { kind: 'daily', hour: 10, minute: 0 } })
  assert.deepEqual(changed(['--effort', 'high']).launch, { model: 'sonnet', effort: 'high', permission: 'manual' })
  const cleared = changed(['--clear', 'precheck,on-pr,model'])
  assert.ok(!('precheck' in cleared) && !('pullRequest' in cleared) && cleared.launch?.model === undefined && cleared.launch?.effort === 'low')
  const second = { name: 'Second', folder: '/home/me/.claude-second' }
  const withAccount = (...args: string[]) => editedTask({ ...kept, account: second }, edit('t1', ...args)) as ScheduledTask
  assert.deepEqual(withAccount('--effort', 'high').account, second)
  assert.equal(withAccount('--agent', 'codex').account, undefined)
  assert.match(scheduleListText([task({ account: second })], {}, 0, false), /claude \(Second\) · \/work/)
  // Another agent starts with none of the options of the one before.
  assert.deepEqual(changed(['--agent', 'codex']).launch, { model: undefined, effort: undefined, permission: undefined })
  assert.ok('error' in changed(['--agent', 'shell']))
  assert.equal(changed(['--agent', 'shell', '--clear', 'on-pr']).vendor, 'shell')
  // The number is of the repository of the folder.
  assert.ok('error' in changed(['--cwd', '/other'], '/other'))
  assert.equal(changed(['--cwd', '/other', '--on-pr', '9'], '/other').pullRequest?.number, 9)
  assert.ok('error' in editedTask(task({ vendor: 'shell' }), edit('t1', '--model', 'sonnet')))
  const forBot = task({ botId: 'bot_a1' })
  assert.ok('error' in editedTask(forBot, edit('t1', '--agent', 'codex')))
  assert.equal((editedTask(forBot, edit('t1', '--prompt', 'New'), undefined, 'New') as ScheduledTask).prompt, 'New')
})

test('a task is found by ID or by name, and not when two share the name', () => {
  const tasks = [task(), task({ id: 't2', name: 'Other' }), task({ id: 't3', name: 'other' })]
  assert.equal((findScheduledTask(tasks, 'check') as ScheduledTask).id, 't1')
  assert.equal((findScheduledTask(tasks, 't3') as ScheduledTask).id, 't3')
  assert.ok('error' in findScheduledTask(tasks, 'Other'))
  assert.ok('error' in findScheduledTask(tasks, 'nothing'))
})

test('the list says when each task runs next and whether it is paused', () => {
  const now = new Date(2030, 0, 1, 8, 0).getTime()
  assert.match(scheduleListText([task({ precheck: 'git fetch' })], {}, now, false), /^Check\n {2}daily 09:00 · claude · \/work\n {2}ID t1 · next 2030-01-01 09:00\n {2}check: git fetch$/)
  assert.match(scheduleListText([task({ enabled: false })], {}, now, false), /^Check \(paused\)/)
  assert.equal(scheduleListText([], {}, now, false), 'No scheduled tasks')
  assert.equal(JSON.parse(scheduleListText([task()], {}, now, true))[0].nextAt, new Date(2030, 0, 1, 9, 0).getTime())
})

const caller = (permission: string): ScheduleCaller => ({
  session: { vendor: 'claude', launch: { permission }, chosenPermission: permission },
  ended: false,
  defaults: {},
  agentDefaults: {},
  allowSkipping: true,
})

test('a session cannot schedule more than it may do itself', () => {
  const asks = caller('manual')
  const never = caller('bypassPermissions')
  assert.ok('error' in scheduleAddPermission(asks, { agent: 'claude', prompt: 'Look', permission: 'bypassPermissions' }))
  assert.ok('error' in scheduleAddPermission(asks, { agent: 'claude', prompt: 'Look', precheck: 'git fetch' }))
  assert.ok('error' in scheduleAddPermission(asks, { agent: 'shell', prompt: 'make' }))
  assert.ok('error' in scheduleAddPermission(asks, { agent: 'antigravity', prompt: 'Look' }))
  // The mode a task keeps is never looser than the caller's.
  assert.deepEqual(scheduleAddPermission(asks, { agent: 'claude', prompt: 'Look', permission: 'manual' }), { permission: 'manual' })
  assert.deepEqual(scheduleAddPermission(never, { agent: 'shell', prompt: 'make', precheck: 'git fetch' }), {})
})

test('a session starts or resumes only a task that may do no more than it', () => {
  const asks = caller('manual')
  const never = caller('bypassPermissions')
  const loose = task({ launch: { permission: 'bypassPermissions' } })
  assert.ok(scheduleStartRefusal(asks, loose, false))
  assert.equal(scheduleStartRefusal(never, loose, false), null)
  assert.equal(scheduleStartRefusal(asks, task({ launch: { permission: 'manual' } }), false), null)
  // Resuming lets its check run again; running it now does not look at the check.
  const checked = task({ launch: { permission: 'manual' }, precheck: 'git fetch' })
  assert.ok(scheduleStartRefusal(asks, checked, true))
  assert.equal(scheduleStartRefusal(asks, checked, false), null)
  assert.ok(scheduleStartRefusal(asks, task({ vendor: 'shell' }), false))
})

test('a session pauses or removes only a task it could have added', () => {
  const asks = caller('manual')
  const never = caller('bypassPermissions')
  const own = task({ launch: { permission: 'manual' } })
  assert.equal(scheduleStopRefusal(asks, own, 'pause'), null)
  assert.equal(scheduleStopRefusal(asks, own, 'remove'), null)
  for (const more of [task({ launch: { permission: 'bypassPermissions' } }), task({ vendor: 'shell' }), task({ launch: { permission: 'manual' }, precheck: 'git fetch' })]) {
    assert.match(scheduleStopRefusal(asks, more, 'pause')!, /so it cannot pause it; the person can, on the Scheduled page$/)
    assert.match(scheduleStopRefusal(asks, more, 'remove')!, /so it cannot remove it; the person can, on the Scheduled page$/)
    assert.equal(scheduleStopRefusal(never, more, 'remove'), null)
  }
})

test('a task for a bot is looked at by the permission of the bot', () => {
  // What a session may do to the task: run, resume, pause, remove.
  const allowed = (own: string, its: string, more: Partial<ScheduledTask> = {}) => {
    const bot = newBot({ name: 'News', role: '', projects: [], vendor: 'claude', launch: { permission: its } }, { id: 'bot_a1', folder: '/bots/news', workbenchId: 'wb', homeSessionId: 's_home', now: 1 }, [])
    const from = caller(own)
    const given: ScheduleCaller = { ...from, sendToBot: botSendPermission(createInitialState(), from.session, { vendor: bot.vendor, launch: bot.launch, title: bot.name }, bot, false, {}) }
    const kept = task({ botId: bot.id, ...more })
    return [scheduleStartRefusal(given, kept, false), scheduleStartRefusal(given, kept, true), scheduleStopRefusal(given, kept, 'pause'), scheduleStopRefusal(given, kept, 'remove')].map((r) => r === null)
  }
  const all = [true, true, true, true]
  const none = [false, false, false, false]
  // As much as the bot, or more.
  assert.deepEqual(allowed('auto', 'auto'), all)
  assert.deepEqual(allowed('auto', 'manual'), all)
  assert.deepEqual(allowed('bypassPermissions', 'bypassPermissions'), all)
  assert.deepEqual(allowed('auto', 'bypassPermissions'), none)
  // One whose commands a person sees first sends to any bot, and so may do this too.
  assert.deepEqual(allowed('manual', 'bypassPermissions'), all)
  // Its check is a shell command still; running it now does not look at the check.
  assert.deepEqual(allowed('auto', 'auto', { precheck: 'git fetch' }), [true, false, false, false])
})

test('schedule add reads the pull request a task also runs for', () => {
  const pr = (...flags: string[]) => {
    const read = add('--manual', '--prompt', 'Look', ...flags)
    return 'kind' in read && read.kind === 'schedule' && read.action === 'add' ? read.pullRequest : read
  }
  assert.deepEqual(pr('--on-pr', '12'), { number: 12 })
  assert.deepEqual(pr('--on-pr', '#12', '--on', 'checks, review,checks'), { number: 12, signals: ['checks', 'review'] })
  assert.equal(pr(), undefined)
  for (const flags of [['--on-pr', 'abc'], ['--on-pr', '0'], ['--on-pr', '5', '--on', 'push'], ['--on-pr', '5', '--on', ''], ['--on', 'checks']]) {
    const read = pr(...flags)
    assert.ok(read && typeof read === 'object' && 'ok' in read && read.ok === false, flags.join(' '))
  }
  const shell = parseCliArgs(['schedule', 'add', '--name', 'Check', '--agent', 'shell', '--manual', '--prompt', 'ls', '--on-pr', '3'])
  assert.ok('ok' in shell && shell.ok === false)
})

test('the list says which pull request a task also runs for', () => {
  const task: ScheduledTask = { id: 't1', name: 'Fix', enabled: true, schedule: { kind: 'manual' }, vendor: 'claude', cwd: '/r', prompt: 'p', pullRequest: { number: 7, signals: ['checks'] }, createdAt: 1 }
  assert.match(scheduleListText([task], {}, 2, false), /also when #7 changes \(checks\)/)
  assert.match(scheduleListText([{ ...task, pullRequest: { number: 7 } }], {}, 2, false), /\(checks, review, merged\)/)
})

test('--here: a chat goes on at set times, with no agent, folder or options of its own', () => {
  const add = (...more: string[]) => parseScheduleCommand('add', more)
  assert.deepEqual(add('--here', '--name', 'Morning', '--daily', '9:00', '--prompt', 'Look'), { kind: 'schedule', action: 'add-here', name: 'Morning', schedule: { kind: 'daily', hour: 9, minute: 0 }, prompt: 'Look' })
  // As the value of an option it is only text.
  assert.equal((add('--name', 'M', '--agent', 'claude', '--daily', '9:00', '--prompt', '--here') as { action?: string }).action, 'add')
  for (const more of [['--agent', 'claude'], ['--cwd', 'C:/x'], ['--permission', 'default'], ['--precheck', 'x'], ['--on-pr', '3']]) {
    assert.match((add('--here', '--name', 'M', '--daily', '9:00', '--prompt', 'x', ...more) as { message: string }).message, new RegExp(`does not take ${more[0]}`))
  }
  assert.match((add('--here', '--name', 'M', '--manual', '--prompt', 'x') as { message: string }).message, /say when it runs/)
  assert.match(chatPromptRefusal('!rm x') ?? '', /shell command/)
  assert.equal(chatPromptRefusal('Look at !important'), null)
})

test('one of a chat: the chat alone may pause, remove or run it, and none may change or resume it', () => {
  const task = { id: 't', name: 'M', enabled: true, schedule: { kind: 'daily', hour: 9, minute: 0 }, vendor: 'claude', cwd: 'C:/x', prompt: 'x', chat: { sessionId: 's_1' }, createdAt: 1 } as const
  const by = (id: string) => ({ session: { id, vendor: 'claude' as const }, ended: false, defaults: {}, agentDefaults: {}, allowSkipping: false })
  assert.equal(scheduleStopRefusal(by('s_1'), task, 'pause'), null)
  assert.equal(scheduleStartRefusal(by('s_1'), task, false), null)
  assert.match(scheduleStopRefusal(by('s_2'), task, 'remove') ?? '', /another chat/)
  assert.match(scheduleStartRefusal(by('s_2'), task, false) ?? '', /person can start/)
  assert.match(scheduleStartRefusal(by('s_1'), task, true) ?? '', /person can resume/)
  assert.match((editedTask(task, { kind: 'schedule', action: 'edit', task: 't', clear: [], prompt: 'y' }) as { error: string }).error, /confirmed it/)
})
