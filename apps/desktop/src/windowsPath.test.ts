import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withAddedFolders } from './main/windowsPath.ts'

test('folders installed since the start are added at the end, nothing removed', () => {
  const current = 'C:\\Windows;C:\\Tools\\'
  const kept = 'C:\\WINDOWS\r\nC:\\tools;C:\\New\\bin;\r\nC:\\New\\bin\\\r\n'
  assert.equal(withAddedFolders(current, kept), 'C:\\Windows;C:\\Tools\\;C:\\New\\bin')
})

test('with nothing new the PATH is left as it is', () => {
  assert.equal(withAddedFolders('C:\\a;C:\\b;', 'C:\\b\r\n\r\n'), 'C:\\a;C:\\b;')
  assert.equal(withAddedFolders('', 'C:\\a'), 'C:\\a')
})
