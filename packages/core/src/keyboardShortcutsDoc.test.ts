// docs/keyboard-shortcuts.md is written by hand: it must name the keys of SHORTCUTS, no more and no
// fewer, and each key of a shortcut with an ID must be what the app answers to.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { matchShortcut, SHORTCUTS, type KeyPress } from './keyboardShortcuts.ts'

const MODIFIERS = ['Ctrl', 'Alt', 'Shift']

/** One combination written one way: modifiers in one order, and a Mac's Cmd as the Ctrl it stands for. */
function combo(text: string): string {
  const parts = text.trim().split('+')
  // The page writes the arrow keys by their names alone (Left).
  const key = parts.pop()!.replace(/^(?=(Left|Right|Up|Down)$)/, 'Arrow')
  const held = parts.map((p) => (p === 'Cmd' ? 'Ctrl' : p))
  return [...MODIFIERS.filter((m) => held.includes(m)), key].join('+')
}

/** The rows of the page's tables: the combinations of each, and what it says happens. */
function documented(): { keys: string[]; says: string }[] {
  const page = readFileSync(new URL('../../../docs/keyboard-shortcuts.md', import.meta.url), 'utf8')
  return page.split(/\r?\n/).flatMap((line) => {
    const row = /^\| (.+?) \| (.+?) \|$/.exec(line)
    if (!row || row[1] === 'Keys' || row[1] === '---') return []
    // Markdown's escapes (\\ and \`) are the characters themselves; "1 to 9" is the list's "1–9".
    const keys = row[1]!.replace(/\\(.)/g, '$1').replace(/ to /g, '–').split(' or ').map(combo)
    return [{ keys: [...new Set(keys)], says: row[2]! }]
  })
}

const listed = SHORTCUTS.flatMap((s) => s.keys.split(' / ').map((one) => ({ key: combo(one), label: s.label })))

test('the page of shortcuts names the keys of the list, no more and no fewer', () => {
  const rows = documented()
  assert.ok(rows.length > 40, `only ${rows.length} rows were read from the page`)
  const onPage = new Set(rows.flatMap((r) => r.keys))
  const inList = new Set(listed.map((l) => l.key))
  assert.deepEqual([...inList].filter((k) => !onPage.has(k)), [], 'keys of the list the page does not name')
  assert.deepEqual([...onPage].filter((k) => !inList.has(k)), [], 'keys the page names that the list does not have')
})

test('beside its keys the page says what the list says they do', () => {
  const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g)?.filter((w) => !['the', 'and', 'for'].includes(w)))
  const rows = documented()
  // A word in common is enough: the page says more than the sheet. It catches keys that changed places.
  const apart = listed.filter(({ key, label }) => !rows.some((r) => r.keys.includes(key) && [...words(label)].some((w) => words(r.says).has(w))))
  assert.deepEqual(apart, [])
})

/** The key presses a combination of the list is typed as. */
function presses(text: string): KeyPress[] {
  const parts = text.split('+')
  const name = parts.pop()!
  const mods = { ctrlKey: parts.includes('Ctrl'), altKey: parts.includes('Alt'), shiftKey: parts.includes('Shift'), metaKey: parts.includes('Cmd') }
  const range = /^(\d)–(\d)$/.exec(name)
  const names = range ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, i) => String(Number(range[1]) + i)) : [name]
  // What Shift makes of these on a US keyboard; without Shift (Ctrl+Alt+]) they stay.
  const shifted: Record<string, string> = { '[': '{', ']': '}', '\\': '|' }
  return names.map((n) => {
    const key = n === 'Esc' ? 'Escape' : n.length === 1 ? (mods.shiftKey ? (shifted[n] ?? n) : n.toLowerCase()) : n
    const code = /^[A-Z]$/.test(n) ? `Key${n}` : ''
    return { key, code, ...mods }
  })
}

test('each key of a shortcut with an ID is what the app answers to', () => {
  const wrong = SHORTCUTS.flatMap((s) =>
    s.id && !s.local ? s.keys.split(' / ').flatMap((one) => presses(one).filter((p) => matchShortcut(p, p.metaKey) !== s.id).map(() => `${s.id}: ${one}`)) : [],
  )
  assert.deepEqual(wrong, [])
})
