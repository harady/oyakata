import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askAnswerKeys, inputBoxOpen, claudeAsksAfterBox, claudeBoxRows, claudeInputEmpty, claudeInputHolds, claudeInputTyped, codexInputEmpty, codexModelSwitchMenu, draftShown, isFeedbackChoice, parseAskQuestions, parsePermissionRequest, screenChoices, screenShape, selectorOpen } from './index.ts'

const color = { question: 'Which color?', options: [{ label: 'Red' }, { label: 'Blue' }], multiSelect: false }
const toppings = { question: 'Which toppings?', options: [{ label: 'Egg' }, { label: 'Leek' }, { label: 'Pork' }], multiSelect: true }

test('a question prompt carries its questions; a plan approval its plan', () => {
  const ask = parsePermissionRequest('1', 's', {
    tool_name: 'AskUserQuestion',
    tool_input: { questions: [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }], multiSelect: false }, { question: 'no options' }] },
  })
  assert.deepEqual(ask?.questions, [{ question: 'Which color?', header: 'Color', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }], multiSelect: false }])
  assert.equal(ask?.answerInTerminal, true)
  const plan = parsePermissionRequest('2', 's', { tool_name: 'ExitPlanMode', tool_input: { plan: '# Plan\n1. Do it' } })
  assert.equal(plan?.plan, '# Plan\n1. Do it')
  assert.deepEqual(parseAskQuestions({}), [])
})

test('answers become the keys a person would press', () => {
  // One single-choice question: its number picks it and ends the prompt.
  assert.deepEqual(askAnswerKeys([color], [{ indices: [1] }]), [{ raw: '2' }])
  // Words of one's own go through "Type something" (the number after the options).
  assert.deepEqual(askAnswerKeys([color], [{ indices: [], other: 'Green' }]), [{ raw: '3' }, { text: 'Green' }, { raw: '\r' }])
  // Multiple choice toggles, moves on, and ends on Submit.
  assert.deepEqual(askAnswerKeys([toppings], [{ indices: [0, 2] }]), [{ raw: '1' }, { raw: '3' }, { raw: '\x1b[C' }, { raw: '\r' }])
  // Several questions end on Submit too.
  assert.deepEqual(askAnswerKeys([color, toppings], [{ indices: [0] }, { indices: [1] }]), [{ raw: '1' }, { raw: '2' }, { raw: '\x1b[C' }, { raw: '\r' }])
})

test('the choices a selector shows are read off the screen, in order from 1', () => {
  const screen = [
    // The plan's own steps, and an earlier question, are numbered too.
    '❯ 1. Red',
    '  2. Blue',
    'Steps 1. Create the file 2. Check it',
    'Claude has written up a plan and is ready to execute. Would you like to proceed?',
    '',
    ' ❯ 1. Yes, and use auto mode',
    '   2. Yes, manually approve edits',
    '   3. Tell Claude what to change',
    '      shift+tab to approve with this feedback',
  ]
  assert.deepEqual(screenChoices(screen), [
    { number: 1, label: 'Yes, and use auto mode' },
    { number: 2, label: 'Yes, manually approve edits' },
    { number: 3, label: 'Tell Claude what to change' },
  ])
  assert.deepEqual(screenChoices(['Steps: 2. not a list', 'nothing here']), [])
  assert.equal(isFeedbackChoice('Tell Claude what to change'), true)
  assert.equal(isFeedbackChoice('Yes, manually approve edits'), false)
})

const modelSwitch = [
  '  Approaching rate limits',
  '  Switch to sample-mini for lower credit usage?',
  '',
  '› 1. Switch to sample-mini                  Uses fewer credits',
  '                                            for short tasks.',
  '  2. Keep current model',
  '  3. Keep current model (never show again)  Hide model reminders.',
  '',
  '  enter select · esc back',
]

test('reads the Codex model switch question and its numbered shortcuts', () => {
  assert.deepEqual(codexModelSwitchMenu(['  1. Old output', ...modelSwitch]), {
    title: 'Approaching rate limits',
    question: 'Switch to sample-mini for lower credit usage?',
    options: [
      { number: 1, label: 'Switch to sample-mini', description: 'Uses fewer credits for short tasks.' },
      { number: 2, label: 'Keep current model', description: '' },
      { number: 3, label: 'Keep current model (never show again)', description: 'Hide model reminders.' },
    ],
  })
})

