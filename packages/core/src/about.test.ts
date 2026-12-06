import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aboutLines, PROBLEM_REPORTS_URL, problemReportDraft, problemReportUrl } from './index.ts'

test('a problem report opens with the facts of the build filled in, once reports are taken', () => {
  const facts = { version: '0.1.0', commit: '', built: '', electron: '45.2.3', chromium: '', node: '', v8: '', os: 'Windows_NT x64 10.0.26200' }
  // Not while the repository is not open to everyone.
  assert.equal(PROBLEM_REPORTS_URL, null)
  assert.equal(problemReportUrl(facts), null)
  const url = new URL(problemReportUrl(facts, 'https://example.com/issues/new', ['Claude Code: 2.1.0'])!)
  assert.equal(url.origin + url.pathname, 'https://example.com/issues/new')
  const body = url.searchParams.get('body')!
  assert.match(body, /\*\*What happened\*\*/)
  assert.match(body, /Version: 0\.1\.0\nElectron: 45\.2\.3\nOS: Windows_NT x64 10\.0\.26200/)
  // The agents in use, and how to attach the diagnostic bundle (by the person, not sent).
  assert.match(body, /Agents:\nClaude Code: 2\.1\.0\n```/)
  assert.match(body, /Save diagnostic bundle…/)
  assert.doesNotMatch(problemReportDraft(facts), /Agents:/)
})

test('the About box lists the facts, one a line, and leaves out what is not known', () => {
  const facts = { version: '0.1.0', commit: 'abc1234', built: '2026-01-02T03:04:05.000Z', electron: '45.2.3', chromium: '140.0.1', node: '22.1.0', v8: '14.0', os: 'Windows_NT x64 10.0.26200' }
  assert.deepEqual(aboutLines(facts), [
    'Version: 0.1.0',
    'Commit: abc1234',
    'Date: 2026-01-02T03:04:05.000Z',
    'Electron: 45.2.3',
    'Chromium: 140.0.1',
    'Node.js: 22.1.0',
    'V8: 14.0',
    'OS: Windows_NT x64 10.0.26200',
    'License: MIT',
  ])
  assert.deepEqual(aboutLines({ ...facts, commit: '', built: '' }).slice(0, 2), ['Version: 0.1.0', 'Electron: 45.2.3'])
})
