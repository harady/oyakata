// Says whether what the session host runs has changed since it was last decided if the sessions
// running must move to the new one (HOST_RENEWAL in apps/desktop/src/shared/hostRenewal.ts, which
// also says when it is raised). Forgetting to decide would leave sessions on a host that cannot do
// what the app asks of it, or that has a fault already fixed.
//
//   node scripts/host-changes.mjs                      says what changed since the last decision recorded
//   node scripts/host-changes.mjs --must               the same, and fails; the release does
//   node scripts/host-changes.mjs --since <folder>     says what changed since the sources in a folder; CI does,
//                                                      for a pull request, with those it is merged into
//   node scripts/host-changes.mjs --decided "<why>"    records the decision: raise the number first, if it is to be
//   node scripts/host-changes.mjs --keep <version> <folder>   writes the host of that version, from a folder
//                                                      with its sources, for the checks (apps/desktop/e2e/hosts)
//
// The decision is kept in apps/desktop/host-renewal.json, a mark of all the host runs: two pull
// requests that both record one always conflict. So a pull request that leaves the number as it is
// records nothing, and says why in its description, in a line that starts with "Session host:". The
// one who makes the release reads those lines and records once, for all of them. Only a pull request
// that raises the number records it.
//
// What counts is everything the host runs: its script with all it loads (bundled here by itself, so
// that code only the app uses does not count), the terminal library with its patch and its built
// part for Windows, and Electron.
//
// Sources in another folder (--since, --keep) are bundled without a node_modules of their own. That
// works as the host loads no package but node-pty, which is left out; if it ever loads another, they
// need theirs installed.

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

/** What the host runs with the sources in `from`, as short marks, and the files of its script. */
export async function hostNow(from = root) {
  const { dependencies, devDependencies } = JSON.parse(read(join(from, 'apps', 'desktop', 'package.json')))
  const { code, files } = await hostAlone(from)
  const patch = join(from, 'patches', `node-pty@${dependencies['node-pty']}.patch`)
  return {
    script: mark(code),
    terminalLibrary: `${dependencies['node-pty']}, patch ${existsSync(patch) ? mark(read(patch)) : 'none'}, Windows part ${devDependencies['node-pty-windows-part'] ?? 'its own'}`,
    electron: devDependencies.electron,
    files,
  }
}

/** The number in the sources in `from`. */
export const numberNow = (from = root) => Number(/export const HOST_RENEWAL = (\d+)/.exec(read(join(from, 'apps', 'desktop', 'src', 'shared', 'hostRenewal.ts')))?.[1])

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
  if (how === '--since') {
    if (!why) throw new Error('Name the folder with the sources to compare with')
    const from = resolve(why)
    const changed = changedSince(await hostNow(from), now)
    const before = numberNow(from)
    if (!changed.length) console.log('What the session host runs is not changed.')
    else if (number !== before) console.log(`What the session host runs is changed (${changed.join(', ')}), and the number is raised from ${before} to ${number}.`)
    else {
      tell(`This changes what the session host runs: ${changed.join(', ')}. Must running sessions move to the new one? apps/desktop/src/shared/hostRenewal.ts says when. ` +
        `If so, raise HOST_RENEWAL there (now ${number}) and record it: node scripts/host-changes.mjs --decided "<why>". ` +
        'If not, record nothing, and say why in the description, in a line that starts with "Session host:".', now.files)
    }
    return
  }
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
  tell(`What the session host runs has changed since it was last decided whether running sessions must move to the new one: ${changed.join(', ')}. ` +
    `Must they? The pull requests merged since say so, in a line that starts with "Session host:"; apps/desktop/src/shared/hostRenewal.ts says when. If so, HOST_RENEWAL there (now ${number}) must be raised. ` +
    'The release records the answer, once for all of them: node scripts/host-changes.mjs --decided "<why>"', now.files, how === '--must' ? 'error' : 'notice')
  if (how === '--must') process.exitCode = 1
}

/** Says it, with the files to look at, and on GitHub where a run shows it first. */
function tell(text, files, as = 'notice') {
  console.log(`${text}\n\nThe script is made of:\n${files.map((f) => `  ${f}`).join('\n')}`)
  if (process.env.GITHUB_ACTIONS) console.log(`::${as} title=The session host changed::${text}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2))
