// Says whether what the session host runs has changed since it was last decided if the sessions
// running must move to the new one (HOST_RENEWAL in apps/desktop/src/shared/hostRenewal.ts, which
// also says when it is raised). Forgetting to decide would leave sessions on a host that cannot do
// what the app asks of it, or that has a fault already fixed.
//
//   node scripts/host-changes.mjs                      says what changed; CI does, for a pull request
//   node scripts/host-changes.mjs --must               the same, and fails; the release does
//   node scripts/host-changes.mjs --decided "<why>"    records the decision: raise the number first, if it is to be
//   node scripts/host-changes.mjs --keep <version> <folder>   writes the host of that version, from a folder
//                                                      with its sources, for the checks (apps/desktop/e2e/hosts)
//
// The decision is kept in apps/desktop/host-renewal.json. Two pull requests that both change the
// host need not both record one: the one who makes the release decides for all of them.
//
// What counts is everything the host runs: its script with all it loads (bundled here by itself, so
// that code only the app uses does not count), the terminal library with its patch and its built
// part for Windows, and Electron.

import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktop = join(root, 'apps', 'desktop')
const record = join(desktop, 'host-renewal.json')
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const mark = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** The host's script by itself, with all it loads, from the sources in `from`, and the files that is made of. */
async function hostAlone(from = root, minify = true) {
  const vite = createRequire(join(desktop, 'package.json')).resolve('vite/package.json')
  const { build } = await import(pathToFileURL(join(dirname(vite), JSON.parse(read(vite)).exports['.'])).href)
  const built = await build({
    configFile: false,
    root: desktop,
    logLevel: 'silent',
    // Files checked out with Windows' line ends are the same files.
    plugins: [{ name: 'same-line-ends', enforce: 'pre', transform: (code) => ({ code: code.replace(/\r\n/g, '\n'), map: null }) }],
    resolve: { alias: { '@oyakata/core': join(from, 'packages', 'core', 'src', 'index.ts') } },
    ssr: { noExternal: true },
    build: {
      ssr: join(from, 'apps', 'desktop', 'src', 'host', 'index.ts'),
      write: false,
      minify,
      target: 'node22',
      rollupOptions: { external: ['node-pty'], output: { format: 'cjs', codeSplitting: false, comments: false } },
    },
  })
  const [chunk] = (Array.isArray(built) ? built[0] : built).output
  const files = Object.entries(chunk.modules)
    .filter(([id, m]) => m.renderedLength > 0 && existsSync(id))
    .map(([id]) => relative(from, id).replace(/\\/g, '/'))
    .sort()
  // The comments that name each file name it from the top of the sources, wherever those are.
  const code = chunk.code.replace(/^\/\/#endregion\n/gm, '').replace(/^\/\/(?:#region)? (?:\\0|\S*?(?=(?:apps|packages)\/))(\S+)$/gm, '// $1')
  return { code, files }
}

/** What the host runs now, as short marks, and the files of its script. */
export async function hostNow() {
  const { dependencies, devDependencies } = JSON.parse(read(join(desktop, 'package.json')))
  const { code, files } = await hostAlone()
  const patch = join(root, 'patches', `node-pty@${dependencies['node-pty']}.patch`)
  return {
    script: mark(code),
    terminalLibrary: `${dependencies['node-pty']}, patch ${existsSync(patch) ? mark(read(patch)) : 'none'}, Windows part ${devDependencies['node-pty-windows-part'] ?? 'its own'}`,
    electron: devDependencies.electron,
    files,
  }
}

/** The number in the source. */
export const numberNow = () => Number(/export const HOST_RENEWAL = (\d+)/.exec(read(join(desktop, 'src', 'shared', 'hostRenewal.ts')))?.[1])

/** What of `now` is not what was decided on, in words. */
export function changedSince(decided, now) {
  const names = { script: "the host's script", terminalLibrary: 'the terminal library', electron: 'Electron' }
  return Object.keys(names).filter((part) => decided[part] !== now[part]).map((part) => names[part])
}

async function main([how, why, folder]) {
  if (how === '--keep') {
    const out = join(desktop, 'e2e', 'hosts', `${why}.cjs`)
    const { code } = await hostAlone(resolve(folder ?? ''), false)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, `// The session host of Oyakata ${why}, bundled by itself from its sources (see README.md beside it).\n${code}`)
    console.log(`Written: ${relative(root, out)}`)
    return
  }
  const now = await hostNow()
  const number = numberNow()
  if (how === '--decided') {
    if (!why?.trim()) throw new Error('Say why the sessions running must, or need not, move to the new host')
    const { files: _files, ...parts } = now
    writeFileSync(record, `${JSON.stringify({ renewal: number, why: why.trim(), ...parts }, null, 2)}\n`)
    console.log(`Recorded: the number stays at, or is raised to, ${number}.`)
    return
  }
  const decided = JSON.parse(read(record))
  const changed = changedSince(decided, now)
  if (!changed.length) {
    console.log(`What the session host runs is what was decided on (number ${number}).`)
    return
  }
  const text = `What the session host runs has changed since it was last decided whether running sessions must move to the new one: ${changed.join(', ')}. ` +
    `Must they? apps/desktop/src/shared/hostRenewal.ts says when. If so, raise HOST_RENEWAL there (now ${number}). Either way: node scripts/host-changes.mjs --decided "<why>"`
  console.log(`${text}\n\nThe script is made of:\n${now.files.map((f) => `  ${f}`).join('\n')}`)
  if (process.env.GITHUB_ACTIONS) console.log(`::${how === '--must' ? 'error' : 'notice'} title=The session host changed::${text}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  if (how === '--must') process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2))