test('leaves other or partial menus to the terminal', () => {
  assert.equal(codexModelSwitchMenu(modelSwitch.slice(1)), null)
  assert.equal(codexModelSwitchMenu(modelSwitch.filter((line) => !line.startsWith('  2.'))), null)
  assert.equal(codexModelSwitchMenu([...modelSwitch, '› Write a test']), null)
  assert.equal(codexModelSwitchMenu(modelSwitch.map((line) => line.replace('enter select', 'enter continue'))), null)
  assert.equal(codexModelSwitchMenu(modelSwitch.map((line) => line.replace('› 1.', '  1.'))), null)
})

// Screens as Claude Code 2.1 and Codex draw them, read off a terminal and trimmed (private
// settings and rules replaced with neutral ones).
const rule = '─'.repeat(60)
const inputBox = (prompt = '❯ ') => [rule, prompt, rule, '  [Opus 5.5]', '  ⏵⏵ accept edits on (shift+tab to cycle)']

test('Codex needs an empty input box before it can take held mail', () => {
  const empty = (lines: string[]) => codexInputEmpty(lines, lines)
  assert.equal(empty(['Loading the session…']), null)
  assert.equal(empty(['Trust this folder?', '› 1. Trust and continue', '  enter continue · esc back']), null)
  assert.equal(empty(['›']), true)
  const footer = ['', '  gpt-5 default · ~/project', '  ← for agents · ? for shortcuts']
  assert.equal(codexInputEmpty(['›', ...footer], ['› Ask Codex to do anything', ...footer]), true)
  assert.equal(empty(['› still typing', ...footer]), false)
  assert.equal(empty(['›', '  an unsent second line', ...footer]), false)
  assert.equal(empty(['›', '', '  an unsent third line', '  ›', ...footer]), false)
})

test("Claude Code's input box is read without its faint example", () => {
  // As the screen reads with faint text left out (Claude Code 2.1.332 draws the empty box's example faint).
  assert.equal(claudeInputEmpty(['', ...inputBox('❯ ')]), true)
  assert.equal(claudeInputEmpty(['', ...inputBox('❯')]), true)
  assert.equal(claudeInputEmpty(['', ...inputBox('❯ fix the login')]), false)
  assert.equal(claudeInputEmpty(['', rule, '❯ first line', 'second line', rule]), false)
  // No box at the bottom (a selector, output still coming): not known, so nothing is typed.
  assert.equal(claudeInputEmpty(['✻ Working… (12s · esc to interrupt)']), null)
  assert.equal(claudeInputEmpty(['  Select model', '  Enter to confirm · Esc to exit']), null)
  assert.equal(claudeInputEmpty([]), null)
})

test('words left unsent are found in a box of any height, and told from a menu', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `${i ? '  ' : ''}line ${i + 1} of my words`)
  const claude = (rows: string[], under = ['  [Opus 5.5]', '  ⏵⏵ accept edits on (shift+tab to cycle)'], top = rule) => {
    const lines = ['● Done.', '', rule, 'An answer with a rule of its own', '', top, `❯ ${rows[0]}`, ...rows.slice(1), rule, ...under]
    return draftShown('claude', lines, lines)
  }
  const files = Array.from({ length: 8 }, (_, i) => `  + src/file${i}.ts`)
  assert.equal(claude(['']), false)
  assert.equal(claude([''], files), false)
  for (const n of [1, 3, 9, 10, 30]) {
    assert.equal(claude(words(n)), true, `${n} lines`)
    assert.equal(claude(words(n), files), true, `${n} lines, files listed under them`)
  }
  assert.equal(claude(['1. fix the login', '  2. then the docs']), true)
  assert.equal(claude(['1. fix the login', '  2. then the docs'], undefined, `${'─'.repeat(20)} docs-review ──`), true)
  assert.equal(claude(['one', `  ${rule}`, '  two']), true)
  const shell = ['● Done.', rule, '! npm run build', rule, '  ! for bash mode']
  assert.equal(draftShown('claude', shell, shell), true)
  const scrolled = [`─── ↑ more above ${'─'.repeat(40)}`, ...words(20), rule, '  [Opus 5.5]']
  assert.equal(draftShown('claude', scrolled, scrolled), true)
  const example = [rule, '❯ Try "fix lint errors"', rule]
  assert.equal(draftShown('claude', example, example, true), false)
  const menu = ['● Done.', rule, '  Select model', '❯ 1. Default', '  2. Opus', '  Enter to confirm · Esc to exit']
  assert.equal(draftShown('claude', menu, menu), false)
  assert.equal(draftShown('claude', ['● Done.'], ['● Done.']), null)
  const codex = (rows: string[], footer = ['', '  gpt-5 default · ~/project', '  ← for agents · ? for shortcuts'], drawn = rows) =>
    draftShown('codex', ['• Done.', '', ...rows, ...footer], ['• Done.', '', ...drawn, ...footer])
  assert.equal(codex(['›'], undefined, ['› Ask Codex to do anything']), false)
  assert.equal(codex([`› ${words(1)[0]}`, ...words(30).slice(1)]), true)
  assert.equal(codex(['› 1. fix the login', '  2. then the docs']), true)
  assert.equal(codex(['› 1. press enter to continue', '  2. then the docs']), true)
  assert.equal(codex(['› 1. Trust and continue', '  2. Quit'], ['', '  enter continue · esc back']), false)
  assert.equal(codex(['› 1. Yes', '  2. No'], ['', '  Press enter to confirm or esc to go back']), false)
  assert.equal(codex(words(40)), null)
})

