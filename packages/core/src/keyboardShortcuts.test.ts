import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTerminalYenKey } from './keyboardShortcuts.ts'
import { closeOtherTabs, closeTabsBeside, findPane, matchShortcut, pane, repeatsWhileHeld, SHORTCUTS, setPaneSession, tabsOf, type KeyPress, type LayoutNode } from './index.ts'

const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress => ({ key, code, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...mods })

test('the terminal remaps only the physical Yen key when it types an unmodified Yen sign', () => {
  const yen = press('¥', 'IntlYen', { ctrlKey: false })
  assert.equal(isTerminalYenKey(yen), true)
  for (const change of [{ code: 'KeyY' }, { key: '|' }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(isTerminalYenKey({ ...yen, ...change }), false)
  }
})

test('each shortcut is matched by its keys', () => {
  assert.equal(matchShortcut(press('n', 'KeyN')), 'newSession')
  assert.equal(matchShortcut(press('t', 'KeyT')), 'newTerminalTab')
  assert.equal(matchShortcut(press('T', 'KeyT', { shiftKey: true })), 'reopenClosedPage')
  assert.equal(matchShortcut(press('f', 'KeyF')), 'findInTerminal')
  assert.equal(matchShortcut(press('w', 'KeyW')), 'closeTab')
  assert.equal(matchShortcut(press('w', 'KeyW', { altKey: true })), 'closeEditorTabs')
  assert.equal(matchShortcut(press('w', 'KeyW', { altKey: true, getModifierState: (key) => key === 'AltGraph' })), null)
  assert.equal(matchShortcut(press('W', 'KeyW', { altKey: true, shiftKey: true })), null)
  assert.equal(matchShortcut(press('W', 'KeyW', { shiftKey: true })), 'closePane')
  assert.equal(matchShortcut(press('j', 'KeyJ')), 'jump')
  assert.equal(matchShortcut(press('J', 'KeyJ', { shiftKey: true })), 'jump')
  assert.equal(matchShortcut(press('a', 'KeyA', { altKey: true })), null)
  assert.equal(matchShortcut(press('d', 'KeyD', { altKey: true })), 'agentActivity')
  assert.equal(matchShortcut(press(';', 'Semicolon')), 'sideChat')
  assert.equal(matchShortcut(press(':', 'Semicolon', { shiftKey: true })), null)
  assert.equal(matchShortcut(press('`', 'Backquote')), 'terminalPane')
  assert.equal(matchShortcut(press('`', 'BracketLeft', { shiftKey: true })), 'terminalPane')
  assert.equal(matchShortcut(press('~', 'Backquote', { shiftKey: true })), null)
  assert.equal(matchShortcut(press('0', 'Digit0', { altKey: true })), 'workbenchSlot')
  assert.equal(matchShortcut(press('9', 'Digit9', { altKey: true })), 'workbenchSlot')
  assert.equal(matchShortcut(press('1', 'Digit1', { altKey: true, getModifierState: (key) => key === 'AltGraph' })), null)
  assert.equal(matchShortcut(press('I', 'KeyI', { shiftKey: true })), 'modelMenu')
  assert.equal(matchShortcut(press('E', 'KeyE', { shiftKey: true })), 'effortMenu')
  assert.equal(matchShortcut(press('M', 'KeyM', { shiftKey: true })), 'permissionMenu')
  assert.equal(matchShortcut(press('D', 'KeyD', { shiftKey: true })), 'changes')
  assert.equal(matchShortcut(press('S', 'KeyS', { shiftKey: true })), 'annotateBrowser')
  assert.equal(matchShortcut(press('S', 'KeyS', { ctrlKey: false, shiftKey: true, metaKey: true })), 'annotateBrowser')
  assert.equal(matchShortcut(press('S', 'KeyS', { shiftKey: true, altKey: true })), null)
  assert.equal(matchShortcut(press('Backspace', 'Backspace', { shiftKey: true })), 'removeHoveredWorkbench')
  assert.equal(matchShortcut(press('Backspace', 'Backspace')), null)
  assert.equal(matchShortcut(press('C', 'KeyC', { shiftKey: true })), 'copyChatWorkingDirectory')
  assert.equal(matchShortcut(press('C', 'KeyC', { shiftKey: true, altKey: true })), 'copyTreeRelativePath')
  assert.equal(matchShortcut(press('C', 'KeyC', { shiftKey: true, isComposing: true })), null)
  assert.equal(matchShortcut(press('L', 'KeyL', { shiftKey: true })), 'sideBar')
  assert.equal(matchShortcut(press('p', 'KeyP')), 'quickOpen')
  assert.equal(matchShortcut(press('P', 'KeyP', { shiftKey: true })), null)
  // Ctrl+L alone stays the terminal's (it clears the screen).
  assert.equal(matchShortcut(press('l', 'KeyL')), null)
  assert.equal(matchShortcut(press('F11', 'F11', { shiftKey: true })), 'toggleView')
  assert.equal(matchShortcut(press('Tab', 'Tab')), 'recentTab')
  assert.equal(matchShortcut(press('Tab', 'Tab', { shiftKey: true })), 'previousTab')
  assert.equal(matchShortcut(press('/', 'Slash')), 'shortcuts')
  assert.equal(matchShortcut(press('F12', 'F12', { ctrlKey: false })), 'devTools')
  assert.equal(matchShortcut(press('F11', 'F11', { ctrlKey: false })), 'fullScreen')
  // Plain typing and other modifiers are left alone.
  assert.equal(matchShortcut(press('n', 'KeyN', { ctrlKey: false })), null)
  assert.equal(matchShortcut(press('n', 'KeyN', { altKey: true })), null)
  assert.equal(matchShortcut(press('c', 'KeyC')), null)
})

test('keys typed into an input method are none of the app’s; the typed letter wins over the key’s place', () => {
  assert.equal(matchShortcut(press('n', 'KeyN', { isComposing: true })), null)
  assert.equal(matchShortcut(press('Process', 'KeyN', { keyCode: 229 })), null)
  // A layout that types w on the key a US keyboard types z on: the w counts, the place does not.
  assert.equal(matchShortcut(press('w', 'KeyZ')), 'closeTab')
  assert.equal(matchShortcut(press('z', 'KeyW')), null)
  // Another alphabet types no Latin letter, so the key's place says which it is.
  assert.equal(matchShortcut(press('ц', 'KeyW')), 'closeTab')
})

test('held keys repeat moving between tabs, never closing or splitting', () => {
  assert.equal(repeatsWhileHeld('nextTab'), true)
  for (const id of ['closeTab', 'closeEditorTabs', 'closePane', 'splitRight', 'splitDown', 'newSession', 'newTerminalTab'] as const) assert.equal(repeatsWhileHeld(id), false, id)
})

test('split and tab keys work on US and Japanese keyboards', () => {
  // US: \ and | on Backslash; ] and } on BracketRight.
  assert.equal(matchShortcut(press('\\', 'Backslash')), 'splitRight')
  assert.equal(matchShortcut(press('|', 'Backslash', { shiftKey: true })), 'splitDown')
  assert.equal(matchShortcut(press('}', 'BracketRight', { shiftKey: true })), 'nextTab')
  assert.equal(matchShortcut(press('{', 'BracketLeft', { shiftKey: true })), 'previousTab')
  // Japanese: \ on the ろ key (IntlRo) or the ¥ key (IntlYen); ] and } on the key US has \ on.
  assert.equal(matchShortcut(press('\\', 'IntlRo')), 'splitRight')
  assert.equal(matchShortcut(press('_', 'IntlRo', { shiftKey: true })), 'splitDown')
  assert.equal(matchShortcut(press('¥', 'IntlYen')), 'splitRight')
  assert.equal(matchShortcut(press('|', 'IntlYen', { shiftKey: true })), 'splitDown')
  assert.equal(matchShortcut(press('}', 'Backslash', { shiftKey: true })), 'nextTab')
  assert.equal(matchShortcut(press('{', 'BracketRight', { shiftKey: true })), 'previousTab')
  assert.equal(matchShortcut(press(']', 'BracketRight', { altKey: true })), 'nextSameKindTab')
  assert.equal(matchShortcut(press(']', 'Backslash', { altKey: true })), 'nextSameKindTab')
  assert.equal(matchShortcut(press('[', 'BracketLeft', { altKey: true })), 'previousSameKindTab')
  assert.equal(matchShortcut(press('[', 'BracketRight', { altKey: true })), 'previousSameKindTab')
  assert.equal(matchShortcut(press('[', 'BracketLeft', { altKey: true, getModifierState: (key) => key === 'AltGraph' })), null)
  // Ctrl+Shift+- on a US keyboard types _ too, and is not a split.
  assert.equal(matchShortcut(press('_', 'Minus', { shiftKey: true })), null)
})

test('the sheet lists every shortcut the app handles, each once', () => {
  const ids = SHORTCUTS.flatMap((s) => (s.id ? [s.id] : []))
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ['newSession', 'closeTab', 'splitRight', 'jump', 'devTools'] as const) assert.ok(ids.includes(id), id)
})

/** A pane with the tabs a, b and c, showing c. */
function threeTabs(): { layout: LayoutNode; id: string } {
  const p = pane('a')
  return { layout: setPaneSession(setPaneSession(p, p.id, 'b'), p.id, 'c'), id: p.id }
}

test('closing the other tabs keeps one and shows it', () => {
  const { layout, id } = threeTabs()
  const after = findPane(closeOtherTabs(layout, id, 'b'), id)!
  assert.deepEqual(tabsOf(after), ['b'])
  assert.equal(after.sessionId, 'b')
})

test('closing the tabs to one side keeps what is shown, or else the tab chosen', () => {
  const { layout, id } = threeTabs()
  const left = findPane(closeTabsBeside(layout, id, 'b', 'left'), id)!
  assert.deepEqual([tabsOf(left), left.sessionId], [['b', 'c'], 'c'])
  const right = findPane(closeTabsBeside(layout, id, 'b', 'right'), id)!
  assert.deepEqual([tabsOf(right), right.sessionId], [['a', 'b'], 'b'])
  // Nothing to that side: nothing changes.
  assert.equal(closeTabsBeside(layout, id, 'a', 'left'), layout)
})
