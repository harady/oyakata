import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileOnAnotherComputer, keptFromPages } from './main/otherComputerFiles.ts'

test('a file on another computer is told by its address, however it is written', () => {
  // `//host/…` in a page loaded from a file becomes this.
  assert.equal(fileOnAnotherComputer('file://host/share/a.png'), true)
  assert.equal(fileOnAnotherComputer('file://10.0.0.1/share/a.png'), true)
  assert.equal(fileOnAnotherComputer('FILE://host/share/a.png'), true)
  // The other computer's path written into the address.
  assert.equal(fileOnAnotherComputer('file:///%5C%5Chost%5Cshare%5Ca.png'), true)
  assert.equal(fileOnAnotherComputer('file:////host/share/a.png'), true)
  assert.equal(fileOnAnotherComputer('file:///%2F%2Fhost/share/a.png'), true)
  // One that cannot be read is not fetched either.
  assert.equal(fileOnAnotherComputer('file:///%E0%A4%A'), true)
})

test('the app’s own files and other addresses are not', () => {
  assert.equal(fileOnAnotherComputer('file:///C:/Program%20Files/Oyakata/resources/app.asar/out/renderer/index.html'), false)
  assert.equal(fileOnAnotherComputer('file:///C:/Users/a/AppData/Local/x.png'), false)
  assert.equal(fileOnAnotherComputer('file:///Applications/Oyakata.app/Contents/Resources/app.asar/out/renderer/index.html'), false)
  // "localhost" is this computer: the address leaves it out.
  assert.equal(fileOnAnotherComputer('file://localhost/C:/x.png'), false)
  assert.equal(fileOnAnotherComputer('http://localhost:5173/'), false)
  assert.equal(fileOnAnotherComputer('https://host/share/a.png'), false)
  assert.equal(fileOnAnotherComputer('data:image/png;base64,AAAA'), false)
  assert.equal(fileOnAnotherComputer('oyakata-image://chat/a.png'), false)
  assert.equal(fileOnAnotherComputer('devtools://devtools/bundled/index.html'), false)
})

test('the app run from another computer’s folder still loads its own files, and only those', { skip: process.platform !== 'win32' }, () => {
  const appFolder = '\\\\server\\apps\\Oyakata\\resources\\app.asar'
  assert.equal(keptFromPages('file://server/apps/Oyakata/resources/app.asar/out/renderer/index.html', appFolder), false)
  assert.equal(keptFromPages('file://SERVER/apps/oyakata/resources/app.asar/out/renderer/assets/a.png', appFolder), false)
  assert.equal(keptFromPages('file://server/apps/Oyakata/resources/app.asar.other/a.png', appFolder), true)
  assert.equal(keptFromPages('file://server/share/a.png', appFolder), true)
  assert.equal(keptFromPages('file://other/apps/Oyakata/resources/app.asar/a.png', appFolder), true)
  // Run from this computer, every other computer's file is kept away.
  const installed = 'C:\\Program Files\\Oyakata\\resources\\app.asar'
  assert.equal(keptFromPages('file://server/share/a.png', installed), true)
  assert.equal(keptFromPages('file:///C:/Program%20Files/Oyakata/resources/app.asar/out/renderer/index.html', installed), false)
})
