import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commandKey, isTerminalShiftEnter, isTerminalYenKey, keysForPlatform, pressedKeys, pressesShortcut } from './keyboardShortcuts.ts'
import { closeOtherTabs, closeTabsBeside, findPane, matchShortcut, matchShortcutWith, normalizeKeyCombo, parseSettings, shortcutKeysTakenBy, updateSettings, validShortcutKeyChoices, pane, repeatsWhileHeld, SHORTCUTS, setPaneSession, tabsOf, type KeyPress, type LayoutNode } from './index.ts'

// The checks that name no platform are of Ctrl keyboards. Node gives a navigator too, which on a Mac
// says so (isMac), so they would read Cmd for Ctrl there: this one says it is not a Mac.
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32' }, configurable: true })

const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress => ({ key, code, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...mods })

test('the terminal remaps only the physical Yen key when it types an unmodified Yen sign', () => {
  const yen = press('¥', 'IntlYen', { ctrlKey: false })
  assert.equal(isTerminalYenKey(yen), true)
  for (const change of [{ code: 'KeyY' }, { key: '|' }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(isTerminalYenKey({ ...yen, ...change }), false)
  }
})

test('the terminal takes Shift+Enter alone as a new line, and leaves an input method its Enter', () => {
  const shiftEnter = press('Enter', 'Enter', { ctrlKey: false, shiftKey: true })
  assert.equal(isTerminalShiftEnter(shiftEnter), true)
  for (const change of [{ shiftKey: false }, { key: 'a' }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(isTerminalShiftEnter({ ...shiftEnter, ...change }), false)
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
  assert.equal(matchShortcut(press('F6', 'F6', { ctrlKey: false })), 'nextArea')
  assert.equal(matchShortcut(press('F6', 'F6', { ctrlKey: false, shiftKey: true })), 'previousArea')
  assert.equal(matchShortcut(press('F6', 'F6', { ctrlKey: true })), null)
  assert.equal(matchShortcut(press('F6', 'F6', { ctrlKey: false, altKey: true })), null)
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

test('keys a person chose take the place of the first ones', () => {
  const choices = { closeTab: 'Ctrl+Shift+K' } as const
  assert.equal(matchShortcutWith(press('K', 'KeyK', { shiftKey: true }), choices), 'closeTab')
  // The first keys no longer close the tab, and the other shortcuts are unchanged.
  assert.equal(matchShortcutWith(press('w', 'KeyW'), choices), null)
  assert.equal(matchShortcutWith(press('n', 'KeyN'), choices), 'newSession')
  assert.equal(matchShortcutWith(press('w', 'KeyW')), 'closeTab')
  // A letter on another layout is still found by the key's place when it types no letter.
  assert.equal(matchShortcutWith(press('к', 'KeyK', { shiftKey: true }), choices), 'closeTab')
  assert.equal(matchShortcutWith(press('K', 'KeyK', { shiftKey: true, isComposing: true }), choices), null)
})

test('chosen keys must hold Ctrl or Alt, and must be free', () => {
  assert.equal(normalizeKeyCombo('Shift+Ctrl+k'), 'Ctrl+Shift+K')
  assert.equal(normalizeKeyCombo('Ctrl+Shift+k'), 'Ctrl+Shift+K')
  assert.equal(normalizeKeyCombo('K'), null)
  assert.equal(normalizeKeyCombo('Shift+K'), null)
  assert.equal(normalizeKeyCombo('F5'), 'F5')
  assert.equal(normalizeKeyCombo('Ctrl++'), 'Ctrl++')
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+N'), 'New session')
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+W'), null)
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+Shift+K'), null)
  // Keys the app only lists count too, and so do the second keys of a row.
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+Enter') !== null, true)
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+Shift+I'), 'Choose the model')
  // A shortcut's own keys are free for it, and keys it gave up are free for another.
  assert.equal(shortcutKeysTakenBy('newSession', 'Ctrl+N'), null)
  for (const key of ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+A']) assert.equal(shortcutKeysTakenBy('closeTab', key), 'Copy, paste and other editing keys')
  assert.equal(shortcutKeysTakenBy('closeTab', 'Ctrl+Alt+C'), null)
  assert.equal(shortcutKeysTakenBy('jump', 'Ctrl+W', { closeTab: 'Ctrl+Shift+K' }), null)
  assert.equal(shortcutKeysTakenBy('jump', 'Ctrl+Shift+K', { closeTab: 'Ctrl+Shift+K' }), 'Close tab (the session keeps running)')
})

test('stored choices keep only what is valid; settings without them read as before', () => {
  assert.deepEqual(validShortcutKeyChoices({ closeTab: 'ctrl+shift+k', nope: 'Ctrl+K', jump: 'K', newSession: 5 }), { closeTab: 'Ctrl+Shift+K' })
  // Two shortcuts on the same keys: the first one stays.
  assert.deepEqual(validShortcutKeyChoices({ closeTab: 'Ctrl+Shift+K', jump: 'Ctrl+Shift+K' }), { closeTab: 'Ctrl+Shift+K' })
  assert.equal(validShortcutKeyChoices({}), undefined)
  assert.equal(parseSettings({}).shortcutKeys, undefined)
  assert.deepEqual(parseSettings({ shortcutKeys: { closeTab: 'Ctrl+Shift+K' } }).shortcutKeys, { closeTab: 'Ctrl+Shift+K' })
  const state = { settings: parseSettings({ shortcutKeys: { closeTab: 'Ctrl+Shift+K' } }) } as Parameters<typeof updateSettings>[0]
  assert.equal(updateSettings(state, { shortcutKeys: {} }).settings?.shortcutKeys, undefined)
})

test('on a Mac the Command key does what Ctrl does elsewhere, and Control itself is left alone', () => {
  const cmd = (key: string, code: string, mods: Partial<KeyPress> = {}) => press(key, code, { ctrlKey: false, metaKey: true, ...mods })
  const mac = (e: KeyPress) => matchShortcut(e, true)
  assert.equal(mac(cmd('n', 'KeyN')), 'newSession')
  assert.equal(mac(cmd('w', 'KeyW')), 'closeTab')
  assert.equal(mac(cmd('W', 'KeyW', { shiftKey: true })), 'closePane')
  assert.equal(mac(cmd('\\', 'Backslash')), 'splitRight')
  assert.equal(mac(cmd('}', 'BracketRight', { shiftKey: true })), 'nextTab')
  assert.equal(mac(cmd('/', 'Slash')), 'shortcuts')
  assert.equal(mac(cmd(',', 'Comma')), 'settings')
  assert.equal(mac(cmd('p', 'KeyP', { altKey: true })), 'pinChat')
  assert.equal(mac(cmd('S', 'KeyS', { shiftKey: true })), 'annotateBrowser')
  // Control keeps its job in the terminal and the text box.
  assert.equal(mac(press('n', 'KeyN')), null)
  assert.equal(mac(press('w', 'KeyW')), null)
  assert.equal(mac(cmd('n', 'KeyN', { ctrlKey: true })), null)
  assert.equal(mac(press('S', 'KeyS', { shiftKey: true })), 'annotateBrowser')
  assert.equal(mac(cmd('n', 'KeyN', { isComposing: true })), null)
  // Elsewhere the Windows or Super key is not Ctrl.
  assert.equal(matchShortcut(cmd('n', 'KeyN'), false), null)
  assert.equal(matchShortcut(press('n', 'KeyN'), false), 'newSession')
  // A chosen key follows the same rule.
  assert.equal(matchShortcutWith(cmd('K', 'KeyK', { shiftKey: true }), { closeTab: 'Ctrl+Shift+K' }, true), 'closeTab')
  assert.equal(matchShortcutWith(cmd('w', 'KeyW'), { closeTab: 'Ctrl+Shift+K' }, true), null)
  assert.equal(matchShortcutWith(press('K', 'KeyK', { shiftKey: true }), { closeTab: 'Ctrl+Shift+K' }, true), null)
})

test('on a Mac tabs still move with Control+Tab, as in Mac browsers, and Cmd+Tab is left to the system', () => {
  const tab = (mods: Partial<KeyPress>) => press('Tab', 'Tab', mods)
  assert.equal(matchShortcut(tab({}), true), 'recentTab')
  assert.equal(matchShortcut(tab({ shiftKey: true }), true), 'previousTab')
  assert.equal(matchShortcut(tab({ ctrlKey: false, metaKey: true }), true), null)
  assert.equal(matchShortcut(tab({}), false), 'recentTab')
})

test('on a Mac the terminal is switched to with Control+`, and Cmd+` is left to the system', () => {
  const tick = (mods: Partial<KeyPress>): KeyPress => press('`', 'Backquote', { ctrlKey: false, ...mods })
  assert.equal(matchShortcut(tick({ ctrlKey: true }), true), 'terminalPane')
  assert.equal(matchShortcut(tick({ ctrlKey: true, shiftKey: true }), true), 'terminalPane')
  assert.equal(matchShortcut(tick({ metaKey: true }), true), null)
  assert.equal(matchShortcut(tick({ ctrlKey: true }), false), 'terminalPane')
  // Pressed for another shortcut, it is kept as written and found again.
  assert.equal(pressedKeys(tick({ ctrlKey: true }), true), 'Ctrl+`')
  assert.equal(normalizeKeyCombo(pressedKeys(tick({ metaKey: true }), true)), null)
  assert.equal(matchShortcutWith(tick({ ctrlKey: true }), { jump: 'Ctrl+`' }, true), 'jump')
})

test('keys the box handles itself take Command on a Mac and Ctrl elsewhere', () => {
  const keys = (ctrlKey: boolean, metaKey: boolean) => ({ ctrlKey, metaKey })
  assert.equal(commandKey(keys(false, true), true), true)
  assert.equal(commandKey(keys(true, false), true), false)
  assert.equal(commandKey(keys(true, true), true), false)
  assert.equal(commandKey(keys(true, false), false), true)
  assert.equal(commandKey(keys(false, true), false), false)
})

test('keys are shown as the keyboard names them: on a Mac with its signs, Command for Ctrl but Control+Tab', () => {
  assert.equal(keysForPlatform('Ctrl+Shift+W', true), '⇧⌘W')
  assert.equal(keysForPlatform('Ctrl+Shift+W', false), 'Ctrl+Shift+W')
  assert.equal(keysForPlatform('Ctrl+Alt+1–9 / Ctrl+Alt+0', true), '⌥⌘1–9 / ⌥⌘0')
  assert.equal(keysForPlatform('Ctrl+Tab', true), '⌃Tab')
  assert.equal(keysForPlatform('Ctrl+Shift+Tab', true), '⌃⇧Tab')
  assert.equal(keysForPlatform('Ctrl+`', true), '⌃`')
  assert.equal(keysForPlatform('Alt+M / Ctrl+Shift+I', true), '⌥M / ⇧⌘I')
  assert.equal(keysForPlatform('Ctrl+-', true), '⌘-')
  assert.equal(keysForPlatform('Ctrl+↵', true), '⌘↵')
  assert.equal(keysForPlatform('Ctrl+Alt+ArrowLeft', false), 'Ctrl+Alt+←')
  assert.equal(keysForPlatform('Ctrl+Alt+ArrowDown', true), '⌥⌘↓')
  assert.equal(keysForPlatform('F11', true), 'F11')
  // The choices the list writes for both keyboards become one.
  assert.equal(keysForPlatform('Ctrl+L / Cmd+L', true), '⌘L')
  assert.equal(keysForPlatform('Ctrl+Shift+C / Shift+Cmd+C', true), '⇧⌘C')
  assert.equal(keysForPlatform('Ctrl+Shift+C / Shift+Cmd+C', false), 'Ctrl+Shift+C / Shift+Cmd+C')
  // Inside words, as the tooltips give them (and their translations).
  assert.equal(keysForPlatform('Ctrl+click to open', true), '⌘+click to open')
  assert.equal(keysForPlatform('Ctrl+クリックで開く', true), '⌘+クリックで開く')
  assert.equal(keysForPlatform('Send now (Ctrl+Shift+Enter)', true), 'Send now (⇧⌘Enter)')
  // Every row of the sheet reads once on a Mac.
  for (const s of SHORTCUTS) assert.doesNotMatch(keysForPlatform(s.keys, true), /Ctrl|Cmd|Alt|Shift/)
})

test('a press is written as the list writes keys, with Command as its Ctrl on a Mac', () => {
  const key = (k: string, mods: Partial<KeyPress> = {}) => ({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods })
  assert.equal(pressedKeys(key('k', { metaKey: true, shiftKey: true }), true), 'Ctrl+Shift+K')
  assert.equal(pressedKeys(key('k', { ctrlKey: true, shiftKey: true }), true), 'Shift+K')
  assert.equal(pressedKeys(key('Tab', { ctrlKey: true }), true), 'Ctrl+Tab')
  assert.equal(pressedKeys(key('Escape'), true), 'Esc')
  assert.equal(pressedKeys(key('k', { ctrlKey: true, shiftKey: true }), false), 'Ctrl+Shift+K')
  assert.equal(pressedKeys(key('k', { metaKey: true }), false), 'Cmd+K')
  // What it gives is what a choice is stored as.
  assert.equal(normalizeKeyCombo(pressedKeys(key('k', { metaKey: true, shiftKey: true }), true)), 'Ctrl+Shift+K')
  assert.equal(normalizeKeyCombo(pressedKeys(key('k', { ctrlKey: true, shiftKey: true }), true)), null)
})

test('shortcuts that the editor and the page handle where the key is pressed follow the keys chosen', () => {
  assert.equal(pressesShortcut(press('l', 'KeyL'), 'goToLine'), true)
  assert.equal(pressesShortcut(press('l', 'KeyL', { shiftKey: true }), 'goToLine'), false)
  assert.equal(pressesShortcut(press('k', 'KeyK', { ctrlKey: false, altKey: true }), 'referenceSelection'), true)
  // Moved: the new keys answer, the first ones no longer.
  const choices = { goToLine: 'Ctrl+Alt+G' }
  assert.equal(pressesShortcut(press('g', 'KeyG', { altKey: true }), 'goToLine', choices), true)
  assert.equal(pressesShortcut(press('l', 'KeyL'), 'goToLine', choices), false)
  // Cmd+L on a Mac.
  assert.equal(pressesShortcut(press('l', 'KeyL', { ctrlKey: false, metaKey: true }), 'goToLine', undefined, true), true)
  // The three can be chosen, and taken keys are refused.
  assert.equal(validShortcutKeyChoices({ copyPageUrl: 'Ctrl+Alt+U', referenceSelection: 'Ctrl+Alt+U' })?.referenceSelection, undefined)
})

test('the list names each key once, for this computer: none writes the Mac key beside the Ctrl one', () => {
  for (const shortcut of SHORTCUTS) {
    assert.ok(!/\bCmd\+/.test(shortcut.keys), `${shortcut.label}: ${shortcut.keys}`)
  }
  // Written once, it reads as this computer's keys: Command on a Mac, Ctrl elsewhere.
  for (const id of ['goToLine', 'copyPageUrl', 'annotateBrowser']) {
    const keys = SHORTCUTS.find((s) => s.id === id)!.keys
    assert.ok(!keys.includes(' / '), keys)
    assert.ok(keysForPlatform(keys, true).includes('⌘'))
    assert.equal(keysForPlatform(keys, false), keys)
  }
})
