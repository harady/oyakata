import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askAnswered, askAnswerKeys, isFeedbackChoice, keyedChoices, parseAskQuestions, parsePermissionRequest, screenChoices } from './index.ts'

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

test("Codex's approval prompt gives each choice with the key that picks it", () => {
  // As Codex 0.172 draws it, seen in a real session.
  const screen = [
    'Would you like to run the following command?',
    'Reason: the workspace is read-only',
    ` $ node -e "require('fs').writeFileSync('probe.txt','x')"`,
    '› 1. Yes, proceed (y)',
    "  2. Yes, and don't ask again for commands that start with `node -e` (p)",
    '  3. No, and tell Codex what to do differently (esc)',
    '',
    'Press enter to confirm or esc to cancel',
  ]
  assert.deepEqual(keyedChoices(screen), [
    { number: 1, label: 'Yes, proceed', key: 'y' },
    { number: 2, label: "Yes, and don't ask again for commands that start with `node -e`", key: 'p' },
    { number: 3, label: 'No, and tell Codex what to do differently', key: '\x1b' },
  ])
  // A label cut off at the edge of a narrow terminal has lost its key: its number picks it.
  assert.deepEqual(keyedChoices(['› 1. Yes, proceed (y)', "  2. Yes, and don't ask again for commands that st"]).map((c) => c.key), ['y', '2'])
  assert.deepEqual(keyedChoices(['nothing here']), [])
})
