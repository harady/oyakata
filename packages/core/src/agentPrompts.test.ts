import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askAnswered, askAnswerKeys, claudeInputEmpty, isFeedbackChoice, parseAskQuestions, parsePermissionRequest, screenChoices, selectorOpen } from './index.ts'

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
  assert.equal(askAnswered([color, toppings], [{ indices: [0] }, { indices: [] }]), false)
  assert.equal(askAnswered([color], [{ indices: [], other: 'Green' }]), true)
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

// Screens as Claude Code 2.1 and Codex draw them, read off a terminal and trimmed (private
// settings and rules replaced with neutral ones).
const rule = '─'.repeat(60)
const inputBox = (prompt = '❯ ') => [rule, prompt, rule, '  [Opus 5.5]', '  ⏵⏵ accept edits on (shift+tab to cycle)']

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
  assert.equal(selectorOpen(SCREENS.idle), false)
  assert.equal(selectorOpen([]), false)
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
