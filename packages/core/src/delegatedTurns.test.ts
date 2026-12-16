import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DelegatedTurns, isPersonsPrompt, parseClaudeHookPayload, promptsAreTold, sessionMailText, sessionReportText, sessionWatchStoppedText } from './index.ts'

test('a prompt is a person’s unless the app typed it for an agent, or the agent put it in itself', () => {
  assert.equal(isPersonsPrompt('Fix the loader'), true)
  assert.equal(isPersonsPrompt(sessionMailText({ title: 'Lead', vendor: 'claude' }, 'Please rebase.')), false)
  assert.equal(isPersonsPrompt(sessionReportText({ title: 'Lane', vendor: 'codex' }, 'finished', 'ok')), false)
  assert.equal(isPersonsPrompt(sessionWatchStoppedText({ title: 'Lane', vendor: 'codex' })), false)
  assert.equal(isPersonsPrompt('<task-notification>\n<status>completed</status>\n</task-notification>'), false)
  // What the app asks after a restart, in its words now and before.
  assert.equal(isPersonsPrompt('Oyakata restarted while you were working, so your work stopped partway. Please continue from where you left off.'), false)
  assert.equal(isPersonsPrompt("Oyakata's session host was restarted while you were working, so your work stopped partway. Please continue from where you left off."), false)
  assert.equal(isPersonsPrompt('Oyakata が再起動したため、作業が途中で止まりました。止まったところから続けてください。'), false)
  assert.equal(isPersonsPrompt('Oyakata のセッションホストを再起動したため、作業が途中で止まりました。止まったところから続けてください。'), false)
  assert.equal(isPersonsPrompt('親方が再起動したため、作業が途中で止まりました。止まったところから続けてください。'), false)
  assert.equal(isPersonsPrompt('Oyakata restarted while I was typing. Why?'), true)
  // Sent from a shell session: a person typed it there.
  assert.equal(isPersonsPrompt(sessionMailText({ title: 'Terminal', vendor: 'shell' }, 'Please rebase.')), true)
  assert.equal(isPersonsPrompt('  '), false)
  // A long paste, as Claude Code hands it to a hook: by what is inside.
  const pasted = (text: string) => `\n\n<pasted_content id="1a2b">\n${text}\n</pasted_content id="1a2b">`
  assert.equal(isPersonsPrompt(pasted(sessionMailText({ title: 'Lead', vendor: 'claude' }, 'a\nb\nc'))), false)
  assert.equal(isPersonsPrompt(pasted('Why does this fail?\n<div>')), true)
  assert.equal(isPersonsPrompt(`Look at this${pasted('[Oyakata: …]')}`), true)
  assert.equal(isPersonsPrompt('<div> does not render'), true)
  // A hook says whose the prompt is, and nothing of what it says.
  assert.deepEqual(parseClaudeHookPayload(null, { hook_event_name: 'UserPromptSubmit', prompt: 'Fix it' }), { name: 'UserPromptSubmit', byPerson: true })
  assert.deepEqual(parseClaudeHookPayload(null, { hook_event_name: 'UserPromptSubmit', prompt: '[Oyakata: …]' }), { name: 'UserPromptSubmit' })
  assert.deepEqual(parseClaudeHookPayload(null, { hook_event_name: 'Stop', prompt: 'Fix it' }), { name: 'Stop' })
})

test('only a session whose prompts can be told apart has turns taken as another agent’s', () => {
  assert.equal(promptsAreTold({ vendor: 'claude' }), true)
  assert.equal(promptsAreTold({ vendor: 'codex' }), true)
  assert.equal(promptsAreTold({ vendor: 'grok' }), false)
  assert.equal(promptsAreTold({ vendor: 'antigravity' }), false)
  // A chat with no terminal: what is sent to it says whose it is.
  assert.equal(promptsAreTold({ vendor: 'codex', chatOnly: true }), true)
  assert.equal(promptsAreTold({ vendor: 'grok', chatOnly: true }), true)
})

