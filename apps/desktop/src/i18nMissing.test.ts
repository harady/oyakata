import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FOLDER_NOT_TRUSTED, FOLLOW_UP_CHOICES, GOAL_NOTICES, GOAL_STATUS_LABEL, builtInCommands, permissionChoices, STATUS_LABEL, STATUS_SHORT_LABEL, VENDORS, windowLabel } from '@oyakata/core'
import { ja } from './renderer/src/i18n.ja.ts'
import { HISTORY_TEXTS, STAND_INS } from './renderer/src/ownWords.ts'

// Every text the screens pass to t('…') needs a Japanese translation: a text with none shows in
// English in the middle of a Japanese screen, and nothing else notices.
//
// Only a plain string written inside the call is checked (t('…'), t("…") or a template with no
// ${…}). A text put together in code, or chosen by a condition, is not seen here, so the words
// that reach a screen from outside it are listed by the second test.

const SOURCE = fileURLToPath(new URL('./renderer/src', import.meta.url))

/** Texts that are left in English on purpose, each with the reason. */
const LEFT_IN_ENGLISH: Record<string, string> = {
  'CPU': 'The same in Japanese.',
  'PID': 'The name of the number as the operating system shows it, the same in every language.',
  'GitHub Releases': 'The name of a service.',
  '{width} px': 'A number and a unit that read the same in every language.',
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'assets' || entry.name === 'ja' ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.startsWith('i18n') ? [path] : []
  })
}

/** The first argument of each `t(` call, when it is a plain string; the text as the code holds it. */
function textsPassedToT(code: string): string[] {
  const found: string[] = []
  for (const call of code.matchAll(/(?<![\w$.])t\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
    const quote = call[1]
    const body = call[2] ?? ''
    if (quote === '`' && body.includes('${')) continue
    found.push(body.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)))
  }
  return found
}

test('every text a screen passes to t() has a Japanese translation', () => {
  const missing = new Set<string>()
  for (const file of sourceFiles(SOURCE)) {
    for (const text of textsPassedToT(readFileSync(file, 'utf8'))) {
      if (!(text in ja) && !(text in LEFT_IN_ENGLISH)) missing.add(text)
    }
  }
  assert.deepEqual([...missing].sort(), [])
})

test('the words core and the main process hand to a screen have a Japanese translation', () => {
  // What the main process says when a reading or a check fails.
  const said = (file: string, pattern: RegExp): string[] => {
    const found = [...readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8').matchAll(pattern)].map((m) => m[1]!)
    assert.ok(found.length > 0, `nothing found in ${file}: update the pattern`)
    return found
  }
  const texts = [
    ...Object.values(STATUS_LABEL),
    ...Object.values(STATUS_SHORT_LABEL),
    ...VENDORS.flatMap((v) => permissionChoices(v.id).flatMap((p) => [p.label, p.detail])),
    ...[null, 1440, 10080].map(windowLabel),
    FOLDER_NOT_TRUSTED,
    ...said('./main/projectPreviews.ts', /new NotUsable\('([^']+)'/g),
    ...FOLLOW_UP_CHOICES.map((choice) => choice.label),
    ...Object.values(GOAL_NOTICES),
    ...Object.values(GOAL_STATUS_LABEL),
    ...['claude', 'codex'].flatMap((vendor) => builtInCommands(vendor).flatMap((c) => (c.name === 'goal' && c.description ? [c.description] : []))),
    ...STAND_INS,
    ...HISTORY_TEXTS,
    ...said('./main/usage.ts', /(?:stale\('\w+', |unavailable\()'([^'\n]+)'/g),
    ...said('./main/agentCheck.ts', /detail: '([^'\n]+)'/g),
    ...said('./main/mobile.ts', /error: (?:r\.err\.trim\(\) \|\| )?'((?:The phone page|Tailscale|tailscale) [^'\n]+)'/g),
    ...said('./main/lookAround.ts', /error: (?:tooLong \? )?'([^'\n]+)'/g),
    ...said('./main/hostRestart.ts', /error: '([^'\n]+)'/g),
    ...said('./main/acpSessions.ts', /onFailed\('([^'\n]+)'\)/g),
    ...said('./main/codexAppServerSessions.ts', /onFailed\(error \?\? '([^'\n]+)'\)/g),
    ...said('./main/sessionRuntime.ts', /codexReady\?\.\(error \?\? '([^'\n]+)'\)/g),
    ...said('./main/ipc/sessionStartIpc.ts', /error: '([^'\n]+)'/g),
    ...said('./main/workLocation.ts', /(?:error: |finish\()'([^'\n]+)'/g),
    ...said('./main/changePublish.ts', /failed\('([^'\n]+)'\)/g),
  ]
  assert.deepEqual([...new Set(texts.filter((text) => !(text in ja)))].sort(), [])
})

test('a text left in English on purpose is still used and still has no translation', () => {
  for (const text of Object.keys(LEFT_IN_ENGLISH)) assert.ok(!(text in ja), `${text} is translated now: remove it from the list`)
})

test('dates and times are written in the language of the app, not of the computer', () => {
  const left = sourceFiles(SOURCE).flatMap((path) =>
    readFileSync(path, 'utf8').split(/\r?\n/).flatMap((line, i) => (/\.toLocale(?:Date|Time)?String\((?:\)|\[\]|undefined)/.test(line) ? [`${path}:${i + 1}`] : [])))
  assert.deepEqual(left, [], 'Give dateLocale() (see i18n.ts) as the locale.')
})
