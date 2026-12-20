import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { MenuItemConstructorOptions } from 'electron'
import { macMenuBar } from './main/macMenuBar.ts'

/** Every item with its submenus' items, but the lines between them. */
function items(menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menu.flatMap((item) => (item.type === 'separator' ? [] : [item, ...(Array.isArray(item.submenu) ? items(item.submenu) : [])]))
}

test('the macOS menu bar is in the app’s language, with the same items in each', () => {
  const en = items(macMenuBar('en', 'Oyakata', () => {}))
  const ja = items(macMenuBar('ja', 'Oyakata', () => {}))
  assert.deepEqual(ja.map((i) => i.role), en.map((i) => i.role))
  // An item without a label would be named by Electron, in English.
  for (const item of en) assert.ok(item.label, `no label: ${item.role}`)
  for (const item of ja.slice(1)) assert.match(item.label ?? '', /[\u3040-\u30ff\u4e00-\u9fff]/)
})

test('the macOS menu bar neither reloads the page nor opens its developer tools', () => {
  const roles = items(macMenuBar('en', 'Oyakata', () => {})).map((i) => i.role)
  for (const role of ['reload', 'forceReload', 'toggleDevTools'] as const) assert.ok(!roles.includes(role))
  for (const role of ['copy', 'paste', 'quit', 'togglefullscreen'] as const) assert.ok(roles.includes(role))
})

test('the app’s menu opens the settings with the keys a Mac has for them', () => {
  let opened = 0
  const settings = items(macMenuBar('en', 'Oyakata', () => opened++)).find((i) => i.label === 'Settings…')
  assert.equal(settings?.accelerator, 'Command+,')
  ;(settings?.click as (() => void) | undefined)?.()
  assert.equal(opened, 1)
})

test('the settings give up their keys in the menu while others are chosen for them', () => {
  const settings = (choices?: Parameters<typeof macMenuBar>[3]) =>
    items(macMenuBar('en', 'Oyakata', () => {}, choices)).find((i) => i.label === 'Settings…')
  assert.equal(settings({ settings: 'Ctrl+Shift+Y', jump: 'Ctrl+,' })?.accelerator, undefined)
  assert.ok(settings({ settings: 'Ctrl+Shift+Y' })?.click)
  // Another shortcut's keys leave them, and a reset gives them back.
  assert.equal(settings({ jump: 'Ctrl+Shift+Y' })?.accelerator, 'Command+,')
  assert.equal(settings({})?.accelerator, 'Command+,')
})
