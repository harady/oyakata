import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeRewindFilesArgs, filesChangedSince, filesToRestore, foldFinishedTurns, groupToolRuns, reduceChat, shownConversation, summarizeToolRun, toolsIn, type ChatEntry, type ChatItem, type ChatTool, type ShownCache } from './index.ts'

const tool = (id: string, name: string, extra: Partial<ChatTool> = {}): ChatTool => ({ kind: 'tool', id, name, summary: '', result: 'ok', ...extra })

test('calls between two replies become one run; a lone call stays on its own', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', text: 'Fix it', images: [] },
    tool('t1', 'Read'),
    tool('t2', 'Grep'),
    tool('t3', 'Edit'),
    { kind: 'text', id: 'a1', text: 'Found it.' },
    tool('t4', 'Bash'),
    { kind: 'text', id: 'a2', text: 'Done.' },
  ]
  const blocks = groupToolRuns(items)
  assert.deepEqual(blocks.map((b) => b.kind), ['user', 'tool-run', 'text', 'tool', 'text'])
  const run = blocks[1]
  assert.ok(run && run.kind === 'tool-run')
  assert.equal(run.id, 't1')
  assert.deepEqual(run.tools.map((t) => t.id), ['t1', 't2', 't3'])
})

test('a run says what it did by kind, how many calls failed, and which call is still going', () => {
  const s = summarizeToolRun([
    tool('1', 'Bash'),
    tool('2', 'Read'),
    tool('3', 'Read', { isError: true }),
    tool('4', 'Edit'),
    tool('5', 'mcp__slack__post'),
    tool('6', 'Bash', { result: undefined, summary: 'npm test' }),
  ])
  assert.deepEqual(s.kinds, [
    { kind: 'read', count: 2 },
    { kind: 'edit', count: 1 },
    { kind: 'run', count: 2 },
    { kind: 'other', count: 1 },
  ])
  assert.equal(s.failed, 1)
  assert.equal(s.running?.id, '6')
  assert.equal(summarizeToolRun([tool('1', 'Read')]).running, null)
})

test('switching transcript views rebuilds earlier turns and keeps the change summary', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', text: 'Fix it', images: [] },
    { kind: 'thinking', id: 'thought', text: 'Read the file first' },
    tool('read', 'Read'),
    { kind: 'thinking', id: 'more-thought', text: 'Now edit it' },
    tool('edit', 'Edit', { edits: [{ path: '/a.ts', added: 1, removed: 0, lines: [] }] }),
    { kind: 'text', id: 'answer', text: 'Done.' },
    { kind: 'user', id: 'u2', text: 'Thanks', images: [] },
  ]
  const cache: ShownCache = { items: [], shown: [] }
  assert.deepEqual(shownConversation(items, false, cache, false, 'normal').map((b) => b.id), ['u1', 'read', 'answer', 'changes:u1', 'u2'])
  assert.deepEqual(shownConversation(items, false, cache, false, 'thinking').map((b) => b.kind), ['user', 'thinking', 'turn-steps', 'thinking', 'turn-steps', 'text', 'turn-changes', 'user'])
  assert.deepEqual(shownConversation(items, false, cache, false, 'verbose').map((b) => b.kind), ['user', 'thinking', 'tool', 'thinking', 'tool', 'text', 'turn-changes', 'user'])
  assert.deepEqual(shownConversation(items, false, cache, false, 'normal').map((b) => b.kind), ['user', 'turn-steps', 'text', 'turn-changes', 'user'])
  const run = shownConversation(items.slice(0, -1), true, cache, false, 'normal')[1]
  assert.ok(run?.kind === 'tool-run')
  assert.deepEqual(run.tools.map((t) => t.id), ['read', 'edit'])
})

