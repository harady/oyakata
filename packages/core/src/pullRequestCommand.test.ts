import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePullRequestCommand } from './pullRequestCommand.ts'

test('pr watch reads the pull request, the span and the signals', () => {
  assert.deepEqual(parsePullRequestCommand('watch', ['123']), { kind: 'pr-watch', action: 'watch', number: 123 })
  assert.deepEqual(parsePullRequestCommand('watch', ['#7', '--for', '3h', '--on', 'checks,merged,checks']),
    { kind: 'pr-watch', action: 'watch', number: 7, forMs: 3 * 3_600_000, signals: ['checks', 'merged'] })
  assert.deepEqual(parsePullRequestCommand('watch', ['https://github.com/o/r/pull/9', '--for=1d']),
    { kind: 'pr-watch', action: 'watch', number: 9, repo: 'o/r', forMs: 86_400_000 })
  assert.deepEqual(parsePullRequestCommand('unwatch', ['9']), { kind: 'pr-watch', action: 'unwatch', number: 9 })
  assert.deepEqual(parsePullRequestCommand('watching', []), { kind: 'pr-watch', action: 'list' })
})

test('pr watch refuses what it cannot read', () => {
  const refused = (action: string, rest: string[]) => {
    const r = parsePullRequestCommand(action, rest)
    assert.ok('ok' in r && r.ok === false, `${action} ${rest.join(' ')}`)
  }
  refused('watch', [])
  refused('watch', ['1', '2'])
  refused('watch', ['soon'])
  refused('watch', ['1', '--for', '2 weeks'])
  refused('watch', ['1', '--for', '8d'])
  refused('watch', ['1', '--on', 'sometimes'])
  refused('watch', ['1', '--for', '1h', '--for', '2h'])
  refused('unwatch', ['1', '--for', '1h'])
  refused('watching', ['1'])
  refused('review', ['1'])
})
