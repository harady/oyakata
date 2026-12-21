import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLI_HELP,
  OYAKATA_GUIDE,
  SESSION_COMPACT_KEEP_MAX,
  IDLE_COMPACT_AFTER_MS,
  IDLE_COMPACT_TOKENS,
  SEND_COMPACT_PERCENT,
  compactsAtRest,
  restLeftMs,
  compactsBeforeMail,
  parseCliArgs,
  parseSessionCompact,
  sessionCompactCommand,
  sessionCompactLostText,
  sessionCompactRefusal,
  sessionCompactStartedText,
  type Session,
} from './index.ts'

const session = (id: string, vendor: Session['vendor'], title: string): Session => ({ id, vendor, title, cwd: '/w', createdAt: 1 }) as Session

test('session compact is read with the session, then what to keep, or after --to and --keep', () => {
  assert.deepEqual(parseCliArgs(['session', 'compact', 'Docs', 'the plan', 'and the open questions']), { kind: 'session-compact', name: 'Docs', keep: 'the plan and the open questions' })
  assert.deepEqual(parseSessionCompact(['Docs']), { kind: 'session-compact', name: 'Docs', keep: '' })
  assert.deepEqual(parseSessionCompact(['--to', 'Lead A', '--keep', 'the plan']), { kind: 'session-compact', name: 'Lead A', keep: 'the plan' })
  assert.deepEqual(parseSessionCompact(['--to=Lead A', 'the', 'plan']), { kind: 'session-compact', name: 'Lead A', keep: 'the plan' })
  assert.deepEqual(parseSessionCompact(['s_abc', '--keep', '--not a flag']), { kind: 'session-compact', name: 's_abc', keep: '--not a flag' })
})

test('what to keep is one line, no control characters: Enter can never end it early', () => {
  const read = parseSessionCompact(['Docs', 'the plan\r\n/clear\tand\u0000the rest'])
  assert.ok(!('ok' in read))
  assert.equal(read.keep, 'the plan /clear and the rest')
})

test('what is refused when read', () => {
  for (const [args, why] of [
    [[], /give the session to compact/],
    [['--to', 'A', '--to', 'B'], /give the name once/],
    [['--keep', 'x', '--keep', 'y', 'A'], /give --keep once/],
    [['--to', 'A', '--keep', 'x', 'more words'], /give what to keep once/],
    [['--force', 'A'], /unknown option "--force"/],
    [['--keep'], /--keep needs a value/],
    [['A', 'x'.repeat(SESSION_COMPACT_KEEP_MAX + 1)], /longer than 1000 characters/],
  ] as const) {
    const read = parseSessionCompact(args)
    assert.ok('ok' in read && !read.ok && why.test(read.message), `${JSON.stringify(args)} ${JSON.stringify(read)}`)
  }
})

test('only the agents that compact, running, never itself or a shell', () => {
  const caller = session('s_lead', 'claude', 'Lead')
  assert.equal(sessionCompactRefusal(caller, session('s_c', 'codex', 'Codex lane'), 'waiting', false), null)
  assert.equal(sessionCompactRefusal(caller, session('s_d', 'claude', 'Docs'), 'working', false), null)
  assert.match(sessionCompactRefusal(caller, caller, 'waiting', false)!, /cannot compact itself/)
  assert.match(sessionCompactRefusal(caller, session('s_sh', 'shell', 'Console'), 'waiting', false)!, /is a shell/)
  assert.match(sessionCompactRefusal(caller, session('s_g', 'grok', 'Grok'), 'waiting', false)!, /only those of Claude Code and Codex can/)
  assert.match(sessionCompactRefusal(caller, session('s_d', 'claude', 'Docs'), undefined, false)!, /is not running/)
  assert.match(sessionCompactRefusal(caller, session('s_d', 'claude', 'Docs'), 'waiting', true)!, /is not running/)
})

