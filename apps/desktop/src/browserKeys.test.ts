import assert from 'node:assert/strict'
import test from 'node:test'
import { browserKeyFor, type BrowserInput } from './main/browserKeys.ts'

const press = (key: string, mods: Partial<BrowserInput> = {}): BrowserInput => ({
  type: 'keyDown', key, code: `Key${key.toUpperCase()}`, control: true, shift: false, alt: false, meta: false, ...mods,
})

test('a page of the browser answers to the usual keys when none are chosen', () => {
  assert.equal(browserKeyFor(press('f'), undefined, 'win32'), 'find')
  assert.equal(browserKeyFor(press('C', { shift: true }), undefined, 'win32'), 'copy-url')
  assert.equal(browserKeyFor(press('C', { shift: true }), { copyPageUrl: 'Ctrl+Alt+U' }, 'win32'), null)
  assert.equal(browserKeyFor(press('u', { alt: true }), { copyPageUrl: 'Ctrl+Alt+U' }, 'win32'), 'copy-url')
  assert.equal(browserKeyFor(press('l'), undefined, 'win32'), 'address')
  assert.equal(browserKeyFor(press('t'), undefined, 'win32'), 'new-tab')
  assert.equal(browserKeyFor(press('T', { shift: true }), undefined, 'win32'), 'reopen')
  assert.equal(browserKeyFor(press('S', { shift: true }), undefined, 'win32'), 'annotate')
  assert.equal(browserKeyFor(press('C', { shift: true }), undefined, 'win32'), 'copy-url')
  assert.equal(browserKeyFor(press('f', { control: false, meta: true }), undefined, 'darwin'), 'find')
  assert.equal(browserKeyFor(press('x'), undefined, 'win32'), null)
})

test('Ctrl+W in a page closes its tab, with the keys chosen for it when they were moved', () => {
  assert.equal(browserKeyFor(press('w'), undefined, 'win32'), 'close-tab')
  assert.equal(browserKeyFor(press('w', { control: false, meta: true }), undefined, 'darwin'), 'close-tab')
  assert.equal(browserKeyFor(press('w'), { closeTab: 'Ctrl+Alt+Q' }, 'win32'), null)
  assert.equal(browserKeyFor(press('q', { alt: true }), { closeTab: 'Ctrl+Alt+Q' }, 'win32'), 'close-tab')
  // Ctrl+Shift+W closes the pane in the window, not the tab.
  assert.notEqual(browserKeyFor(press('W', { shift: true }), undefined, 'win32'), 'close-tab')
})

test('a page of the browser answers to the chosen keys, and no longer to the first ones', () => {
  const choices = { findInTerminal: 'Ctrl+Alt+K', annotateBrowser: 'Ctrl+Shift+K' }
  assert.equal(browserKeyFor(press('k', { alt: true }), choices, 'win32'), 'find')
  assert.equal(browserKeyFor(press('f'), choices, 'win32'), null)
  assert.equal(browserKeyFor(press('K', { shift: true }), choices, 'win32'), 'annotate')
  assert.equal(browserKeyFor(press('S', { shift: true }), choices, 'win32'), null)
  assert.equal(browserKeyFor(press('l'), choices, 'win32'), 'address')
})

test('Ctrl+Alt with an arrow goes from a page to the pane beside, unless it was moved', () => {
  const arrow = (key: string, mods: Partial<BrowserInput> = {}) => ({ ...press(key, { alt: true, ...mods }), code: key })
  assert.equal(browserKeyFor(arrow('ArrowLeft'), undefined, 'win32'), 'paneLeft')
  assert.equal(browserKeyFor(arrow('ArrowDown', { control: false, meta: true }), undefined, 'darwin'), 'paneDown')
  assert.equal(browserKeyFor(arrow('ArrowLeft', { control: false }), undefined, 'win32'), null, 'the page goes back')
  assert.equal(browserKeyFor(arrow('ArrowLeft', { shift: true }), undefined, 'win32'), null)
  assert.equal(browserKeyFor(arrow('ArrowLeft'), { paneLeft: 'Ctrl+Alt+H' }, 'win32'), null)
  assert.equal(browserKeyFor(press('h', { alt: true }), { paneLeft: 'Ctrl+Alt+H' }, 'win32'), 'paneLeft')
})

test('F6 and Shift+F6 take the keyboard out of a page, unless they were moved', () => {
  const f6 = (mods: Partial<BrowserInput> = {}) => ({ ...press('F6', { control: false, ...mods }), code: 'F6' })
  assert.equal(browserKeyFor(f6(), undefined, 'win32'), 'area-next')
  assert.equal(browserKeyFor(f6({ shift: true }), undefined, 'win32'), 'area-previous')
  assert.equal(browserKeyFor(f6({ control: true }), undefined, 'win32'), null)
  assert.equal(browserKeyFor(f6(), { nextArea: 'Ctrl+Alt+J' }, 'win32'), null)
  assert.equal(browserKeyFor(f6({ shift: true }), { nextArea: 'Ctrl+Alt+J' }, 'win32'), 'area-previous')
})

test('a page keeps a key that is not a shortcut, a key release and a composing key', () => {
  const choices = { newTerminalTab: 'F5' }
  assert.equal(browserKeyFor({ ...press('F5', { control: false }), code: 'F5' }, choices, 'win32'), 'new-tab')
  assert.equal(browserKeyFor(press('t'), choices, 'win32'), null)
  assert.equal(browserKeyFor({ ...press('f'), type: 'keyUp' }, undefined, 'win32'), null)
  assert.equal(browserKeyFor({ ...press('f'), isComposing: true }, undefined, 'win32'), null)
})

test('a page of the browser has its own zoom keys', () => {
  assert.equal(browserKeyFor(press('='), undefined, 'win32'), 'zoom-in')
  assert.equal(browserKeyFor(press('+', { shift: true }), undefined, 'win32'), 'zoom-in')
  assert.equal(browserKeyFor(press('-'), undefined, 'win32'), 'zoom-out')
  assert.equal(browserKeyFor(press('0'), undefined, 'win32'), 'zoom-reset')
  assert.equal(browserKeyFor(press('=', { control: false, meta: true }), undefined, 'darwin'), 'zoom-in')
  assert.equal(browserKeyFor(press('0', { alt: true }), undefined, 'win32'), null)
  assert.equal(browserKeyFor(press('=', { control: false }), undefined, 'win32'), null)
})
