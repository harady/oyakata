// The session host's own runtime: Node, shipped with the app as `oyakata-host.exe` with Node's
// licence beside it. The host runs on it from a copy outside the installation folder (made when the
// app starts, see src/main/hostFiles.ts), so an update can replace the app's files while the host
// runs on with its sessions. Its major line is the one of the Node in Electron; its patch releases
// are taken as they come, apart from Electron's.
//
//   node scripts/host-runtime.cjs [--required]   writes host-runtime/ (Node is downloaded once, into a cache)
//
// `pnpm build` runs it, and electron-builder before it packs the app (beforePack in
// electron-builder.yml), where it must succeed. Node's program and licence are fetched once and
// checked against the hashes written here. Only the program's file name is changed: its contents,
// and so Node's signature, are left as they are (Windows then trusts it as it trusts Node).
'use strict'
const { createHash } = require('node:crypto')
const { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { dirname, join } = require('node:path')

const NODE = '24.22.3'
/** Node's program for each system the app is built for, with its SHA-256 from nodejs.org's SHASUMS256.txt. */
const BUILDS = {
  'win32-x64': { url: `https://nodejs.org/dist/v${NODE}/win-x64/node.exe`, sha256: '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6' },
  'win32-arm64': { url: `https://nodejs.org/dist/v${NODE}/win-arm64/node.exe`, sha256: '172e320db179ce416fc012b96b9917dacfb442beb081de57c4deaed7b5a24644' },
}
/** Node's licence for this version, from its source at the version's tag. */
const LICENSE = { url: `https://raw.githubusercontent.com/nodejs/node/v${NODE}/LICENSE`, sha256: '5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace' }
const FILE = 'oyakata-host.exe'
const LICENSE_FILE = 'LICENSE.node.txt'
const appDir = join(__dirname, '..')
const outDir = join(appDir, 'host-runtime')
const manifestFile = join(outDir, 'runtime.json')

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** Downloads are kept beside other build tools' caches, once for all checkouts. */
function cacheDir() {
  const base = process.platform === 'win32' && process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA : join(homedir(), '.cache')
  return join(base, 'oyakata-build', 'host-runtime', NODE)
}

/** A file from the cache, or downloaded into it; either way checked against its hash. */
async function fetched({ url, sha256: expected }, name) {
  const cached = join(cacheDir(), name)
  if (existsSync(cached) && sha256(readFileSync(cached)) === expected) return cached
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  const data = Buffer.from(await res.arrayBuffer())
  const got = sha256(data)
  if (got !== expected) throw new Error(`${url}: SHA-256 ${got}, expected ${expected}`)
  mkdirSync(dirname(cached), { recursive: true })
  writeFileSync(`${cached}.part`, data)
  renameSync(`${cached}.part`, cached)
  return cached
}

/**
 * Writes host-runtime/ for a system: the runtime, its licence, and runtime.json, which says what
 * it is. For a system with none here, the folder is removed and the host runs on the app's runtime.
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
    if (was.node === NODE && was.platform === platform && was.arch === arch && was.sha256 === build.sha256 && existsSync(join(outDir, FILE)) && existsSync(join(outDir, LICENSE_FILE))) return
  } catch {
    // Not made yet, or made otherwise: made now.
  }
  const program = await fetched(build, join(key, 'node.exe'))
  const licence = await fetched(LICENSE, 'LICENSE')
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  copyFileSync(program, join(outDir, FILE))
  copyFileSync(licence, join(outDir, LICENSE_FILE))
  writeFileSync(manifestFile, JSON.stringify({ node: NODE, platform, arch, file: FILE, license: LICENSE_FILE, sha256: build.sha256 }, null, 2) + '\n')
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