test("what is typed in Claude Code's input box is read, its lines joined", () => {
  assert.equal(claudeInputTyped(['', ...inputBox('❯ ')]), '')
  assert.equal(claudeInputTyped(['', ...inputBox('❯ [Pasted text #1 +3 lines]')]), '[Pasted text #1 +3 lines]')
  // Words typed after a paste show after it.
  assert.equal(claudeInputTyped(['', ...inputBox('❯ [Pasted text #1 +3 lines]and mine')]), '[Pasted text #1 +3 lines]and mine')
  assert.equal(claudeInputTyped(['', rule, '❯ first line', 'second line', rule]), 'first linesecond line')
  assert.equal(claudeInputTyped(['  Select model', '  Enter to confirm · Esc to exit']), null)
  // A long message in a hidden 80x24 terminal: the box's "❯" has scrolled off above its "↑" rule.
  const status = `${'─'.repeat(80)}  [Opus 5.5] ctx: 12%`
  const scrolled = ['✻ Idle · 3m', '─── ↑ more above ' + '─'.repeat(40), '  second line of the message', '  third line', status, '  ⏵⏵ bypass permissions on']
  assert.equal(claudeInputTyped(scrolled), 'second line of the message  third line')
  assert.equal(claudeInputEmpty(scrolled), false)
})

test('the bottom of a screen is told to the log with its words hidden, its marks kept', () => {
  // As Claude Code 2.1.337 draws a named conversation's box (a Japanese name drawn into its rule).
  const screen = [
    '● Done. The tests pass.',
    '',
    '─'.repeat(64) + ' 担当・調査担当1 ─',
    '❯ ',
    '─'.repeat(87),
    '  [Opus 5.5] ctx: 19%',
    '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent',
  ]
  assert.deepEqual(screenShape(screen), [
    '● x×4. xxx x×5 x×4.',
    '─×64 xx・x×5 ─',
    '❯',
    '─×87',
    '  [x×4 x.x] xxx: xx%',
    '  ⏵⏵ x×6 x×11 xx (x×5+xxx xx x×5) · ← x x×5',
  ])
  // Only its last lines; a long run of spaces counted too.
  assert.deepEqual(screenShape(screen, 2), ['  [x×4 x.x] xxx: xx%', '  ⏵⏵ x×6 x×11 xx (x×5+xxx xx x×5) · ← x x×5'])
  assert.deepEqual(screenShape(['      ◐ medium · /effort']), ['_×6◐ x×6 · /x×6'])
  assert.deepEqual(screenShape(['', '   ']), [])
})

test("Claude Code's unstyled example is empty only with evidence from its cursor and input", () => {
  const example = inputBox('❯\u00a0Try "fix typecheck errors"')
  assert.equal(claudeInputEmpty(example, true), true)
  assert.equal(claudeInputEmpty(example), false)
  assert.equal(claudeInputEmpty(inputBox('❯ Try "fix typecheck errors" now'), true), false)
  assert.equal(claudeInputEmpty([rule, '❯ Try "fix typecheck errors"', 'next line', rule], true), false)
})

