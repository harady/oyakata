// The session host's own runtime: Node, shipped with the app as `oyakata-host.exe`. The host runs on
// it from a copy outside the installation folder (made when the app starts, see
// src/main/hostFiles.ts), so an update can replace the app's files while the host runs on with its
// sessions. Its major line is the one of the Node in Electron; its patch releases are taken as they
// come, apart from Electron's.
//
//   node scripts/host-runtime.cjs [--required]   writes host-runtime/ (Node is downloaded once, into a cache)
//
// `pnpm build` runs it, and electron-builder before it packs the app (beforePack in
// electron-builder.yml), where it must succeed. Node is fetched from nodejs.org and checked against
// the hash written here. Its version information then names it as the app's (the Task Manager shows
// its description, which would say "Node.js JavaScript Runtime"), and it takes the app's icon.
'use strict'
const { createHash } = require('node:crypto')
const { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { dirname, join } = require('node:path')

const NODE = '24.22.3'
/** Node's program for each system the app is built for, with its SHA-256 from nodejs.org's SHASUMS256.txt. */
const BUILDS = {
  'win32-x64': { url: `https://nodejs.org/dist/v${NODE}/win-x64/node.exe`, sha256: '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6' },
  'win32-arm64': { url: `https://nodejs.org/dist/v${NODE}/win-arm64/node.exe`, sha256: '172e320db179ce416fc012b96b9917dacfb442beb081de57c4deaed7b5a24644' },
}
const FILE = 'oyakata-host.exe'
const appDir = join(__dirname, '..')
const outDir = join(appDir, 'host-runtime')
const manifestFile = join(outDir, 'runtime.json')
/** What changes the runtime made here: a new Node, or a change to how it is named. */
const RECIPE = 1

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** Downloads are kept beside other build tools' caches, once for all checkouts. */
function cacheDir() {
  const base = process.platform === 'win32' && process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA : join(homedir(), '.cache')
  return join(base, 'oyakata-build', 'host-runtime')
}

async function download(url, expected, to) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  const data = Buffer.from(await res.arrayBuffer())
  const got = sha256(data)
  if (got !== expected) throw new Error(`${url}: SHA-256 ${got}, expected ${expected}`)
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(`${to}.part`, data)
  renameSync(`${to}.part`, to)
  return data
}

/** Node's program, named as the app's session host and with the app's icon. */
function named(node) {
  const ResEdit = require('resedit')
  const exe = ResEdit.NtExecutable.from(node, { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(res.entries)
  if (!info) throw new Error('Node has no version information to change')
  for (const language of info.getAllLanguagesForStringValues()) {
    // Node's name, its makers and its licence stay: it is Node, run for the app.
    info.setStringValues(language, {
      FileDescription: 'Oyakata Host',
      ProductName: 'Oyakata',
      InternalName: 'oyakata-host',
      OriginalFilename: FILE,
      Comments: `Node.js ${NODE}, run by Oyakata for its session host`,
    })
  }
  info.outputToResourceEntries(res.entries)
  // The app's icon, from the program it runs as (Electron's until the app has its own).
  const app = ResEdit.NtExecutable.from(readFileSync(require('electron')), { ignoreCert: true })
  const icons = ResEdit.NtExecutableResource.from(app, true).entries.filter((e) => e.type === 3 || e.type === 14)
  if (icons.length) res.entries = res.entries.filter((e) => e.type !== 3 && e.type !== 14).concat(icons)
  res.outputResource(exe)
  return Buffer.from(exe.generate())
}

/**
 * Writes host-runtime/ for a system: the runtime and runtime.json, which says what it is. For a
 * system with none here, the folder is removed and the host runs on the app's own runtime.
 */
async function prepare({ platform = process.platform, arch = process.arch } = {}) {
  const key = `${platform}-${arch}`
  const build = BUILDS[key]
  if (!build) {
    rmSync(outDir, { recursive: true, force: true })
    console.log(`host runtime: none for ${key}; the session host runs on the app's own runtime`)
    return
  }
  try {
    const was = JSON.parse(readFileSync(manifestFile, 'utf8'))
    if (was.node === NODE && was.platform === platform && was.arch === arch && was.source === build.sha256 && was.recipe === RECIPE && existsSync(join(outDir, FILE))) return
  } catch {
    // Not made yet, or made otherwise: made now.
  }
  const cached = join(cacheDir(), NODE, key, 'node.exe')
  const node = existsSync(cached) && sha256(readFileSync(cached)) === build.sha256 ? readFileSync(cached) : await download(build.url, build.sha256, cached)
  const exe = named(node)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, FILE), exe)
  writeFileSync(manifestFile, JSON.stringify({ node: NODE, platform, arch, file: FILE, sha256: sha256(exe), source: build.sha256, recipe: RECIPE }, null, 2) + '\n')
  console.log(`host runtime: Node ${NODE} for ${key} as ${FILE}`)
}

/** electron-builder, before it packs the app for a system (its Arch: 1 is x64, 3 is arm64). */
module.exports = async function beforePack(context) {
  const arch = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64' }[context.arch] ?? process.arch
  await prepare({ platform: context.electronPlatformName, arch })
}

if (require.main === module) {
  prepare().catch((err) => {
    // A build for development or tests can do without it: the host then runs on the app's runtime.
    console.error(`host runtime: ${err.message}`)
    process.exit(process.argv.includes('--required') ? 1 : 0)
  })
}
