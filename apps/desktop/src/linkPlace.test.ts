import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkPlace } from './renderer/src/mobile/linkPlace.ts'

test('a link says where it leads, unless its words are that address', () => {
  assert.deepEqual(linkPlace('the notes', 'https://example.com/a?b=1#c'), { href: 'https://example.com/a?b=1#c', place: 'example.com/a?b=1#c' })
  assert.equal(linkPlace('https://example.com/a/', 'https://example.com/a/')?.place, undefined)
  assert.equal(linkPlace('www.example.com', 'http://www.example.com')?.place, undefined)
  assert.equal(linkPlace('here', 'http://example.com/')?.place, 'http://example.com')
})

test('words that name another place than the link do not pass for it', () => {
  assert.equal(linkPlace('https://github.com', 'https://example.com')?.place, 'example.com')
  assert.equal(linkPlace('github.com', 'https://github.com@example.com/x')?.place, 'example.com/x')
  const long = linkPlace('x', `https://example.com/${'a'.repeat(500)}`)?.place ?? ''
  assert.ok(long.startsWith('example.com/a') && long.length < 100)
  const host = `github.com.${'a.'.repeat(60)}example.com`
  assert.ok(linkPlace('x', `https://${host}/${'b'.repeat(200)}`)?.place?.startsWith(`${host}/b`), 'the host is never cut')
})

test('what is no address on the web is no link', () => {
  for (const href of [undefined, '', '#top', 'docs/a.md', '/api/changes', '//example.com', 'mailto:a@example.com', 'javascript:alert(1)', 'https://']) assert.equal(linkPlace('x', href), null)
})