test("Claude Code's input box is told to hold a pasted text, wrapped or shown in its place", () => {
  const message = 'Please continue from where you left off.'
  const typed = (...rows: string[]) => claudeInputTyped(['', rule, ...rows, rule]) ?? ''
  assert.equal(claudeInputHolds(typed(`❯ ${message}`), message), true)
  // Wrapped at the box's width, the space at the row's end not drawn.
  assert.equal(claudeInputHolds(typed('❯ Please continue from where', '  you left off.'), message), true)
  // A long paste, or one of several lines, shows as a stand-in.
  assert.equal(claudeInputHolds(typed('❯ [Pasted text #1 +3 lines]'), 'one\ntwo\nthree\nfour'), true)
  assert.equal(claudeInputHolds(typed('❯ [Pasted text #2]'), 'word '.repeat(240)), true)
  // Other words, words added to it, or nothing: not just the paste.
  assert.equal(claudeInputHolds(typed('❯ fix the login'), message), false)
  assert.equal(claudeInputHolds(typed(`❯ ${message} and more`), message), false)
  assert.equal(claudeInputHolds(typed('❯ [Pasted text #1 +3 lines]and mine'), 'one\ntwo\nthree\nfour'), false)
  assert.equal(claudeInputHolds(typed('❯ '), message), false)
  // The start of a long message scrolled out of view: its end is what is left, and still the message.
  const long = 'first line of a long message\nsecond line of a long message\nthird line of a long message'
  assert.equal(claudeInputHolds('second line of a long message  third line of a long message', long), true)
  assert.equal(claudeInputHolds('third line of another message', long), false)
  assert.equal(claudeInputHolds('line of a long', long), false)
})

test('an input box whose rules run the full width is read as well', () => {
  // A rule as wide as the terminal makes the next line its continuation, and the screen
  // joins the two (Claude Code 2.1.332, at any width).
  for (const width of [40, 80, 147]) {
    const wide = '─'.repeat(width)
    const box = (typed: string) => ['● OK', '✻ Worked for 2s', `${wide}❯${typed}`, `${wide}  [Opus 5.5] ctx: 7%`, '  ⏵⏵ bypass permissions on (shift+tab to cycle)']
    assert.equal(claudeInputEmpty(box(' ')), true, `empty at ${width}`)
    assert.equal(claudeInputEmpty(box('')), true, `empty at ${width}`)
    assert.equal(claudeInputEmpty(box(' fix the login')), false, `half-typed at ${width}`)
    // Typed text long enough to wrap is joined to the prompt line as well.
    assert.equal(claudeInputEmpty(['', `${wide}❯ ${'x'.repeat(width)}more`, wide]), false, `wrapped at ${width}`)
    // Some rows of the box drawn apart, some joined.
    assert.equal(claudeInputEmpty(['', wide, '❯ ', `${wide}  [Opus 5.5]`]), true, `mixed at ${width}`)
  }
  // Not a prompt after the rule (a dialog drawn under a line): no box, so nothing is typed.
  assert.equal(claudeInputEmpty(['', `${rule}  Do you trust this folder?`, '  1. Yes', `${rule}  Enter to confirm · Esc to exit`]), null)
  // Once the conversation has a name, Claude Code draws it into the box's top rule.
  const named = [
    '❯ /rename docs-review',
    '  ⎿  Session renamed to: docs-review',
    `${'─'.repeat(120)} docs-review `,
    '❯',
    `${'─'.repeat(147)}  [Opus 5.5] ctx: 7%`,
    '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent',
  ]
  assert.equal(claudeInputEmpty(named), true)
  assert.equal(claudeInputEmpty(named.map((l) => (l === '❯' ? '❯ half typed' : l))), false)
  assert.equal(claudeInputEmpty(['', `${'─'.repeat(60)} docs-review ${'─'.repeat(4)}❯ `, `${'─'.repeat(80)}  [Opus 5.5]`]), true)
  assert.equal(selectorOpen(['  Select model', '  Enter to confirm · Esc to exit', ...named.slice(2)]), false)
  // A menu stays open even with its frame joined to its lines, or to its chosen row.
  assert.equal(selectorOpen(['', `${rule}  Select model`, '  1. Default', '  Enter to confirm · Esc to exit']), true)
  assert.equal(selectorOpen(['', 'Select model', `${rule}❯ 1. Default`, '  2. Sonnet', '  Enter to confirm · Esc to exit']), true)
  // A menu that has closed, its hint still above the box: the box is back, so none is open.
  const wide = '─'.repeat(147)
  assert.equal(selectorOpen(['  Select model', '  Enter to confirm · Esc to exit', `${wide}❯ `, `${wide}  [model]`]), false)
  // Claude Code 2.1.357 asks whether to trust a new folder under a rule of its own: a selector,
  // for all the rule, whichever choice its arrow is on.
  const trust = (first: string, second: string) => [wide, ' Trust this folder?', ' /home/me/work', '', ' Files here can run code without asking. Learn more', '', ` ${first} No, exit`, ` ${second} Yes, I trust this folder`, '', ' enter to confirm · esc to cancel']
  assert.equal(selectorOpen(trust('❯', ' ')), true)
  assert.equal(selectorOpen(trust(' ', '❯')), true)
  assert.equal(selectorOpen([...trust(' ', '❯').slice(0, 2), ' '.repeat(2) + 'C:\\Users\\me\\a folder with a long name', ...trust(' ', '❯').slice(2)]), true)
  // The input box, its bottom rule and footer last, is none, nor one with a hint of a menu above it.
  assert.equal(selectorOpen(['● Done', '', wide, '❯ ', wide, '  ? for shortcuts']), false)
  assert.equal(selectorOpen(['  Enter to confirm · Esc to exit', wide, '❯ ', wide, '  ⏵⏵ accept edits on (shift+tab to cycle)']), false)
})