test('a session asked by another agent is at work for it until a person’s prompt', () => {
  const turns = new DelegatedTurns()
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), false)
  turns.asked('a')
  // At work, asking the person, working on in the background: still the same asking.
  for (const [before, after] of [['waiting', 'working'], ['working', 'needs-approval'], ['needs-approval', 'working'], ['working', 'background'], ['background', 'working']] as const) {
    assert.equal(turns.statusChanged('a', before, after, true), true, `${before} → ${after}`)
  }
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), true)
  // A turn no one's words started (a command left running has ended): for the same agent.
  assert.equal(turns.statusChanged('a', 'waiting', 'working', true), true)
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), true)
  assert.deepEqual(turns.kept(), ['a'])
  // A person's own prompt makes it theirs.
  turns.asked('a')
  turns.personPrompted('a')
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), false)
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), false)
  assert.deepEqual(turns.kept(), [])
  // A started session's first message reads as a person's, and is not; the next one is.
  turns.asked('b', 1)
  turns.personPrompted('b')
  assert.equal(turns.statusChanged('b', 'running', 'working', true), true)
  turns.personPrompted('b')
  assert.equal(turns.statusChanged('b', 'working', 'quiet', true), false)
  // A first message never told of takes no later prompt for its own.
  turns.asked('c', 1)
  assert.equal(turns.statusChanged('c', 'working', 'waiting', true), true)
  turns.personPrompted('c')
  assert.equal(turns.statusChanged('c', 'working', 'waiting', true), false)
  // Started again, it goes on with what it was asked; gone with the session.
  turns.asked('c')
  assert.equal(turns.statusChanged('c', 'working', 'exited', true), true)
  assert.equal(turns.statusChanged('c', 'working', 'waiting', true), true)
  turns.asked('d')
  turns.forget('d')
  assert.equal(turns.statusChanged('d', 'working', 'waiting', true), false)
})

test('work a person’s turn left in the background is theirs, whoever speaks meanwhile', () => {
  const turns = new DelegatedTurns()
  turns.personPrompted('a')
  turns.statusChanged('a', 'working', 'background', true)
  turns.asked('a')
  assert.deepEqual(turns.kept(), [], 'a restart meanwhile leaves it the person’s')
  turns.statusChanged('a', 'background', 'working', true)
  // The other agent's turn ends with the person's work still going, then that work ends.
  assert.equal(turns.statusChanged('a', 'working', 'background', true), false)
  turns.statusChanged('a', 'background', 'working', true)
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), false)
  // All done: what comes next is for the agent that spoke last.
  turns.statusChanged('a', 'waiting', 'working', true)
  assert.equal(turns.statusChanged('a', 'working', 'waiting', true), true)
  // Work another agent's turn left is its own, until the person speaks.
  turns.asked('b')
  turns.statusChanged('b', 'working', 'background', true)
  turns.statusChanged('b', 'background', 'working', true)
  assert.equal(turns.statusChanged('b', 'working', 'waiting', true), true)
})

test('where a person’s prompts are not told, a session is another agent’s only until that turn ends', () => {
  const turns = new DelegatedTurns()
  turns.asked('a')
  assert.equal(turns.statusChanged('a', 'waiting', 'working', false), true)
  assert.equal(turns.statusChanged('a', 'working', 'quiet', false), true)
  // The next turn may be the person's own, which nothing says.
  assert.equal(turns.statusChanged('a', 'quiet', 'working', false), false)
  assert.equal(turns.statusChanged('a', 'working', 'quiet', false), false)
  // Kept while prompts were told, and started again with the hooks turned off.
  turns.restored('b')
  assert.equal(turns.statusChanged('b', 'running', 'working', false), false)
  turns.restored('c')
  assert.equal(turns.statusChanged('c', 'running', 'working', true), true)
})
