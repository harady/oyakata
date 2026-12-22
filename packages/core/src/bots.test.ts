import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BOT_LIMITS, BOT_PROJECTS_MAX, BOT_ROLE_MAX, botAgentsFile, botClaudePermissions, botFolderName, botNamed, botOfSessionIn, changeBot, cleanBotDraft, newBot, parseBot, type Bot } from './index.ts'

const ROOT = process.platform === 'win32' ? 'C:\\data' : '/data'

function bot(over: Partial<Bot> = {}): Bot {
  const made = newBot({ name: 'News', role: 'Read the news.', projects: [], vendor: 'claude' }, { id: 'bot_a1', folder: `${ROOT}/bots/news`, workbenchId: 'wb_1', homeSessionId: 's_1', now: 5 }, [])
  return { ...made, ...over }
}

test('a bot is made with a name no other bot has, of an agent that reads its folder', () => {
  const others = [bot()]
  assert.deepEqual(cleanBotDraft({ name: '  ', vendor: 'claude' }, others), { ok: false, error: 'Give the bot a name.' })
  assert.deepEqual(cleanBotDraft({ name: 'news', vendor: 'claude' }, others), { ok: false, error: 'Another bot has this name.' })
  assert.deepEqual(cleanBotDraft({ name: 'Grok bot', vendor: 'grok' }, others), { ok: false, error: 'This agent cannot be a bot yet.' })
  const made = cleanBotDraft({ name: 'Tester\nTwo', role: 'x'.repeat(BOT_ROLE_MAX + 50), projects: ['relative/path', `${ROOT}/app`, `${ROOT}/app/`, 5], vendor: 'codex', launch: { model: 'gpt; rm', effort: 'high' } }, others)
  assert.ok(made.ok)
  assert.equal(made.draft.name, 'Tester Two')
  assert.equal(made.draft.role.length, BOT_ROLE_MAX)
  assert.deepEqual(made.draft.projects, [`${ROOT}/app`])
  assert.deepEqual(made.draft.launch, { effort: 'high' })
})

test('at most so many folders are kept for a bot to work in', () => {
  const many = Array.from({ length: BOT_PROJECTS_MAX + 3 }, (_, i) => `${ROOT}/p${i}`)
  const made = cleanBotDraft({ name: 'Many', vendor: 'claude', projects: many }, [])
  assert.ok(made.ok)
  assert.equal(made.draft.projects.length, BOT_PROJECTS_MAX)
})

test("a bot's folder is named after it in small letters, or 'bot' when none are left, unlike the ones there", () => {
  assert.equal(botFolderName('News Desk!', []), 'news-desk')
  assert.equal(botFolderName('Café', []), 'cafe')
  assert.equal(botFolderName('ニュース係', []), 'bot')
  assert.equal(botFolderName('ニュース係', ['bot', 'BOT-2']), 'bot-3')
  assert.equal(botFolderName('News', ['news']), 'news-2')
  // Names Windows keeps for its devices are not folders there.
  assert.equal(botFolderName('Con', []), 'con-bot')
  assert.equal(botFolderName('LPT1', []), 'lpt1-bot')
})

test('a new bot starts with the usual limits and a colour no other bot has', () => {
  const first = bot()
  assert.deepEqual(first.limits, BOT_LIMITS)
  assert.equal(first.createdAt, 5)
  const second = newBot({ name: 'Two', role: '', projects: [], vendor: 'claude' }, { id: 'bot_b2', folder: `${ROOT}/bots/two`, workbenchId: 'wb_2', homeSessionId: 's_2', now: 6 }, [first])
  assert.notEqual(second.color, first.color)
  assert.equal(second.homeSessionId, 's_2')
})

test('a bot read back keeps what it had, and what is not a bot is dropped', () => {
  const saved = JSON.parse(JSON.stringify({ ...bot(), paused: true, workSessionId: 's_w', lookAround: { hours: [9, 9, 30, 13], weekdaysOnly: true, focus: 'tests' }, limits: { wakesPerDay: 9999, usagePercent: 0, workers: 'x' } }))
  const back = parseBot(saved)
  assert.ok(back)
  assert.equal(back.paused, true)
  assert.equal(back.workSessionId, 's_w')
  assert.deepEqual(back.lookAround, { hours: [9, 13], weekdaysOnly: true, focus: 'tests' })
  assert.deepEqual(back.limits, { wakesPerDay: 500, usagePercent: 1, workers: BOT_LIMITS.workers })
  assert.equal(parseBot({ ...saved, id: 'not a bot' }), null)
  assert.equal(parseBot({ ...saved, folder: 'bots/news' }), null)
  assert.equal(parseBot({ ...saved, workbenchId: '' }), null)
  assert.equal(parseBot({ ...saved, color: 'plaid' })?.color, 'orange')
})