test("Claude Code's input box is found with its buddy drawn beside it, and all across", () => {
  // As Claude Code 2.1.348 draws them in fullscreen, 100 columns wide.
  const line = '─'.repeat(86)
  const beside = (row: string, picture: string) => row.padEnd(86) + picture.padEnd(14)
  const above = ['● OK'.padEnd(100), beside('', '    .---.')]
  const hint = beside('  ⏵⏵ auto mode on (shift+tab to cycle)', '    Parasol')
  const top = beside(line, '  <( ✦   \\_//')
  const under = beside(line, '    `-||-´')
  const found = { top: 2, under: 4, width: 86 }
  assert.deepEqual(claudeBoxRows([...above, top, beside('❯ ', '   (###\\___/'), under, hint], 100), found)
  assert.deepEqual(claudeBoxRows([...above, top, beside('❯ fix the login', '   (###\\___/'), under, hint], 100), found)
  // Words of several rows, wide characters as "x"s; the conversation's name in the top rule.
  const rows = [beside('❯ first line', '   (###\\___/'), beside('  ' + 'x'.repeat(84), ''), beside('  third line', '')]
  assert.deepEqual(claudeBoxRows([...above, top, ...rows, under, hint], 100), { ...found, under: 6 })
  assert.deepEqual(claudeBoxRows([...above, beside('─'.repeat(70) + ' docs-review ───', '  <( ✦   \\_//'), rows[0]!, under, hint], 100), found)
  // More words than the box has rows: its "❯" has scrolled off above the "↑" in its rule.
  assert.deepEqual(claudeBoxRows([...above, beside('─── ↑ 3 more above ' + '─'.repeat(67), '  <( ✦   \\_//'), rows[2]!, under, hint], 100), found)
  // Nothing beside it: the box takes every column, or all but the last ones.
  const wide = '─'.repeat(100)
  assert.deepEqual(claudeBoxRows(['', wide, '❯ ', wide, '  ⏵⏵ auto mode on'], 100), { top: 1, under: 3, width: 100 })
  assert.deepEqual(claudeBoxRows(['', '─'.repeat(98), '❯ ', '─'.repeat(98)], 100), { top: 1, under: 3, width: 100 })
  assert.deepEqual(claudeBoxRows(['', '─'.repeat(80) + ' docs-review ', '❯ ', wide], 100), { top: 1, under: 3, width: 100 })
  // No box: a menu's frame, rules of two widths, words that run on past the rule, one rule, none.
  assert.equal(claudeBoxRows([wide, '❯ 1. Default', wide], 100), null)
  // Rules drawn in a terminal a little wider than it is now go on in the next row.
  for (const rest of ['─', '────', '─'.repeat(12)]) assert.equal(claudeBoxRows(['', wide, rest, '❯ ', wide, rest, '  [model]'], 100), null, rest)
  assert.equal(claudeBoxRows(['─'.repeat(40), '❯ ', line], 100), null)
  assert.equal(claudeBoxRows([top, '❯ ' + 'word '.repeat(19), under], 100), null)
  assert.equal(claudeBoxRows(['● OK', line, '  an answer'], 100), null)
  assert.equal(claudeBoxRows([], 100), null)
})

