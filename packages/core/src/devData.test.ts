import { test } from 'node:test'
import assert from 'node:assert/strict'
import { devDataFolderName } from './devData.ts'

test('each checkout gets its own data folder', () => {
  assert.equal(devDataFolderName('C:\\work\\frontend\\oyakata\\apps\\desktop'), 'Oyakata Dev (frontend-oyakata)')
  assert.equal(devDataFolderName('C:\\work\\frontend-2\\oyakata\\apps\\desktop'), 'Oyakata Dev (frontend-2-oyakata)')
  assert.equal(devDataFolderName('/home/dev/src/oyakata/apps/desktop'), 'Oyakata Dev (src-oyakata)')
})

test('characters a folder name cannot hold are replaced', () => {
  assert.equal(devDataFolderName('/home/dev/my work/oyakata/apps/desktop'), 'Oyakata Dev (my_work-oyakata)')
})

test('a checkout at the top of a drive still gets a name', () => {
  assert.equal(devDataFolderName('D:\\oyakata\\apps\\desktop'), 'Oyakata Dev (oyakata)')
  assert.equal(devDataFolderName(''), 'Oyakata Dev')
})