test('a change to a bot keeps its folder, and a name another bot has is refused', () => {
  const a = bot({ launch: { model: 'opus' } })
  const others = [a, bot({ id: 'bot_b2', name: 'Other' })]
  assert.deepEqual(changeBot(a, { name: 'other' }, others), { ok: false, error: 'Another bot has this name.' })
  const changed = changeBot(a, { name: 'News', role: 'New role', folder: `${ROOT}/elsewhere`, launch: null, paused: true, limits: { workers: 5 } }, others)
  assert.ok(changed.ok)
  assert.equal(changed.bot.role, 'New role')
  assert.equal(changed.bot.folder, a.folder)
  assert.equal(changed.bot.launch, undefined)
  assert.equal(changed.bot.paused, true)
  assert.deepEqual(changed.bot.limits, { ...BOT_LIMITS, workers: 5 })
  const again = changeBot(changed.bot, { paused: false }, others)
  assert.ok(again.ok)
  assert.equal('paused' in again.bot, false)
})

test("a bot's conversations are its own; other sessions are no bot's", () => {
  const a = bot({ workSessionId: 's_work' })
  assert.equal(botOfSessionIn([a], 's_1'), a)
  assert.equal(botOfSessionIn([a], 's_work'), a)
  assert.equal(botOfSessionIn([a], 's_other'), null)
})

test("the role file says who the bot is, its role, its folders, and to read its memory first", () => {
  const text = botAgentsFile(bot({ projects: [`${ROOT}/app`] }))
  assert.match(text, /^# News\n/)
  assert.match(text, /Read the news\./)
  assert.match(text, /Read MEMORY\.md in this folder before anything else/)
  assert.ok(text.includes(`This folder is yours: ${ROOT}/bots/news`))
  assert.ok(text.includes(`  - ${ROOT}/app`))
  assert.ok(text.split('\n').length <= 40)
  assert.match(botAgentsFile(bot({ role: '' })), /No role was given yet/)
})

test("a bot's Claude Code conversation is given its folders and its own oyakata commands", () => {
  const given = botClaudePermissions(bot({ projects: [`${ROOT}/app`, `${ROOT}/docs`] }))
  assert.deepEqual(given.additionalDirectories, [`${ROOT}/app`, `${ROOT}/docs`])
  assert.deepEqual(given.allow, [
    'Bash(oyakata item *)', 'PowerShell(oyakata item *)',
    'Bash(oyakata session list *)', 'PowerShell(oyakata session list *)',
    'Bash(oyakata session read *)', 'PowerShell(oyakata session read *)',
  ])
  // Only commands of its own: none that sends, starts or changes another session.
  assert.ok(given.allow.every((rule) => /^(Bash|PowerShell)\(oyakata (item|session list|session read) \*\)$/.test(rule)))
  assert.deepEqual(botClaudePermissions(bot({ projects: [] })).additionalDirectories, [])
})

test('what a bot was made to look at is kept, and read back', () => {
  const made = cleanBotDraft({ name: 'Docs', vendor: 'claude', lookFocus: ' Docs out of date. ' }, [])
  assert.ok(made.ok)
  const kept = newBot(made.draft, { id: 'bot_c3', folder: `${ROOT}/bots/docs`, workbenchId: 'wb_3', homeSessionId: 's_3', now: 7 }, [])
  assert.equal(parseBot(JSON.parse(JSON.stringify(kept)))?.lookFocus, 'Docs out of date.')
  assert.equal(kept.lookAround, undefined)
})

test('a bot is told of the other bots: whom to hand work to, what for and where', () => {
  const me = { name: 'Desk', role: 'Take requests.', folder: '/data/bots/desk', projects: [] }
  assert.doesNotMatch(botAgentsFile(me), /The other bots/)
  const text = botAgentsFile(me, [{ name: 'Shop', role: `Look after the shop.\nMore detail.`, projects: ['/work/shop', '/work/api'] }, { name: 'Posts', role: 'x'.repeat(300), projects: [] }])
  assert.match(text, /- "Shop": Look after the shop\. \(folders: \/work\/shop, \/work\/api\)\n/)
  assert.doesNotMatch(text, /More detail/)
  assert.match(text, new RegExp(`- "Posts": ${'x'.repeat(120)}…\\n`))
  assert.match(text, /oyakata session send --to "<name>"/)
  const many = Array.from({ length: 23 }, (_, i) => ({ name: `B${i}`, role: '', projects: [] }))
  assert.match(botAgentsFile(me, many), /- and 3 more/)
})

test('a message may name a bot by its own name', () => {
  const list = [{ name: 'Shop' }, { name: 'Posts' }]
  assert.equal(botNamed(list, ' shop ')?.name, 'Shop')
  assert.equal(botNamed(list, 'Sho'), undefined)
})