const SCREENS = {
  idle: ['', ...inputBox('❯ Try "refactor <filepath>"')],
  model: [
    '▔'.repeat(60),
    '  Select model',
    '  Your pick is the default for new sessions. For other models, use --model.',
    '',
    '  ❯ 1.  Default (recommended) ✔  Opus 5.5 · Best for everyday, complex tasks',
    '    2.  Opus 5.5                 For complex work and everyday tasks',
    '    3.  Sonnet 5.5               Most efficient for simpler tasks',
    '    ▸   More models',
    '',
    '  ◐ Medium effort (default) ←/→ to adjust',
    '',
    '  s to use this session only · Enter to save · Esc to cancel',
  ],
  // A long menu: no pointer is drawn (the current line is only colored), and its top has scrolled away.
  config: ['    Time format                                 auto ›', '    Theme                                       Dark mode ›', '    Editor mode                                 normal', '    ↓ 8 more', '', '  ↓ to navigate · ↑ to switch tabs · Esc to go back'],
  permissions: [
    '  Permissions  Recently blocked   Allow   Ask   Deny',
    '  ╭' + '─'.repeat(56) + '╮',
    '  │ ⌕ Search…' + ' '.repeat(45) + '│',
    '  ╰' + '─'.repeat(56) + '╯',
    '  ❯ Add a new rule…',
    '    Bash(npm test *)',
    '    ↓ 3 more',
    '',
    '  ↓ to navigate · ←/→ to switch · / to search · Esc to close',
  ],
  chrome: [
    '▔'.repeat(60),
    '  Claude in Chrome',
    '',
    '  Status:      ◯ not enabled in this session',
    '',
    '  ❯ Manage permissions',
    '    Reconnect extension',
    '    Turn on by default',
    '',
    '  Learn more: https://code.claude.com/docs/en/chrome',
    '',
    '  ↑/↓ to navigate · Enter to select · Esc to close',
  ],
  codexTrust: [
    '  Trust this folder? Codex can read, edit, and run files here.',
    '› 1. Trust and continue',
    '  2. Back to Agent Command Center',
    '  enter continue · esc back',
  ],
}

test('a selector the agent opened in its terminal is found on real screens', () => {
  for (const name of ['model', 'config', 'permissions', 'chrome', 'codexTrust'] as const) assert.equal(selectorOpen(SCREENS[name]), true, name)
  // Picking a buddy, before it has hatched and while it does (Claude Code 2.1.348).
  for (const key of ['←/→ to choose · enter to hatch', 'enter to skip', '←/→ to choose · enter to close']) assert.equal(selectorOpen(['        ✻', `  ${key} · learn more: code.claude.com/docs/en/buddy`]), true, key)
  assert.equal(selectorOpen(SCREENS.idle), false)
  assert.equal(selectorOpen([]), false)
})

test('a screen that only waits to be passed, with no list, counts too', () => {
  // As after signing in: what is sent meanwhile would be lost in it.
  assert.equal(selectorOpen(['  Logged in as someone@example.com', '  Login successful. Press Enter to continue…']), true)
  assert.equal(selectorOpen(['  Press Enter to retry.']), true)
  assert.equal(selectorOpen(['  Browser didn’t open? Use the url below to sign in:', '  https://example.com/oauth', '  Paste code here if prompted >']), true)
  // Words about the key, in an answer or above the input box, do not.
  assert.equal(selectorOpen(['● The installer says: press Enter to continue, then wait.']), false)
  assert.equal(selectorOpen(['  Login successful. Press Enter to continue…', '', ...inputBox()]), false)
})

