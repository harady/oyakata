// Which end-to-end checks to run for what this branch changes: all of them take over an hour.
//
//   node apps/desktop/e2e/which-checks.mjs [base]     (base: origin/main)
//
// Prints their names on one line, as screen-checks.yml and `pnpm e2e` take them, and why each is
// there beside it (on stderr). They are:
//
// - the checks changed, and those that use a helper that was;
// - those that look for words, a class or a `data-` mark on a line the change removed or rewrote;
// - those that put their own value in place of one the browser gives (an element's `clientWidth`,
//   `document.hidden`), when a line the change added or took out reads it;
// - `mobile`, when the phone's page loads what changed: it loads much of the app's own page;
// - those most often changed together with the same files before, from the history of main. Over the
//   last 200 merges, the first eight held three of four checks that were changed with the code.
//
// It is a start, not a limit: what the change is about can need others. A change of order or of what
// the app does, with those words left as they were, names no check by them.

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const E2E = 'apps/desktop/e2e/'
const PHONE_PAGE = 'apps/desktop/src/renderer/src/mobile/main.tsx'
/** A merge of more files than this says little about which belong together. */
const MOST_FILES = 40
const MOST_FROM_HISTORY = 8
/** A helper more checks than this use (testData.mjs) is no reason to run those rather than others. */
const MOST_USERS = 12
/** Words that more checks than this look for are no reason to run those. */
const MOST_WITH_A_TEXT = 6

const checkOf = (file) => (file.startsWith(E2E) && file.endsWith('.e2e.mjs') ? file.slice(E2E.length, -'.e2e.mjs'.length) : null)
/** Code of the app: not its tests, nor its words, which change with everything. */
const isCode = (file) => /^(apps\/desktop\/src|packages\/core\/src)\/.*\.(tsx?|css|html)$/.test(file) && !/\.test\.ts$|\/ja\/|\/i18n/.test(file)
/** Where the words a check may look for are written. */
const hasTexts = (file) => /^(apps\/desktop\/src|packages\/core\/src)\/.*\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)

/**
 * The checks changed most with `files` before, the likeliest first.
 * @param {string[]} files
 * @param {string[][]} merges  the files of each merge
 * @returns {string[]}
 */
export function changedTogether(files, merges) {
  const ofCheck = new Map()
  const ofFile = new Map(files.filter(isCode).map((file) => [file, { times: 0, checks: new Map() }]))
  for (const merge of merges) {
    const checks = merge.map(checkOf).filter(Boolean)
    if (checks.length + merge.filter(isCode).length > MOST_FILES) continue
    for (const check of checks) ofCheck.set(check, (ofCheck.get(check) ?? 0) + 1)
    for (const file of merge) {
      const seen = ofFile.get(file)
      if (!seen) continue
      seen.times++
      for (const check of checks) seen.checks.set(check, (seen.checks.get(check) ?? 0) + 1)
    }
  }
  const score = new Map()
  for (const { times, checks } of ofFile.values()) {
    // Seldom changed and nearly always together counts for more than often changed, as everything is.
    for (const [check, together] of checks) score.set(check, (score.get(check) ?? 0) + together / Math.sqrt((times + 2) * (ofCheck.get(check) + 2)))
  }
  return [...score.keys()].sort((a, b) => score.get(b) - score.get(a) || (a < b ? -1 : 1))
}

/**
 * What a check may look for in these lines of the app: words of the screen, classes and `data-` marks.
 * @param {string[]} lines
 * @returns {Map<string, RegExp>}  by what to call it
 */
export function textsIn(lines) {
  const found = new Map()
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const mark = (name) => found.set(name, new RegExp(`${literal(name)}(?![\\w-])`))
  for (const line of lines) {
    const code = line.trim()
    if (/^(\/\/|\/\*|\*|import )/.test(code)) continue
    // Only classes of two words and more: `on` and `primary` are everywhere.
    for (const [, plain, braced] of code.matchAll(/\bclassName=(?:"([^"]*)"|\{(.*?)\})/g))
      for (const [name] of (plain ?? braced).matchAll(/(?<![\w.-])[a-z][a-z0-9]*(?:-[a-z0-9]+)+(?![\w.-])/g)) mark(`.${name}`)
    for (const [name] of code.matchAll(/\bdata-[a-z]+(?:-[a-z]+)*/g)) mark(name)
    for (const [, single, double, template, between] of code.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`|>([^<>{}()=;'"`]+)</g)) {
      // The words around what is filled in, each by itself.
      for (const part of (single ?? double ?? template ?? between).split(/\$\{[^}]*\}|\{\w+\}|\\n/)) {
        const text = part.trim()
        // One short word of English is too common to tell anything.
        if (/[^\x00-\x7f]/.test(text) ? text.length >= 4 : text.length >= 8 && text.includes(' ')) found.set(text, new RegExp(literal(text)))
      }
    }
  }
  return found
}

/**
 * The values a check puts its own in place of, as the app's code reads them: `.clientWidth` of any
 * element, `document.hidden` of that one.
 * @param {string} text
 * @returns {Set<string>}
 */
