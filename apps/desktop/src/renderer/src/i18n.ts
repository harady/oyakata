// The app's own words in the user's language (the Language setting, or the
// system's). English is the source: the English text is the key, so the code
// reads as the screen does, and a text with no translation shows in English.
// Agents, terminals and conversations are never translated.
//
// To translate: add the English text and its translation to the file of its area in ja/ (see i18n.ja.ts).
// Texts with parts that change use {name} placeholders, filled from `values`,
// so a translation can put them in its own order.

import type { Language } from '@oyakata/core'
import { ja } from './i18n.ja'
import { macWords } from '../../shared/macWords'

const DICTIONARIES: Record<Language, Readonly<Record<string, string>>> = { en: {}, ja }

let language: Language = 'en'

/** Sets the language the next render uses. Called by the app before it draws. */
export function setLanguage(next: Language): void {
  if (next === language) return
  language = next
  document.documentElement.lang = next
  // Not on the phone's page, which has no bridge to the app.
  window.oyakata?.setLanguage(next)
}

export function currentLanguage(): Language {
  return language
}

/**
 * The locale for dates and times: the system's own where it speaks the language shown (its order of day
 * and month, its clock), else that language, so a time does not read "Thu 2:16 AM" in Japanese words.
 */
export function dateLocale(): string | undefined {
  return new Intl.DateTimeFormat().resolvedOptions().locale.split('-')[0] === language ? undefined : language
}

/** The system's language: OYAKATA_LANGUAGE when set (tests run in English), else the system's. */
export function systemLanguage(): string {
  return window.oyakata?.languageOverride || navigator.language || 'en'
}

/** An English text in the current language. `{name}` placeholders are filled from `values`. */
export function t(text: string, values?: Record<string, string | number>): string {
  const said = DICTIONARIES[language][text] ?? text
  // The phone's page speaks of the computer it is paired with, whose system it does not know.
  const out = typeof window !== 'undefined' && window.oyakata?.platform === 'darwin' ? macWords(said) : said
  const filled = values ? out.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all)) : out
  if (language === 'en' && !quiet) note(text, filled, values)
  return filled
}

let quiet = false
const said = new Map<string, string>()
const missing = new Set<string>()
function note(text: string, filled: string, values?: Record<string, string | number>): void {
  const other = ja[text]
  if (other === undefined) { if (/[A-Za-z]{3}/.test(text)) missing.add(text); return }
  if (!filled || filled === other) return
  said.set(filled, values ? other.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? said.get(String(values[key])) ?? String(values[key]) : all)) : other)
  if (said.size > 20000) said.clear()
}
let undo: (() => void)[] = []
/** Trial only: the page's texts in Japanese for a picture, then as they were. */
function inJapanese(on: boolean): unknown {
  if (!on) { for (const back of undo) back(); undo = []; return }
  quiet = true
  const long = [...said].filter(([en]) => en.length >= 4).sort((a, b) => b[0].length - a[0].length)
  const left: string[] = []
  const change = (value: string): string => {
    const whole = said.get(value) ?? (said.has(value.trim()) ? value.replace(value.trim(), said.get(value.trim())!) : undefined)
    if (whole !== undefined) return whole
    let out = value
    for (const [en, other] of long) if (out.includes(en)) out = out.replace(new RegExp(`(?<![A-Za-z0-9])${en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'g'), () => other)
    return out
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walk.nextNode()) nodes.push(walk.currentNode as Text)
  for (const node of nodes) {
    const before = node.nodeValue ?? ''
    if (!/[A-Za-z]/.test(before) || node.parentElement?.closest('.xterm, .cm-editor, .monaco-editor, .diff-line, script, style')) continue
    const after = change(before)
    if (after !== before) { node.nodeValue = after; undo.push(() => { if (node.nodeValue === after) node.nodeValue = before }) }
    else if (/[A-Za-z]{3}/.test(before)) left.push((node.parentElement?.className || node.parentElement?.tagName || '') + ': ' + before.slice(0, 160))
  }
  for (const el of document.querySelectorAll('[placeholder],[title],[aria-label]')) for (const name of ['placeholder', 'title', 'aria-label']) {
    const before = el.getAttribute(name)
    if (!before) continue
    const after = change(before)
    if (after !== before) { el.setAttribute(name, after); undo.push(() => el.setAttribute(name, before)) }
    else if (/[A-Za-z]{3}/.test(before)) left.push('@' + name + ': ' + before.slice(0, 160))
  }
  quiet = false
  return { left: [...new Set(left)], missing: [...missing] }
}
if (typeof window !== 'undefined') (window as unknown as { inJapanese: unknown }).inJapanese = inJapanese
/** Several named in one line, with the comma of the language. */
export function inOneLine(parts: readonly string[]): string {
  if (language === 'en') said.set(parts.join(', '), parts.map((p) => said.get(p) ?? p).join('、'))
  return parts.join(language === 'ja' ? '、' : ', ')
}

/** Sentences one after another, without those that are empty: Japanese has no space between them. */
export function sentences(...parts: readonly (string | false | undefined)[]): string {
  if (language === 'en') { const all = parts.filter(Boolean) as string[]; if (all.length > 1) said.set(all.join(' '), all.map((p) => said.get(p) ?? p).join('')) }
  return parts.filter(Boolean).join(language === 'ja' ? '' : ' ')
}

/** As t(), for an English text that needs other words in one place: its translation is under 'place: text'. */
export function tAt(place: string, text: string): string {
  return DICTIONARIES[language][`${place}: ${text}`] ?? t(text)
}