test('what is typed: Claude Code’s /compact with who asked and what to keep; Codex’s /compact alone', () => {
  const by = { title: 'Lead "A"' }
  assert.equal(
    sessionCompactCommand({ vendor: 'claude' }, by, 'the plan'),
    '/compact Compacted at the request of the session "Lead \\"A\\"", through Oyakata. Keep above all: the plan',
  )
  assert.equal(sessionCompactCommand({ vendor: 'claude' }, by, ''), '/compact Compacted at the request of the session "Lead \\"A\\"", through Oyakata.')
  assert.equal(sessionCompactCommand({ vendor: 'codex' }, by, 'the plan'), '/compact')
  // Only /compact: what to keep never starts another command.
  for (const keep of ['/clear', '\n/clear']) assert.ok(sessionCompactCommand({ vendor: 'claude' }, by, keep).startsWith('/compact Compacted'))
})

test('its sender is told when it begins, or that it was not done', () => {
  assert.equal(sessionCompactStartedText({ title: 'Docs' }), '[Oyakata: the session "Docs" is being compacted now, as you asked.]')
  assert.equal(sessionCompactLostText({ title: 'Docs' }), '[Oyakata: the session "Docs" was not compacted: it stopped first.]')
})

test('the help and the guide say how', () => {
  assert.match(CLI_HELP, /session compact <name> \[<what to keep>\]/)
  assert.match(OYAKATA_GUIDE, /oyakata session compact "<name>" "<what the summary should keep>"/)
})

test('a Claude Code conversation is compacted at rest only when large and resting near an hour', () => {
  const large = { used: IDLE_COMPACT_TOKENS + 1, size: 1_000_000, percent: 20 }
  const small = { used: IDLE_COMPACT_TOKENS, size: 1_000_000, percent: 20 }
  assert.equal(compactsAtRest('claude', large, IDLE_COMPACT_AFTER_MS), true)
  assert.equal(compactsAtRest('claude', large, IDLE_COMPACT_AFTER_MS - 1), false, 'not rested long enough')
  assert.equal(compactsAtRest('claude', small, IDLE_COMPACT_AFTER_MS), false, 'not large enough')
  assert.equal(compactsAtRest('claude', undefined, IDLE_COMPACT_AFTER_MS), false, 'its size not said')
  assert.equal(compactsAtRest('codex', large, IDLE_COMPACT_AFTER_MS), false, 'only Claude Code')
  assert.ok(IDLE_COMPACT_AFTER_MS < 60 * 60_000, 'before the hour its cache is kept')
})

test('send --compact compacts first only a conversation of Claude Code or Codex over a fifth full', () => {
  const at = (percent: number) => ({ used: percent * 1000, size: 100_000, percent })
  assert.equal(compactsBeforeMail('claude', at(SEND_COMPACT_PERCENT + 1)), true)
  assert.equal(compactsBeforeMail('codex', at(60)), true)
  assert.equal(compactsBeforeMail('claude', at(SEND_COMPACT_PERCENT)), false)
  assert.equal(compactsBeforeMail('claude', undefined), false, 'its size not said: sent as usual')
  assert.equal(compactsBeforeMail('gemini', at(90)), false)
})

test('session send reads --compact', () => {
  assert.deepEqual(parseCliArgs(['session', 'send', '--compact', '--to', 'Docs', 'next', 'task']), { kind: 'session-send', to: 'Docs', message: 'next task', compact: true })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', 'next']), { kind: 'session-send', to: 'Docs', message: 'next' })
  assert.deepEqual(parseCliArgs(['session', 'send', '--to', 'Docs', '--file', 'a.md', '--compact']), { kind: 'session-send', to: 'Docs', file: 'a.md', compact: true })
  assert.equal((parseCliArgs(['session', 'send', '--compact', '--compact', '--to', 'Docs', 'x']) as { ok?: boolean }).ok, false)
  assert.match(CLI_HELP, /--compact/)
})

test('a timer that wakes before the rest is over waits what is left', () => {
  assert.equal(restLeftMs(1_000, 1_000 + 60_000, 60_000), 0)
  assert.equal(restLeftMs(1_000, 1_000 + 70_000, 60_000), 0)
  assert.equal(restLeftMs(1_000, 1_000 + 59_999, 60_000), 1, 'woke a millisecond early')
  assert.equal(restLeftMs(1_000, 500, 60_000), 60_000, 'the clock was set back')
})
