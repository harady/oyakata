// The licenses of the third-party code that ships in the app, collected when the app is built.
//
// Code from packages is bundled into the app's scripts, where their license files do not go, and
// the packages loaded at run time (the app's `dependencies`, and theirs) are copied in as they are.
// Their licenses ask that the notices ship with every copy, so the build writes them all into one
// file, put beside the app (THIRD-PARTY-NOTICES.txt, see electron-builder.yml), after the notes
// kept by hand in the repository's THIRD-PARTY-NOTICES.md: the agents' icons, code taken from
// other projects, and what is left out and why.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

/** The files a package keeps its license and notices in. */
const LICENSE_FILE = /^(licen[cs]e|copying|notice|third[-_ ]?party[-_ ]?notices)([.-]|$)/i

export interface PackageNotice {
  name: string
  version: string
  license: string
  /** Where the package comes from: its homepage or repository; empty when it names neither. */
  home: string
  /** The text of each of its license and notice files. */
  texts: string[]
  /** Who wrote it, for a package with no license file. */
  author: string
}

/** The folder of the package a bundled module comes from; null for the app's own code. */
export function packageDirOf(moduleId: string): string | null {
  const id = moduleId.replace(/\\/g, '/').replace(/[?#].*$/, '')
  if (id.startsWith('\0')) return null
  const at = id.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const [first = '', second] = id.slice(at + '/node_modules/'.length).split('/')
  const scoped = first.startsWith('@')
  if (!first || first.startsWith('.') || (scoped && !second)) return null
  const name = scoped ? `${first}/${second}` : first
  return `${id.slice(0, at)}/node_modules/${name}`
}

/** A package's name, version, license and the text of its license files. */
export function noticeOf(dir: string): PackageNotice {
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const files = readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && LICENSE_FILE.test(f.name)).map((f) => f.name).sort()
  const texts = files.map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim()).filter(Boolean)
  const license = typeof meta.license === 'string' ? meta.license : (meta.license?.type ?? '')
  const repository = typeof meta.repository === 'string' ? meta.repository : (meta.repository?.url ?? '')
  const author = typeof meta.author === 'string' ? meta.author : (meta.author?.name ?? '')
  return { name: meta.name, version: meta.version, license, home: String(meta.homepage || repository).replace(/^git\+/, ''), texts, author }
}

/** Where Node would find package `name` asked for from `from`; null when it is not installed. */
function findPackage(name: string, from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    if (dirname(dir) === dir) return null
  }
}

/** The packages the app loads at run time: its `dependencies` and theirs, found as Node finds them. */
export function runtimePackageDirs(appDir: string): string[] {
  const found = new Set<string>()
  const visit = (name: string, from: string, optional: boolean) => {
    const dir = findPackage(name, from)
    if (!dir) {
      if (optional) return
      throw new Error(`${name}, which ${from} depends on, is not installed`)
    }
    if (found.has(dir)) return
    found.add(dir)
    const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    for (const dep of Object.keys(meta.dependencies ?? {})) visit(dep, dir, false)
    for (const dep of Object.keys(meta.optionalDependencies ?? {})) visit(dep, dir, true)
  }
  const app = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'))
  for (const dep of Object.keys(app.dependencies ?? {})) visit(dep, appDir, false)
  return [...found]
}

/** The whole file: the notes kept by hand, then each package once, by name. */
export function noticesText(handWritten: string, notices: readonly PackageNotice[]): string {
  const byKey = new Map(notices.map((n) => [`${n.name}@${n.version}`, n]))
  const sorted = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'))
  const lines = [
    handWritten.replace(/\r\n/g, '\n').trim(),
    '',
    '## The packages in the app',
    '',
    'The app includes code from these packages, bundled into its scripts or loaded as they are. Each one is followed by its license and notices, as the package has them.',
  ]
  for (const n of sorted) {
    lines.push('', '-'.repeat(72), '', `${n.name} ${n.version}`)
    if (n.license) lines.push(`License: ${n.license}`)
    if (n.home) lines.push(n.home)
    lines.push('')
    if (n.texts.length) lines.push(n.texts.join('\n\n'))
    else lines.push(`The package has no license file.${n.license ? ` Its package.json names the ${n.license} license` : ''}${n.author ? `, by ${n.author}` : ''}.`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * The build step that writes the file. The same one goes into each of the app's builds (main,
 * preload, renderer), which run one after another: each adds the packages its code took in, and
 * the file is written again after each, so it is whole once the last is done.
 */
export function thirdPartyNotices(options: { appDir: string; handWritten: string; out: string }): () => Plugin {
  const dirs = new Set<string>()
  return () => ({
    name: 'oyakata-third-party-notices',
    apply: 'build',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        // Vite's own helpers (module preloading) go into the bundle too.
        const dir = id.startsWith('\0vite/') ? findPackage('vite', options.appDir) : packageDirOf(id)
        if (dir) dirs.add(dir.replace(/\\/g, '/'))
      }
    },
    closeBundle() {
      if (this.meta.watchMode) return
      const all = [...dirs, ...runtimePackageDirs(options.appDir)].map(noticeOf)
      mkdirSync(dirname(options.out), { recursive: true })
      writeFileSync(options.out, noticesText(readFileSync(options.handWritten, 'utf8'), all))
    },
  })
}