test('a finished turn folds to its answer; the turn still going stays open', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'Go', images: [] })
  const text = (id: string): ChatItem => ({ kind: 'text', id, text: id })
  const blocks = groupToolRuns([
    user('u1'),
    text('note1'),
    tool('t1', 'Read'),
    tool('t2', 'Edit'),
    text('answer1'),
    user('u2'),
    text('just-an-answer'),
    user('u3'),
    tool('t3', 'Bash'),
    text('answer3'),
  ])
  const shown = foldFinishedTurns(blocks, true)
  assert.deepEqual(
    shown.map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.map((x) => x.id).join(',')})` : b.id)),
    // u3's turn is still going, so it stays open; u2's turn has nothing before its answer.
    ['u1', 'steps(note1,t1)', 'answer1', 'u2', 'just-an-answer', 'u3', 't3', 'answer3'],
  )
  const done = foldFinishedTurns(blocks, false)
  assert.equal(done.filter((b) => b.kind === 'turn-steps').length, 2)
  const steps = shown[1]
  assert.ok(steps && steps.kind === 'turn-steps')
  assert.deepEqual(toolsIn(steps.blocks).map((t) => t.id), ['t1', 't2'])
  // The last turn kept open once it has ended (it may be being read): open, its changes listed.
  const kept = foldFinishedTurns(blocks, false, true)
  assert.deepEqual(
    kept.map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.map((x) => x.id).join(',')})` : b.id)),
    ['u1', 'steps(note1,t1)', 'answer1', 'u2', 'just-an-answer', 'u3', 't3', 'answer3'],
  )
  // What the agent thought on the way folds with the work; with no work, it stays as its own row.
  const thought = (id: string): ChatItem => ({ kind: 'thinking', id, text: id })
  const thinking = foldFinishedTurns(groupToolRuns([user('u'), thought('th1'), tool('t', 'Read'), thought('th2'), text('a'), user('v'), thought('th3'), text('b')]), false)
  assert.deepEqual(
    thinking.map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.flatMap((x) => (x.kind === 'tool-run' ? x.tools.map((t) => t.id) : [x.id])).join(',')})` : b.id)),
    ['u', 'steps(th1,t,th2)', 'a', 'v', 'th3', 'b'],
  )
  // A turn that ends on a tool call (no answer yet) is not folded.
  assert.equal(foldFinishedTurns(groupToolRuns([user('u'), text('n'), tool('t', 'Bash')]), false).some((b) => b.kind === 'turn-steps'), false)
})

test('a notification the agent answers starts a turn, so the answer before it is not folded away', () => {
  const blocks = groupToolRuns([
    { kind: 'user', id: 'q', text: 'What is X?', images: [] },
    tool('t1', 'Read'),
    { kind: 'text', id: 'A', text: 'X is ...' },
    { kind: 'notice', id: 'n', text: 'A scheduled task ran', startsTurn: true },
    tool('t2', 'Bash'),
    { kind: 'text', id: 'B', text: 'Report.' },
  ])
  const shown = foldFinishedTurns(blocks, false)
  assert.deepEqual(
    shown.map((b) => (b.kind === 'turn-steps' ? `steps(${toolsIn(b.blocks).map((x) => x.id).join(',')})` : b.id)),
    ['q', 'steps(t1)', 'A', 'n', 'steps(t2)', 'B'],
  )
  // A notice that starts no turn (an interruption) stays inside its turn, in view.
  const interrupted = foldFinishedTurns(groupToolRuns([{ kind: 'user', id: 'q', text: 'Go', images: [] }, tool('t1', 'Read'), { kind: 'notice', id: 'i', text: 'Interrupted' }, { kind: 'text', id: 'A', text: 'Stopped.' }]), false)
  assert.deepEqual(interrupted.map((b) => b.kind), ['user', 'turn-steps', 'notice', 'text'])
})

test('only what is folded away in the usual agent apps folds; the rest of a turn stays in view', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'Go', images: [] })
  const text = (id: string): ChatItem => ({ kind: 'text', id, text: id })
  const shown = (items: ChatItem[]) =>
    foldFinishedTurns(groupToolRuns(items), false).map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.flatMap((x) => (x.kind === 'tool-run' ? x.tools.map((t) => t.id) : [x.id])).join(',')})` : b.id))
  // Words followed by more words, not work: the first stays; the second, followed by work, folds.
  assert.deepEqual(shown([user('u'), text('a'), text('b'), tool('t1', 'Read'), text('answer')]), ['u', 'a', 'steps(b,t1)', 'answer'])
  // The words leading into a question, and the question; the work on either side folds on its own.
  assert.deepEqual(shown([user('u'), tool('t1', 'Read'), text('which?'), tool('q', 'AskUserQuestion'), tool('t2', 'Edit'), text('answer')]), ['u', 'steps(t1)', 'which?', 'q', 'steps(t2)', 'answer'])
  // A plan, and the words before it.
  assert.deepEqual(shown([user('u'), tool('t1', 'Read'), text('the plan'), tool('p', 'ExitPlanMode'), text('answer')]), ['u', 'steps(t1)', 'the plan', 'p', 'answer'])
  // A subagent's work stays in view, and splits a run of calls around it.
  assert.deepEqual(shown([user('u'), tool('t1', 'Read'), tool('s', 'Agent'), tool('t2', 'Grep'), text('answer')]), ['u', 'steps(t1)', 's', 'steps(t2)', 'answer'])
  // A command's output stays; notes followed by work still fold.
  assert.deepEqual(shown([user('u'), text('note'), tool('t1', 'Bash'), { kind: 'command-output', id: 'o', text: 'out', isError: false }, tool('t2', 'Read'), text('answer')]), ['u', 'steps(note,t1)', 'o', 'steps(t2)', 'answer'])
})