test('Claude Code’s choice of how to sign in counts, under the rule it draws', () => {
  // As Claude Code 2.1.332 shows it after /login, the rule on its own line or joined to the next.
  const rule = '─'.repeat(120)
  const dialog = [
    '  Login',
    '  Claude Code can be used with your Claude subscription or billed based on API usage through your Console account.',
    '  Select login method:',
    '  ❯ 1. Claude account with subscription · Individual, Team, or Enterprise',
    '    2. Anthropic Console account · API usage billing',
    '    3. 3rd-party platform · Bedrock, Microsoft Foundry, Google Vertex AI',
    '  Esc to cancel',
  ]
  assert.equal(selectorOpen(['❯ /login', rule, ...dialog]), true)
  assert.equal(selectorOpen(['❯ /login', `${rule}${dialog[0]}`, ...dialog.slice(1)]), true)
  assert.equal(selectorOpen([rule, '  Login successful. Press Enter to continue…']), true)
  // Once it is closed, the input box is back and nothing waits.
  assert.equal(selectorOpen(['❯ /login', '  ⎿  Login interrupted', rule, '❯ ', rule, '  [Sonnet] ctx: 7%']), false)
})

test('the conversation above the input box never counts as a selector', () => {
  // Claude Code draws the user's own messages as "❯ text"; the answers can name keys.
  const conversation = (...lines: string[]) => [...lines, '', ...inputBox()]
  assert.equal(selectorOpen(conversation('❯ add a close hint', '', '● Done: the dialog now says "Enter to select · Esc to close".')), false)
  assert.equal(selectorOpen(conversation('❯ make the list keyboard friendly', '', '● Use h/j/k/l to navigate · Enter to select.')), false)
  assert.equal(selectorOpen(conversation('❯ 1. Fix the build', '  2. Run the tests', '', '● Both done.')), false)
  // While the agent works, its input box stays, and "esc to interrupt" is not a selector's key.
  assert.equal(selectorOpen(['✻ Working… (12s · esc to interrupt)', '', ...inputBox()]), false)
  assert.equal(selectorOpen(['✻ Working… (12s · esc to interrupt)']), false)
})

test('a prompt Claude Code holds back until the box is sent or cleared says so above the box', () => {
  const rule = '─'.repeat(60)
  const held = ['  3. No', '', '  Send or clear your message to answer · ctrl+s to stash', '', rule, '❯ also say hello', rule, '  [model]']
  assert.equal(claudeAsksAfterBox(held), true)
  assert.equal(claudeInputTyped(held), 'also say hello')
  assert.equal(claudeAsksAfterBox(['  Send or clear your message to an', 'swer · ctrl+s to stash', rule, '❯ hello', rule]), true)
  // Answering it, the box is gone; and the words alone, far above the box, are only words.
  assert.equal(claudeAsksAfterBox([' Do you want to create note.txt?', ' ❯ 1. Yes', '   2. No', ' Esc to cancel']), false)
  assert.equal(claudeAsksAfterBox(['Send or clear your message to answer', 'one', 'two', 'three', rule, '❯ hello', rule]), false)
  assert.equal(claudeAsksAfterBox(['', rule, '❯ Send or clear your message to answer', rule]), false)
})

test('where text is pasted into a terminal', () => {
  const rule = '─'.repeat(40)
  const open = (vendor: string, screen: string[]) => inputBoxOpen(vendor, screen, screen)
  // Claude Code's box, also while it works and with a draft taller than the screen.
  assert.equal(open('claude', ['Done.', rule, '❯ ', rule, '  ? for shortcuts']), true)
  assert.equal(open('claude', ['✻ Working… (esc to interrupt)', rule, '❯ fix the login', '  and the tests', rule]), true)
  assert.equal(open('claude', ['─── ↑ 12 more lines', '  the end of a long draft', rule]), true)
  // Codex's box, empty or with a draft of several lines.
  assert.equal(open('codex', ['• Done.', '', '› ', '', '  100% context left']), true)
  assert.equal(open('codex', ['• Done.', '', '› fix the login', '  and the tests', '', '  100% context left']), true)
  for (const vendor of ['claude', 'codex']) {
    // Codex asking to run a command, a list of choices with no hint, a screen with nothing yet.
    assert.equal(open(vendor, ['› run the tests', '', '  Would you like to run the following command?', '  $ npm test', '› 1. Yes, proceed (y)', '  2. No (esc)']), false)
    assert.equal(open(vendor, [rule, '❯ 1. Default', '  2. Opus', rule]), false)
    assert.equal(open(vendor, []), false)
  }
  // Another agent: unless it shows something to pick from.
  assert.equal(open('gemini', ['> ']), true)
  assert.equal(open('gemini', ['  1. Yes', '  2. No', 'Enter to select · Esc to cancel']), false)
})
