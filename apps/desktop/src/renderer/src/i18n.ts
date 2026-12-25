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
  return values ? out.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all)) : out
}

/** Several named in one line, with the comma of the language. */
export function inOneLine(said: readonly string[]): string {
  return said.join(language === 'ja' ? '、' : ', ')
}

/** Sentences one after another, without those that are empty: Japanese has no space between them. */
export function sentences(...said: readonly (string | false | undefined)[]): string {
  return said.filter(Boolean).join(language === 'ja' ? '' : ' ')
}

/** As t(), for an English text that needs other words in one place: its translation is under 'place: text'. */
export function tAt(place: string, text: string): string {
  return DICTIONARIES[language][`${place}: ${text}`] ?? t(text)
}
