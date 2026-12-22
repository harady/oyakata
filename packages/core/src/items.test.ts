import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changeItem, ITEM_LIMITS, itemListText, itemsDoneUnseen, itemsToMoveAside, itemsWorkStarted, parseItem, type Item, type ItemActor, type ItemChange } from './items.ts'
import { parseItemCommand, parseItemUntil } from './itemCommand.ts'
import { parseCliArgs } from './cli.ts'

const world = (working: string[] = [], now = 1_000) => ({ now, working: (id: string) => working.includes(id) })
const me: ItemActor = { session: 's-me' }
const other: ItemActor = { session: 's-other' }

function run(items: Item[], n: number, change: ItemChange, actor: ItemActor = me, w = world()): Item[] {
  const r = changeItem(items, n, change, actor, w)
  if (!r.ok) throw new Error(r.error)
  return r.items
}
const refusal = (items: Item[], n: number, change: ItemChange, actor: ItemActor = me, w = world()): string => {
  const r = changeItem(items, n, change, actor, w)
  assert.equal(r.ok, false)
  return r.ok ? '' : r.error
}

test('an item is added as planned, owned by the session that added it, or by its bot', () => {
  const [item] = run([], 1, { kind: 'add', title: '  Release   1.2 ', goal: 'On the site' })
  assert.equal(item!.title, 'Release 1.2')
  assert.equal(item!.state, 'planned')
  assert.deepEqual(item!.owner, { session: 's-me' })
  const [bots] = run([], 1, { kind: 'add', title: 'Triage' }, { session: 's-home', bot: 'bot_a' })
  assert.deepEqual(bots!.owner, { bot: 'bot_a' })
  assert.match(refusal([], 1, { kind: 'add', title: ' ' }), /give the item a title/)
  assert.match(refusal([], 1, { kind: 'add', title: 'x'.repeat(121) }), /longer than 120 characters; put the rest in a file/)
})

test('the six states, each with what it needs', () => {
  let items = run([], 1, { kind: 'add', title: 'Ship' })
  items = run(items, 1, { kind: 'set', to: 'active' })
  assert.equal(items[0]!.state, 'active')
  assert.match(refusal(items, 1, { kind: 'set', to: 'waiting', text: ' ' }), /say what item 1 waits for/)
  items = run(items, 1, { kind: 'set', to: 'waiting', text: 'the review', until: 5_000 })
  assert.deepEqual(items[0]!.waitingFor, { text: 'the review', until: 5_000 })
  assert.match(refusal(items, 1, { kind: 'set', to: 'waiting', text: 'x', until: 10 }), /in the past/)
  items = run(items, 1, { kind: 'ask', question: 'Ship today?', choices: ['Yes', 'Wait'], recommended: 0 })
  assert.equal(items[0]!.state, 'needs-you')
  assert.equal(items[0]!.waitingFor, undefined)
  assert.deepEqual(items[0]!.ask, { question: 'Ship today?', choices: ['Yes', 'Wait'], recommended: 0, by: 's-me', at: 1_000 })
  assert.match(refusal(items, 1, { kind: 'cancel', reason: '' }), /say why with --reason/)
  items = run(items, 1, { kind: 'cancel', reason: 'Not needed' })
  assert.equal(items[0]!.state, 'canceled')
  assert.equal(items[0]!.ask, undefined, 'a question goes with the item it was on')
  assert.equal(items[0]!.result, 'Not needed')
  assert.equal(items[0]!.closedAt, 1_000)
})

