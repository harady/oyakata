import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DelegatedTurns, isPersonsPrompt, parseClaudeHookPayload, sessionMailText, sessionReportText, sessionWatchStoppedText } from './index.ts'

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
  assert.equal(isPersonsPrompt('Oyakata restarted, so the work you had left running in the background stopped, and will not report back.'), false)
  assert.equal(isPersonsPrompt("Oyakata's session host was restarted, so the work you had left running in the background stopped, and will not report back."), false)
  assert.equal(isPersonsPrompt('Oyakata が再起動したため、バックグラウンドで動いていた作業も止まりました。'), false)
  assert.equal(isPersonsPrompt('Oyakata のセッションホストを再起動したため、バックグラウンドで動いていた作業も止まりました。'), false)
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

test('a human request lasts through questions and background work and is consumed once', () => {
  const turns = new DelegatedTurns()
  assert.equal(turns.finished('a', 'working', 'waiting'), false)
  turns.submitted('a', 'composer')
  turns.asked('a')
  turns.finished('a', 'working', 'needs-approval')
  turns.finished('a', 'needs-approval', 'working')
  turns.finished('a', 'working', 'background')
  turns.finished('a', 'background', 'working')
  assert.equal(turns.finished('a', 'working', 'waiting'), true)
  assert.equal(turns.finished('a', 'working', 'waiting'), false)
  turns.submitted('a', 'terminal')
  turns.finished('a', 'working', 'exited')
  assert.equal(turns.finished('a', 'working', 'quiet'), false)
  turns.submitted('a', 'answer')
  turns.forget('a')
  assert.deepEqual(turns.pendingIds(), [])
  assert.deepEqual(turns.kept(), [])
})

test('a vendor echo or absent source cannot claim a turn', () => {
  const turns = new DelegatedTurns()
  for (const source of [undefined, null, true, 'UserPromptSubmit', 'other']) {
    assert.equal(turns.submitted('a', source), false)
  }
  assert.equal(turns.finished('a', 'working', 'waiting'), false)
})
