import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cp, mkdir } from 'node:fs/promises'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { copyHostFiles, copyOf, electronRuntime, hostPipePath, pruneHostFiles, pruneHostSockets, runtimeFolder, type HostRuntime } from './main/hostFiles.ts'

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'oyakata-host-files-'))
}

function files(dir: string, names: string[]): void {
  for (const name of names) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), name)
  }
}

/** A host's script and a terminal library, as the app has them. */
function hostCode(root: string): { script: string; ptyDir: string } {
  const script = join(root, 'out', 'host', 'index.js')
  files(root, [join('out', 'host', 'index.js')])
  const ptyDir = join(root, 'node_modules', 'node-pty')
  files(ptyDir, ['package.json', join('lib', 'index.js'), join('build', 'Release', 'pty.node')])
  return { script, ptyDir }
}

test('the Electron the host runs on: on each system the program and what is copied with it', () => {
  const root = folder()
  try {
    const exe = join(root, 'Oyakata.exe')
    writeFileSync(exe, 'program')
    assert.deepEqual(electronRuntime(exe, '45.6.1', 'win32'), { dir: root, exe: 'Oyakata.exe', copyName: 'oyakata-host.exe', electron: '45.6.1', size: 7 })
    const linux = join(root, 'oyakata')
    writeFileSync(linux, 'program')
    assert.deepEqual(electronRuntime(linux, '45.6.1', 'linux'), { dir: root, exe: 'oyakata', copyName: 'oyakata-host', electron: '45.6.1', size: 7 })

    // On macOS, the whole app bundle, its program under its own name.
    const bundle = join(root, 'Oyakata.app')
    const mac = join(bundle, 'Contents', 'MacOS', 'Oyakata')
    files(bundle, [join('Contents', 'MacOS', 'Oyakata')])
    const runtime = electronRuntime(mac, '45.6.1', 'darwin')
    assert.deepEqual(runtime, {
      dir: bundle,
      exe: join('Contents', 'MacOS', 'Oyakata'),
      copyName: join('app.noindex', 'Oyakata.app', 'Contents', 'MacOS', 'Oyakata'),
      electron: '45.6.1',
      size: Buffer.byteLength(join('Contents', 'MacOS', 'Oyakata')),
      bundle: true,
    })
    // A program not in an app bundle, on another system, or not there: none is copied.
    assert.equal(electronRuntime(linux, '45.6.1', 'darwin'), null)
    assert.equal(electronRuntime(linux, '45.6.1', 'freebsd'), null)
    assert.equal(electronRuntime(join(root, 'none'), '45.6.1', 'linux'), null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on Linux, the copy holds the program renamed and what it cannot start without, not the app', async () => {
  const root = folder()
  try {
    const dist = join(root, 'dist')
    files(dist, ['oyakata', 'libffmpeg.so', 'icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin', 'LICENSE', 'LICENSES.chromium.html', 'chrome-sandbox', 'libvulkan.so.1', 'resources.pak', join('resources', 'app.asar'), join('locales', 'en-US.pak')])
    const runtime = electronRuntime(join(dist, 'oyakata'), '45.6.1', 'linux') as HostRuntime
    const code = hostCode(root)
    const home = join(root, 'home')
    const made = await copyHostFiles({ home, runtime, ...code, fingerprint: '0123456789abcdef', linkRuntime: false })
    assert.equal(made.exe, join(home, runtimeFolder(runtime), 'oyakata-host'))
    assert.deepEqual(readdirSync(join(home, runtimeFolder(runtime))).sort(), ['LICENSE', 'LICENSES.chromium.html', 'icudtl.dat', 'libffmpeg.so', 'oyakata-host', 'snapshot_blob.bin', 'v8_context_snapshot.bin'])
    assert.equal(made.script, join(home, '0123456789abcdef', 'index.js'))
    assert.ok(existsSync(join(home, '0123456789abcdef', 'node_modules', 'node-pty', 'build', 'Release', 'pty.node')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on macOS, the copy is of the whole app bundle, unchanged, where Spotlight does not look', async () => {
  const root = folder()
  try {
    const bundle = join(root, 'Oyakata.app')
    files(bundle, [join('Contents', 'MacOS', 'Oyakata'), join('Contents', 'Info.plist'), join('Contents', '_CodeSignature', 'CodeResources'), join('Contents', 'Resources', 'app.asar'), join('Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')])
    const runtime = electronRuntime(join(bundle, 'Contents', 'MacOS', 'Oyakata'), '45.6.1', 'darwin') as HostRuntime
    const code = hostCode(root)
    const home = join(root, 'home')
    // Here with Node's copy: in the app, the system's (see copyBundle).
    const copied: string[] = []
    const copyBundle = async (from: string, into: string) => {
      copied.push(from)
      await mkdir(into, { recursive: true })
      await cp(from, join(into, basename(from)), { recursive: true, verbatimSymlinks: true })
    }
    const made = await copyHostFiles({ home, runtime, ...code, fingerprint: '0123456789abcdef', linkRuntime: true, copyBundle })
    const copy = join(home, runtimeFolder(runtime), 'app.noindex', 'Oyakata.app')
    assert.equal(made.exe, join(copy, 'Contents', 'MacOS', 'Oyakata'))
    assert.deepEqual(copied, [bundle])
    for (const file of ['Info.plist', join('_CodeSignature', 'CodeResources'), join('Resources', 'app.asar'), join('Frameworks', 'Electron Framework.framework', 'Electron Framework')]) assert.ok(existsSync(join(copy, 'Contents', file)), file)
    // Made once: the next start uses it as it is.
    await copyHostFiles({ home, runtime, ...code, fingerprint: '0123456789abcdef', linkRuntime: true, copyBundle })
    assert.deepEqual(copied, [bundle])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a copy that fails half made is not left, nor taken for whole', async () => {
  const root = folder()
  try {
    const bundle = join(root, 'Oyakata.app')
    files(bundle, [join('Contents', 'MacOS', 'Oyakata')])
    const runtime = electronRuntime(join(bundle, 'Contents', 'MacOS', 'Oyakata'), '45.6.1', 'darwin') as HostRuntime
    const home = join(root, 'home')
    const failing = async (_from: string, into: string) => {
      writeFileSync(join(into, 'half'), '')
      throw new Error('the disk is full')
    }
    await assert.rejects(copyHostFiles({ home, runtime, ...hostCode(root), fingerprint: '0123456789abcdef', linkRuntime: false, copyBundle: failing }), /the disk is full/)
    assert.deepEqual(readdirSync(home), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a copy whose program is gone is made again, and not over and over', async () => {
  const root = folder()
  try {
    const dist = join(root, 'dist')
    files(dist, ['oyakata', 'icudtl.dat'])
    const runtime = electronRuntime(join(dist, 'oyakata'), '45.6.1', 'linux') as HostRuntime
    const home = join(root, 'home')
    const o = { home, runtime, ...hostCode(root), fingerprint: '0123456789abcdef', linkRuntime: false }
    const first = await copyHostFiles(o)
    // Taken away by a security program, say.
    rmSync(first.exe)
    await copyHostFiles(o)
    assert.ok(existsSync(first.exe))
    // What is kept of having done so stays with its copy.
    await pruneHostFiles(home, [runtimeFolder(runtime), '0123456789abcdef'])
    // Taken away again at once: the copy is left as it is, so that no start is slowed by it again.
    rmSync(first.exe)
    await copyHostFiles(o)
    assert.ok(!existsSync(first.exe))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the copies no host uses go; those of the host found running stay', async () => {
  const home = folder()
  try {
    for (const name of ['runtime-electron-45.6.1-100', 'runtime-electron-44.4.3-90', 'runtime-electron-45.2.3-95', '0123456789abcdef', 'fedcba9876543210', 'aaaaaaaaaaaaaaaa.part-1234abcd']) files(home, [join(name, 'left')])
    const found = join(home, 'runtime-electron-44.4.3-90', 'oyakata-host')
    assert.equal(copyOf(home, found), 'runtime-electron-44.4.3-90')
    assert.equal(copyOf(home, join(tmpdir(), 'elsewhere', 'oyakata-host')), '')
    assert.equal(copyOf('', found), '')
    await pruneHostFiles(home, ['runtime-electron-45.6.1-100', '0123456789abcdef', copyOf(home, found)])
    assert.deepEqual(readdirSync(home).sort(), ['0123456789abcdef', 'runtime-electron-44.4.3-90', 'runtime-electron-45.6.1-100'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('a host listens in the app’s data folder, unless that path is too long for a socket', () => {
  const name = 'oyakata-host-0123456789abcdef'
  assert.equal(hostPipePath(name, '/home/someone/.config/Oyakata', 'win32', '/tmp'), `\\\\.\\pipe\\${name}`)
  const data = join('/', 'home', 'someone', '.config', 'Oyakata')
  assert.equal(hostPipePath(name, data, 'linux', '/tmp'), join(data, `${name}.sock`))
  // 103 bytes with the name fit on macOS (104 with the zero that ends it), 104 do not.
  const long = (n: number) => join('/', 'u'.repeat(n - 1 - Buffer.byteLength(`/${name}.sock`)))
  assert.equal(Buffer.byteLength(join(long(103), `${name}.sock`)), 103)
  assert.equal(hostPipePath(name, long(103), 'darwin', '/tmp'), join(long(103), `${name}.sock`))
  assert.equal(hostPipePath(name, long(104), 'darwin', '/tmp'), join('/tmp', `${name}.sock`))
  // On Linux, up to 107.
  assert.equal(hostPipePath(name, long(107), 'linux', '/tmp'), join(long(107), `${name}.sock`))
  assert.equal(hostPipePath(name, long(108), 'linux', '/tmp'), join('/tmp', `${name}.sock`))
})

test('the sockets hosts gone left in the data folder go; the one in use and other files stay', async () => {
  const data = folder()
  try {
    const names = ['oyakata-host-0123456789abcdef.sock', 'oyakata-host-fedcba9876543210.sock', 'oyakata-host-notours.sock', 'session-host.json', 'state.json']
    files(data, names)
    await pruneHostSockets(data, join(data, 'oyakata-host-0123456789abcdef.sock'))
    assert.deepEqual(readdirSync(data).sort(), ['oyakata-host-0123456789abcdef.sock', 'oyakata-host-notours.sock', 'session-host.json', 'state.json'])
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
})