test('a finished turn that changed files says which after its answer; failed edits changed nothing', () => {
  const edited = (id: string, path: string, failed = false): ChatTool => tool(id, 'Edit', { edits: [{ path, added: 2, removed: 1, lines: [] }], ...(failed ? { isError: true } : {}) })
  const blocks = groupToolRuns([
    { kind: 'user', id: 'u1', text: 'Fix', images: [] },
    edited('e1', '/a.ts'),
    edited('e2', '/b.ts', true),
    edited('e3', '/a.ts'),
    { kind: 'text', id: 'ans', text: 'Fixed.' },
  ])
  const shown = foldFinishedTurns(blocks, false)
  const changes = shown[shown.length - 1]
  assert.ok(changes && changes.kind === 'turn-changes')
  assert.deepEqual(changes.files.map((f) => [f.path, f.added, f.removed]), [['/a.ts', 4, 2]])
  // The turn still going shows none yet.
  assert.equal(foldFinishedTurns(blocks, true).some((b) => b.kind === 'turn-changes'), false)
})

test('a conversation growing line by line is shown as when worked out whole, its earlier turns worked out once', () => {
  // Three turns as a session writes them, a line at a time: a result can come for an older call too.
  const entries: ChatEntry[] = [
    { kind: 'notice', id: 'n0', text: 'Before any turn' },
    { kind: 'user', id: 'u1', text: 'Fix it', images: [] },
    { kind: 'tool', id: 't1', name: 'Read', summary: 'a.ts' },
    { kind: 'tool', id: 't2', name: 'Edit', summary: 'a.ts', edits: [{ path: '/a.ts', added: 1, removed: 0, lines: [] }] },
    { kind: 'tool-result', toolId: 't1', text: 'read', isError: false },
    { kind: 'tool-result', toolId: 't2', text: 'edited', isError: false },
    { kind: 'text', id: 'a1', text: 'Done.' },
    { kind: 'user', id: 'u2', text: 'And the tests', images: [] },
    { kind: 'tool', id: 't3', name: 'Bash', summary: 'pnpm test' },
    { kind: 'text', id: 'a2', text: 'Running.' },
    { kind: 'notice', id: 'bg', text: 'A background task finished', startsTurn: true },
    { kind: 'tool-result', toolId: 't3', text: 'ok', isError: false },
    { kind: 'text', id: 'a3', text: 'All pass.' },
  ]
  const cache: ShownCache = { items: [], shown: [] }
  let items: ChatItem[] = []
  for (const [n, e] of entries.entries()) {
    items = reduceChat(items, [e])
    for (const busy of [true, false]) {
      for (const keep of [false, true]) {
        assert.deepEqual(shownConversation(items, busy, cache, keep), foldFinishedTurns(groupToolRuns(items), busy, keep), `after ${n + 1} lines, ${busy ? 'busy' : 'idle'}${keep ? ', the last turn kept open' : ''}`)
      }
    }
  }
  // As read in one go, the same conversation.
  assert.deepEqual(items, reduceChat([], entries))
  // A line read again is not shown twice, and an older conversation given again is worked out anew.
  const before = items
  items = reduceChat(items, [entries[1]!, { kind: 'text', id: 'a4', text: 'More.' }])
  assert.equal(items.length, before.length + 1)
  assert.equal(reduceChat(before, [{ kind: 'text', id: 'a4', text: 'More.' }]).length, before.length + 1)
  assert.equal(reduceChat(before, [entries[1]!]).length, before.length)
})

