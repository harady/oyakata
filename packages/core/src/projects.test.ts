import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupSessionsByProject, projectKey, type Session } from './index.ts'

function s(id: string, cwd: string, createdAt: number): Session {
  return { id, vendor: 'claude', cwd, title: id, createdAt }
}

test('sessions are grouped by folder, newest group and newest session first', () => {
  const groups = groupSessionsByProject(
    [s('a1', '/work/api', 1), s('b1', '/work/web', 2), s('a2', '/work/api/', 3)],
    'linux',
  )
  assert.deepEqual(
    groups.map((g) => [g.label, g.sessions.map((x) => x.id)]),
    [
      ['api', ['a2', 'a1']],
      ['web', ['b1']],
    ],
  )
})

test('Windows folders match regardless of case and separators', () => {
  assert.equal(projectKey('C:\\Work\\API\\', 'win32'), projectKey('c:/work/api', 'win32'))
  assert.notEqual(projectKey('/Work/API', 'linux'), projectKey('/work/api', 'linux'))
  const groups = groupSessionsByProject([s('a', 'C:\\Work\\Api', 1), s('b', 'c:\\work\\api', 2)], 'win32')
  assert.equal(groups.length, 1)
})

test('two folders with the same name are told apart by their parent', () => {
  const groups = groupSessionsByProject([s('a', '/one/app', 1), s('b', '/two/app', 2), s('c', '/x/docs', 3)], 'linux')
  assert.deepEqual(
    groups.map((g) => g.label),
    ['docs', 'two/app', 'one/app'],
  )
})