export function replacedIn(text) {
  const found = new Set()
  for (const [, on, name] of text.matchAll(/\bdefineProperty\(\s*([\w.]+)\s*,\s*'(\w+)'/g)) found.add(/^(document|window|navigator|[A-Z]\w*)$/.test(on) ? `${on}.${name}` : `.${name}`)
  return found
}

/** The files of the repository at `root` that `start` loads, itself among them. */
export function loadedBy(root, start) {
  const found = new Set()
  const left = [start]
  for (let file = left.pop(); file; file = left.pop()) {
    if (found.has(file)) continue
    found.add(file)
    const text = readFileSync(join(root, file), 'utf8')
    // From the start of a line, so not in a comment; `import type` loads nothing.
    for (const [, from] of text.matchAll(/^\s*(?:import|export|\}|@import)(?! type\b)[^'"\n]*['"]([^'"\n]+)['"]/gm)) add(from)
    for (const [, from] of text.matchAll(/\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g)) add(from)
    function add(from) {
      const at = from === '@oyakata/core' ? 'packages/core/src/index' : from.startsWith('.') ? normalize(join(dirname(file), from)).replaceAll('\\', '/') : null
      const is = at && [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find((path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile())
      if (is && /\.(tsx?|css|mjs)$/.test(is)) left.push(is)
    }
  }
  return found
}

/**
 * The checks to run for `files`, each with why. `removed` holds the lines of the app the change took
 * out, `added` those it put in.
 * @returns {Map<string, string>}
 */
export function checksFor(root, files, merges, removed = [], added = []) {
  const all = readdirSync(join(root, E2E)).filter((name) => name.endsWith('.e2e.mjs')).map((name) => checkOf(E2E + name))
  const why = new Map()
  const say = (check, reason) => { if (all.includes(check) && !why.has(check)) why.set(check, reason) }
  for (const file of files) if (checkOf(file)) say(checkOf(file), 'changed')
  const helpers = files.filter((file) => file.startsWith(E2E) && file.endsWith('.mjs') && !checkOf(file))
  const texts = textsIn(removed)
  const read = new Map()
  const textOf = (file) => read.get(file) ?? read.set(file, readFileSync(join(root, file), 'utf8')).get(file)
  const changed = [...removed, ...added].map((line) => line.trim()).filter((code) => code && !/^(\/\/|\/\*|\*|import )/.test(code))
  const loads = helpers.length || texts.size || changed.length ? all.map((check) => [check, loadedBy(root, `${E2E}${check}.e2e.mjs`)]) : []
  if (helpers.length) {
    for (const helper of helpers) {
      const users = loads.filter(([, loaded]) => loaded.has(helper)).map(([check]) => check)
      if (users.length <= MOST_USERS) for (const check of users) say(check, `uses ${relative(E2E, helper)}`)
    }
  }
  if (texts.size) {
    // What a check and the helpers it loads say.
    const says = loads.map(([check, loaded]) => [check, [...loaded].filter((file) => file.startsWith(E2E)).map(textOf).join('\n')])
    for (const [name, pattern] of texts) {
      const users = says.filter(([, text]) => pattern.test(text))
      if (users.length <= MOST_WITH_A_TEXT) for (const [check] of users) say(check, `looks for ${name}`)
    }
  }
  if (changed.length) {
    const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const [check] of loads) {
      for (const name of replacedIn(textOf(`${E2E}${check}.e2e.mjs`))) {
        const reads = new RegExp(`${literal(name)}(?![\\w$])`)
        if (changed.some((code) => reads.test(code))) say(check, `puts its own ${name.replace(/^\./, '')} in place`)
      }
    }
  }
  const page = loadedBy(root, PHONE_PAGE)
  const onPhone = files.find((file) => page.has(file))
  if (onPhone) say('mobile', `the phone's page loads ${onPhone}`)
  for (const check of changedTogether(files, merges).filter((c) => all.includes(c)).slice(0, MOST_FROM_HISTORY)) say(check, 'changed with these files before')
  return why
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(import.meta.dirname, '..', '..', '..')
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1024 ** 3, windowsHide: true })
  const lines = (text) => text.split('\n').filter(Boolean)
  const base = git('merge-base', '--end-of-options', process.argv[2] ?? 'origin/main', 'HEAD').trim()
  // What is not committed yet too.
  const files = [...lines(git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', base)), ...lines(git('ls-files', '--others', '--exclude-standard'))]
  const merges = git('log', '--first-parent', '-m', '--name-only', '--no-renames', '--format=%x00', base).split('\0').map(lines)
  const inApp = files.filter(hasTexts)
  const diff = inApp.length ? lines(git('diff', '--unified=0', '--no-renames', base, '--', ...inApp)) : []
  const removed = diff.filter((line) => /^-(?!-- )/.test(line)).map((line) => line.slice(1))
  const added = diff.filter((line) => /^\+(?!\+\+ )/.test(line)).map((line) => line.slice(1))
  const why = checksFor(root, files, merges, removed, added)
  for (const [check, reason] of why) console.error(`${check}: ${reason}`)
  if (!why.size) console.error('None: nothing the checks look at changed, or nothing like it did before.')
  console.log([...why.keys()].join(' '))
}