test('putting files back to before a message changes what the edits since changed, and only those that went through', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: id, images: [] })
  const edit = (path: string, added: number, removed: number) => ({ path, added, removed, lines: [] })
  const items: ChatItem[] = [
    user('u1'),
    tool('t1', 'Write', { edits: [edit('a.txt', 1, 0)] }),
    user('u2'),
    tool('t2', 'Edit', { edits: [edit('a.txt', 1, 1)] }),
    tool('t3', 'Edit', { edits: [edit('b.txt', 2, 0)], isError: true }),
    tool('t4', 'Bash'),
    tool('t5', 'Edit', { edits: [edit('c.txt', 3, 1)], result: undefined }),
    user('u3'),
    tool('t6', 'Write', { edits: [edit('a.txt', 2, 0)] }),
  ]
  assert.deepEqual(filesChangedSince(items, 'u2').map((f) => [f.path, f.added, f.removed]), [['a.txt', 3, 1]])
  assert.deepEqual(filesChangedSince(items, 'u1').map((f) => f.path), ['a.txt'])
  assert.deepEqual(filesChangedSince(items, 'u3').map((f) => [f.path, f.added]), [['a.txt', 2]])
  assert.deepEqual(filesChangedSince(items, 'nowhere'), [])
  // Putting the code back to u3 takes an earlier edit's file with it, when someone changed it since.
  items.splice(1, 0, tool('t0', 'Write', { edits: [edit('C:\\work\\Early.txt', 4, 0)] }))
  assert.deepEqual(filesToRestore(items, 'u3'), [{ path: 'a.txt', added: 2, removed: 0 }, { path: 'C:\\work\\Early.txt' }])
  assert.deepEqual(filesToRestore(items, 'u1', ['c:/work/early.txt', 'new.txt']), [{ path: 'c:/work/early.txt', added: 4, removed: 0 }, { path: 'new.txt' }])
  assert.deepEqual(filesToRestore(items, 'u3', []), [])
  assert.deepEqual(filesToRestore([...items, user('u4'), tool('t7', 'Bash')], 'u4', ['a.txt']), [])
  assert.deepEqual(filesToRestore(items, 'nowhere'), [])
  const conv = '0140f63e-375c-4363-ab0a-9f192e0a26f5'
  const msg = 'e5393ea1-3299-4680-b920-4c1c9b1d2ca0'
  assert.deepEqual(claudeRewindFilesArgs(conv, msg), ['-p', '--resume', conv, '--rewind-files', msg])
  assert.equal(claudeRewindFilesArgs(conv, 'u2'), null)
})

test('what the agent told of its work on the way folds with it, and is never the answer', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'Go', images: [] })
  const text = (id: string): ChatItem => ({ kind: 'text', id, text: id })
  const update = (id: string): ChatItem => ({ kind: 'text', id, text: id, update: true })
  const shown = (items: ChatItem[], active = false) => shownConversation(items, active, { items: [], shown: [] }, false, 'normal')
    .map((b) => (b.kind === 'turn-steps' ? `steps(${b.blocks.flatMap((x) => (x.kind === 'tool-run' ? x.tools.map((t) => t.id) : [x.id])).join(',')})` : b.id))
  const turn = [user('u'), update('n1'), tool('t1', 'Read'), update('n2'), tool('t2', 'Edit')]
  // In view while it works, a call on its own on either side.
  assert.deepEqual(shown(turn, true), ['u', 'n1', 't1', 'n2', 't2'])
  assert.deepEqual(shown([...turn, text('answer')]), ['u', 'steps(n1,t1,n2,t2)', 'answer'])
  // Stopped after one: there is no answer, and nothing folds under it.
  assert.deepEqual(shown([...turn, update('n3')]), ['u', 'n1', 't1', 'n2', 't2', 'n3'])
  // Words followed by one, then by work, fold as when the work follows at once; those before a question stay.
  assert.deepEqual(shown([user('u'), text('a'), update('n'), tool('t1', 'Read'), text('answer')]), ['u', 'steps(a,n,t1)', 'answer'])
  assert.deepEqual(shown([user('u'), tool('t1', 'Read'), text('which?'), update('n'), tool('q', 'AskUserQuestion'), text('answer')]), ['u', 'steps(t1)', 'which?', 'n', 'q', 'answer'])
})
