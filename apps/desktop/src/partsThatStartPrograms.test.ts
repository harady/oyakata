// The libraries the app runs in its own processes that start programs themselves, and where. A
// program started from a process with no console (the app, the session host) shows a console
// window on Windows unless it is started hidden with none of its standard streams inherited (see
// shared/hiddenChild.ts). Our own code goes through that helper; a library's does not, so each
// place one starts a program is listed here with why it opens no window. When a library is
// updated and starts programs elsewhere, or otherwise, this test fails: check the new place
// (patch it, as node-pty is, in patches/ and pnpm-workspace.yaml, if it would open a window), then
// list it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'

const require = createRequire(import.meta.url)

/** Each package, the folder of its code, and where it starts programs: `file: function × times` with why no window opens. */
const KNOWN: Record<string, { code: string; places: Record<string, string> }> = {
  'node-pty': {
    code: 'lib',
    places: {
      // Patched (patches/node-pty@1.1.0.patch): unpatched, it inherits the streams and a window shows.
      'windowsPtyAgent.js: fork × 1': 'patched: hidden, its standard streams ignored',
      'conpty_console_list_agent.js: fork × 1': 'only named in a comment (it is the helper the agent forks)',
    },
  },
  'electron-updater': {
    code: 'out',
    places: {
      // The installer, a program with a window of its own, detached with its streams ignored.
      'BaseUpdater.js: spawn × 1': 'the installer: detached, streams ignored',
      'BaseUpdater.js: spawnSync × 1': 'Linux packages only',
      'AppImageUpdater.js: execFileSync × 2': 'Linux only',
      'MacUpdater.js: execFileSync × 2': 'macOS only',
      // Checks an update's signature with PowerShell, not hidden, when the build names its signer
      // (publisherName, in signed releases). The updater is given a check of our own instead
      // (main/updateSignature.ts), which starts PowerShell hidden.
      'windowsExecutableCodeSignatureVerifier.js: execFile × 1': 'not run: replaced by main/updateSignature.ts',
      'windowsExecutableCodeSignatureVerifier.js: execFileSync × 1': 'not run: replaced by main/updateSignature.ts',
    },
  },
}

const CALL = /child_process[_\d]*\)?\.(spawnSync|spawn|execFileSync|execFile|execSync|exec|fork)\b/g

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = join(dir, d.name)
    if (d.isDirectory()) return files(full)
    return d.name.endsWith('.js') && !d.name.endsWith('.test.js') ? [full] : []
  })
}

for (const [pkg, { code, places }] of Object.entries(KNOWN)) {
  test(`${pkg} starts programs only where it is known to`, () => {
    const root = join(dirname(require.resolve(`${pkg}/package.json`)), code)
    const found: Record<string, number> = {}
    for (const file of files(root)) {
      for (const m of readFileSync(file, 'utf8').matchAll(CALL)) {
        const key = `${relative(root, file).split(sep).join('/')}: ${m[1]}`
        found[key] = (found[key] ?? 0) + 1
      }
    }
    const seen = Object.entries(found)
      .map(([k, n]) => `${k} × ${n}`)
      .sort()
    const listed = Object.keys(places)
      .sort()
    assert.deepEqual(seen, listed, `${pkg} starts programs somewhere new: check each opens no console window, then list it here`)
  })
}

test('the patch to node-pty is applied', () => {
  const text = readFileSync(join(dirname(require.resolve('node-pty/package.json')), 'lib', 'windowsPtyAgent.js'), 'utf8')
  assert.match(text, /conpty_console_list_agent'\), \[[^\]]*\], \{ windowsHide: true, stdio: \['ignore', 'ignore', 'ignore', 'ipc'\] \}/)
})