test('a question has two to six different choices, and one at a time', () => {
  const items = run([], 1, { kind: 'add', title: 'Ship' })
  assert.match(refusal(items, 1, { kind: 'ask', question: 'Now?', choices: ['Yes'] }), /2 to 6 choices/)
  assert.match(refusal(items, 1, { kind: 'ask', question: 'Now?', choices: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), /2 to 6 choices/)
  assert.match(refusal(items, 1, { kind: 'ask', question: 'Now?', choices: ['Yes', 'yes'] }), /two choices are the same/)
  assert.match(refusal(items, 1, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'], recommended: 2 }), /--recommend gives the number of one of the choices, 1 to 2/)
  const asked = run(items, 1, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'] })
  assert.match(refusal(asked, 1, { kind: 'ask', question: 'Later?', choices: ['Yes', 'No'] }), /has a question open already/)
})

test('the person answers with a choice or words of their own, and the item is in progress again', () => {
  let items = run([], 1, { kind: 'add', title: 'Ship' })
  items = run(items, 1, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'] })
  assert.match(refusal(items, 1, { kind: 'answer', choice: 0 }, me), /only the person answers/)
  const chosen = run(items, 1, { kind: 'answer', choice: 1 }, 'person', world([], 2_000))
  assert.equal(chosen[0]!.state, 'active')
  assert.equal(chosen[0]!.ask, undefined)
  assert.deepEqual(chosen[0]!.answer, { text: 'No', at: 2_000 })
  assert.equal(chosen[0]!.log.at(-1)!.what, 'Answered: No')
  const own = run(items, 1, { kind: 'answer', text: ' After lunch ' }, 'person')
  assert.equal(own[0]!.answer!.text, 'After lunch')
  assert.match(refusal(chosen, 1, { kind: 'answer', choice: 0 }, 'person'), /no question open/)
})

test('only the owner moves an item; a session it links to may add notes and links', () => {
  let items = run([], 1, { kind: 'add', title: 'Ship', links: { sessions: ['s-worker'], urls: [] } })
  assert.match(refusal(items, 1, { kind: 'set', to: 'active' }, other), /not this session's to change/)
  assert.match(refusal(items, 1, { kind: 'note', text: 'hi' }, other), /not this session's to change/)
  items = run(items, 1, { kind: 'note', text: 'Half done' }, { session: 's-worker' })
  items = run(items, 1, { kind: 'link', sessions: [], urls: ['https://example.com/pr/1'] }, { session: 's-worker' })
  assert.deepEqual(items[0]!.links, { sessions: ['s-worker'], urls: ['https://example.com/pr/1'] })
  assert.match(refusal(items, 1, { kind: 'done' }, { session: 's-worker' }), /not this session's to change/)
  // A bot's item is its bot's, whichever of its conversations writes.
  const bots = run([], 1, { kind: 'add', title: 'Triage' }, { session: 's-home', bot: 'bot_a' })
  run(bots, 1, { kind: 'set', to: 'active' }, { session: 's-work', bot: 'bot_a' })
  assert.match(refusal(bots, 1, { kind: 'set', to: 'active' }, { session: 's-home', bot: 'bot_b' }), /not this session's to change/)
  // The person may move any.
  run(items, 1, { kind: 'set', to: 'planned' }, 'person')
})

test('an item whose session is still at work is not done unless forced with a reason', () => {
  const items = run([], 1, { kind: 'add', title: 'Ship', links: { sessions: ['s-worker'], urls: [] } })
  assert.match(refusal(items, 1, { kind: 'done' }, me, world(['s-worker'])), /links to a session still at work \(s-worker\)/)
  const forced = run(items, 1, { kind: 'done', result: 'Shipped', force: { reason: 'The worker only tidies up' } }, me, world(['s-worker']))
  assert.equal(forced[0]!.state, 'done')
  assert.match(forced[0]!.log.at(-1)!.what, /forced: The worker only tidies up/)
  assert.equal(run(items, 1, { kind: 'done' })[0]!.state, 'done')
})

test('the session that finishes an item is at work by doing so, and does not keep it from being done', () => {
  const items = run([], 1, { kind: 'add', title: 'Ship', links: { sessions: ['s-me', 's-worker'], urls: [] } })
  assert.equal(run(items, 1, { kind: 'done' }, me, world(['s-me']))[0]!.state, 'done')
  assert.match(refusal(items, 1, { kind: 'done' }, me, world(['s-me', 's-worker'])), /still at work \(s-worker\)/)
  // A bot's conversation linked to its own item, as it finishes it.
  const bots = run([], 1, { kind: 'add', title: 'Triage', links: { sessions: ['s-home'], urls: [] } }, { session: 's-home', bot: 'bot_a' })
  assert.equal(run(bots, 1, { kind: 'done' }, { session: 's-home', bot: 'bot_a' }, world(['s-home']))[0]!.state, 'done')
})

test('a closed item is opened again before it changes', () => {
  let items = run([], 1, { kind: 'add', title: 'Ship' })
  items = run(items, 1, { kind: 'done', result: 'Shipped' })
  assert.match(refusal(items, 1, { kind: 'set', to: 'planned' }), /is done; open it again first with oyakata item set 1 --active/)
  assert.match(refusal(items, 1, { kind: 'ask', question: 'x', choices: ['a', 'b'] }), /open it again first/)
  items = run(items, 1, { kind: 'set', to: 'active' })
  assert.equal(items[0]!.state, 'active')
  assert.equal(items[0]!.result, undefined)
  assert.equal(items[0]!.closedAt, undefined)
  assert.equal(items[0]!.log.at(-1)!.what, 'Opened again')
})

test('the log keeps the newest 50 lines', () => {
  let items = run([], 1, { kind: 'add', title: 'Ship' })
  for (let i = 0; i < 60; i++) items = run(items, 1, { kind: 'note', text: `note ${i}` })
  assert.equal(items[0]!.log.length, 50)
  assert.equal(items[0]!.log.at(-1)!.what, 'note 59')
})

test('a saved item is read back as it was, and what is not one is dropped', () => {
  let items = run([], 3, { kind: 'add', title: 'Ship', goal: 'Out', links: { sessions: ['s-x'], urls: ['https://example.com'] } })
  items = run(items, 3, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'], recommended: 1, detail: 'Why' })
  const back = parseItem(JSON.parse(JSON.stringify(items[0])))
  assert.deepEqual(back, items[0])
  assert.equal(parseItem({ n: 0, title: 'x', state: 'planned', owner: 'person', createdAt: 1 }), null)
  assert.equal(parseItem({ n: 1, title: 'x', state: 'lost', owner: 'person', createdAt: 1 }), null)
  // A question that does not read leaves the item in progress, never asking nothing.
  assert.equal(parseItem({ n: 1, title: 'x', state: 'needs-you', owner: 'person', createdAt: 1 })!.state, 'active')
})

test('the list shows open items by state, with what each waits for or asks', () => {
  let items = run([], 1, { kind: 'add', title: 'Planned one' })
  items = run(items, 2, { kind: 'add', title: 'Asking one' })
  items = run(items, 2, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'] })
  items = run(items, 3, { kind: 'add', title: 'Closed one' })
  items = run(items, 3, { kind: 'cancel', reason: 'No' })
  const text = itemListText(items, { all: false, json: false }, () => 'me')
  assert.deepEqual(text.split('\n').map((l) => l.replace(/\s+/g, ' ')), ['#2 Needs you Asking one (me) — asks: Now?', '#1 Planned Planned one (me)'])
  assert.match(itemListText(items, { all: true, json: false }, () => 'me'), /#3  Canceled/)
  assert.match(itemListText([], { all: false, json: false }, () => ''), /No open items/)
})

test('oyakata item is read from its words', () => {
  assert.deepEqual(parseCliArgs(['item', 'add', 'Release 1.2', '--goal', 'Out', '--link', 'Checks', '--link', 'https://example.com/1']), {
    kind: 'item', action: 'change', n: 0, change: { kind: 'add', title: 'Release 1.2', goal: 'Out' }, links: ['Checks', 'https://example.com/1'],
  })
  assert.deepEqual(parseItemCommand('ask', ['#4', 'Ship?', '--choice', 'Yes', '--choice', 'No', '--recommend', '2', '--detail', 'CI is green']), {
    kind: 'item', action: 'change', n: 4, change: { kind: 'ask', question: 'Ship?', choices: ['Yes', 'No'], recommended: 1, detail: 'CI is green' },
  })
  assert.deepEqual(parseItemCommand('set', ['4', '--waiting', 'the review', '--until', '2h']), { kind: 'item', action: 'change', n: 4, change: { kind: 'set', to: 'waiting', text: 'the review' }, until: '2h' })
  assert.deepEqual(parseItemCommand('done', ['4', '--force', '--reason', 'tidy only']), { kind: 'item', action: 'change', n: 4, change: { kind: 'done', force: { reason: 'tidy only' } } })
  assert.deepEqual(parseItemCommand('list', ['--all', '--json']), { kind: 'item', action: 'list', all: true, json: true })
  const no = (action: string, rest: string[], pattern: RegExp) => {
    const r = parseItemCommand(action, rest)
    assert.ok('ok' in r && !r.ok, `${action} ${rest.join(' ')}`)
    assert.match(r.message, pattern)
  }
  no('set', ['4', '--active', '--planned'], /give one of --active/)
  no('set', ['4', '--active', '--until', '2h'], /--until goes with --waiting/)
  no('done', ['4', '--force'], /--force goes with --reason/)
  no('cancel', ['4'], /say why with --reason/)
  no('add', ['two', 'words'], /one quoted text/)
  no('show', ['x'], /give the item's number/)
  no('ask', ['4', 'Q?', '--choise', 'a'], /unknown option "--choise"/)
  no('fly', [], /use item add, list/)
  assert.match((parseCliArgs(['item', '--help']) as { message: string }).message, /item ask <n>/)
})

test('--until is a date and time, or a span from now', () => {
  const now = new Date(2026, 11, 18, 10, 0).getTime()
  assert.equal(parseItemUntil('30m', now), now + 30 * 60_000)
  assert.equal(parseItemUntil('3d', now), now + 3 * 86_400_000)
  assert.equal(parseItemUntil('2026-12-20 15:00', now), new Date(2026, 11, 20, 15, 0).getTime())
  assert.equal(parseItemUntil('2026-12-20', now), new Date(2026, 11, 20).getTime())
  assert.equal(parseItemUntil('2026-02-30', now), null)
  assert.equal(parseItemUntil('tomorrow', now), null)
})

test('a linked session that starts work puts its planned and waiting items in progress, and no others', () => {
  let items = run([], 1, { kind: 'add', title: 'Planned', links: { sessions: ['s-work'], urls: [] } })
  items = run(items, 2, { kind: 'add', title: 'Waiting', links: { sessions: ['s-work'], urls: [] } })
  items = run(items, 2, { kind: 'set', to: 'waiting', text: 'the review' })
  items = run(items, 3, { kind: 'add', title: 'Asks', links: { sessions: ['s-work'], urls: [] } })
  items = run(items, 3, { kind: 'ask', question: 'Now?', choices: ['Yes', 'No'] })
  items = run(items, 4, { kind: 'add', title: 'Done', links: { sessions: ['s-work'], urls: [] } })
  items = run(items, 4, { kind: 'done' })
  items = run(items, 5, { kind: 'add', title: 'Not linked' })
  const moved = itemsWorkStarted(items, 's-work', 2_000)
  assert.deepEqual(moved.changed, [1, 2])
  assert.deepEqual(moved.items.map((i) => i.state), ['active', 'active', 'needs-you', 'done', 'planned'])
  assert.equal(moved.items[1]!.waitingFor, undefined)
  assert.deepEqual(moved.items[0]!.log.at(-1), { at: 2_000, by: 's-work', what: 'In progress: a session it links to started work' })
  assert.deepEqual(itemsWorkStarted(items, 's-else', 2_000).changed, [])
})

test('an item a bot adds in its conversation with the person is told to them once, when done', () => {
  const home: ItemActor = { session: 's-home', bot: 'bot_a', home: true }
  const work: ItemActor = { session: 's-work', bot: 'bot_a' }
  let items = run([], 1, { kind: 'add', title: 'Sum up the release' }, home)
  items = run(items, 2, { kind: 'add', title: 'Tidy the notes' }, work)
  assert.equal(items[0]!.fromPerson, true)
  assert.equal(items[1]!.fromPerson, undefined)
  items = run(items, 1, { kind: 'done', result: 'Posted' }, work, world([], 2_000))
  items = run(items, 2, { kind: 'done' }, work, world([], 3_000))
  assert.deepEqual(itemsDoneUnseen(items).map((i) => i.n), [1])
  assert.deepEqual(parseItem(JSON.parse(JSON.stringify(items[0]))), items[0])
  assert.match(refusal(items, 1, { kind: 'seen' }, work), /only the person/)
  const seen = run(items, 1, { kind: 'seen' }, 'person')
  assert.deepEqual(itemsDoneUnseen(seen), [])
  assert.equal(seen[0]!.log.length, items[0]!.log.length)
  // Opened again, it is told again only when done again; done by the person, it is no news.
  const again = run(run(items, 1, { kind: 'set', to: 'active' }, work), 1, { kind: 'done' }, 'person')
  assert.deepEqual(itemsDoneUnseen(again), [])
})

test('a done item seen from an older showing leaves its newer ending unseen', () => {
  const home: ItemActor = { session: 's-home', bot: 'bot_a', home: true }
  let items = run([], 1, { kind: 'add', title: 'Sum up the release' }, home)
  items = run(items, 1, { kind: 'done', result: 'First' }, home, world([], 2_000))
  items = run(run(items, 1, { kind: 'set', to: 'active' }, home, world([], 3_000)), 1, { kind: 'done', result: 'Second' }, home, world([], 4_000))
  assert.match(refusal(items, 1, { kind: 'seen', closedAt: 2_000 }, 'person'), /done again since/)
  assert.deepEqual(itemsDoneUnseen(run(items, 1, { kind: 'seen', closedAt: 4_000 }, 'person')), [])
})

test('closed items past those kept are moved aside, never one done for the person and unseen', () => {
  const home: ItemActor = { session: 's-home', bot: 'bot_a', home: true }
  let items = run([], 1, { kind: 'add', title: 'Asked for' }, home)
  items = run(items, 1, { kind: 'done' }, home, world([], 1_000))
  for (let n = 2; n <= 4; n++) items = run(run(items, n, { kind: 'add', title: 'Other ' + n }), n, { kind: 'cancel', reason: 'no' }, me, world([], 1_000 + n))
  assert.deepEqual(itemsToMoveAside(items, 2).map((i) => i.n), [2])
  const seen = run(items, 1, { kind: 'seen' }, 'person')
  assert.deepEqual(itemsToMoveAside(seen, 2).map((i) => i.n), [2, 1])
})

test('a bot looking around only suggests; a suggestion is left alone until the person takes it up', () => {
  const look: ItemActor = { lookAround: 'bot_a' }
  const bot: ItemActor = { session: 's-work', bot: 'bot_a' }
  let items = run([], 1, { kind: 'suggest', title: 'Update notes', why: 'Old.', ask: 'Rewrite them.' }, look)
  assert.deepEqual(items[0]!.owner, { bot: 'bot_a' })
  assert.equal(items[0]!.state, 'planned')
  assert.deepEqual(items[0]!.suggested, { why: 'Old.', ask: 'Rewrite them.' })
  assert.deepEqual(parseItem(JSON.parse(JSON.stringify(items[0]))), items[0])
  assert.match(refusal([], 1, { kind: 'suggest', title: 'x', why: 'y', ask: 'z' }, bot), /only a bot looking around/)
  assert.match(refusal(items, 1, { kind: 'set', to: 'active' }, look), /only suggests/)
  assert.match(refusal([], 2, { kind: 'add', title: 'x' }, look), /only suggests/)
  assert.match(refusal(items, 1, { kind: 'set', to: 'active' }, bot), /not taken up/)
  assert.match(refusal(items, 1, { kind: 'take' }, bot), /not taken up/)
  assert.match(itemListText(items, { all: false, json: false }, () => 'bot'), /suggested, not taken up/)
  const taken = run(items, 1, { kind: 'take' }, 'person')
  assert.equal(taken[0]!.suggested, undefined)
  assert.equal(taken[0]!.goal, 'Rewrite them.')
  assert.equal(run(taken, 1, { kind: 'set', to: 'active' }, bot)[0]!.state, 'active')
  assert.match(refusal(taken, 1, { kind: 'take' }, 'person'), /not a suggestion/)
  const dropped = run(items, 1, { kind: 'cancel', reason: 'Not now' }, 'person')
  // A request as long as a goal may be is taken up whole, after a save and a load too; a longer one is refused.
  const long = 'w'.repeat(ITEM_LIMITS.goal)
  const kept = run([], 1, { kind: 'suggest', title: 'Long', why: 'Why.', ask: long }, look).map((i) => parseItem(JSON.parse(JSON.stringify(i)))!)
  assert.equal(run(kept, 1, { kind: 'take' }, 'person')[0]!.goal, long)
  assert.match(refusal([], 1, { kind: 'suggest', title: 'Long', why: 'Why.', ask: long + 'w' }, look), /longer than/)
  assert.equal(dropped[0]!.suggested, undefined)
})

test('the person moves an item to a bot or to themselves: its state, links and question stay, and the new bot is owed the news', () => {
  let items = run([], 1, { kind: 'add', title: 'Fix the login', links: { sessions: ['s-me'], urls: ['https://example.com/1'] } })
  items = run(items, 1, { kind: 'ask', question: 'Ship it?', choices: ['Yes', 'No'] })
  assert.match(refusal(items, 1, { kind: 'assign', to: { bot: 'bot_b' }, name: 'Shop' }), /only the person/)
  items = run(items, 1, { kind: 'assign', to: { bot: 'bot_b' }, name: 'Shop', askTo: 's-shop' }, 'person', world([], 2_000))
  const moved = items[0]!
  assert.deepEqual(moved.owner, { bot: 'bot_b' })
  assert.deepEqual([moved.state, moved.links.urls, moved.ask?.question, moved.ask?.by, moved.owed, moved.moved], ['needs-you', ['https://example.com/1'], 'Ship it?', 's-shop', 2_000, true])
  assert.equal(moved.log.at(-1)?.what, 'Moved to Shop')
  assert.deepEqual(parseItem(JSON.parse(JSON.stringify(moved))), moved)
  assert.match(refusal(items, 1, { kind: 'assign', to: { bot: 'bot_b' }, name: 'Shop' }, 'person'), /already/)
  // To the person, or to a bot with no conversation to answer in, the question is dropped: no answer goes to the old bot.
  for (const to of ['person', { bot: 'bot_c' }] as const) {
    const gone = run(items, 1, { kind: 'assign', to, name: 'Other' }, 'person')[0]!
    assert.deepEqual([gone.state, gone.ask], ['active', undefined])
    assert.equal(gone.log.at(-1)?.what, 'The open question was dropped: Ship it?')
  }
  items = run(items, 1, { kind: 'assign', to: 'person', name: 'the person' }, 'person')
  assert.deepEqual([items[0]!.owner, items[0]!.owed, items[0]!.moved], ['person', undefined, undefined])
  items = run(items, 1, { kind: 'cancel', reason: 'No need' }, 'person')
  assert.match(refusal(items, 1, { kind: 'assign', to: { bot: 'bot_b' }, name: 'Shop' }, 'person'), /canceled/)
})
