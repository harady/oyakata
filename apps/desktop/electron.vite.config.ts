import { execFileSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { thirdPartyNotices } from './scripts/thirdPartyNotices.ts'

/**
 * The commit being built, for the About box. Empty outside git, and when this repository is
 * kept inside another one: that one's commit is not one of this repository's.
 */
function buildCommit(): string {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: resolve(__dirname, '../..'), encoding: 'utf8', windowsHide: true }).trim()
  try {
    return git('rev-parse', '--show-prefix') === '' ? git('rev-parse', '--short', 'HEAD') : ''
  } catch {
    return ''
  }
}

/**
 * On Windows, builds the `oyakata` command's launcher (launcher/oyakata.cs) and the program that sets
 * agents' pace (launcher/pace.cs) beside the main process's code, with the C# compiler that comes with
 * Windows. A build without the launcher fails: the app would fall back to a batch file, which lets
 * cmd read what a command is given.
 */
function windowsLauncher() {
  return {
    name: 'oyakata-windows-launcher',
    writeBundle(output: { dir?: string }) {
      if (process.platform !== 'win32' || !output.dir) return
      const framework = ['Framework64', 'Framework'].map((f) => join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe'))
      const compiler = framework.find((path) => existsSync(path))
      if (!compiler) throw new Error(`The C# compiler of the .NET Framework was not found (${framework.join(', ')})`)
      for (const [program, source] of [['oyakata.exe', 'oyakata.cs'], ['oyakata-pace.exe', 'pace.cs']] as const)
        execFileSync(compiler, ['/nologo', '/target:exe', '/optimize+', `/out:${resolve(output.dir, program)}`, resolve(__dirname, 'launcher', source)], { stdio: 'inherit', windowsHide: true })
    },
  }
}

/**
 * Puts the terminal library the session host uses on other machines beside the main process's code
 * (see src/main/farParts.ts), its scripts with the parts that belong to them. For a Linux it is node-pty
 * 1.2.0-beta.13 (`node-pty-windows-part` in package.json), whole: the version the app itself runs on has
 * no ready-made part for Linux, this one has. For Windows it is what the app itself runs on there (patched,
 * see scripts/pty-windows-part.mjs): the newer one tells a terminal's process only later, and the host ends
 * terminals by it. Only read there, never loaded, so it may stay in the app's archive.
 */
function farTerminalLibrary() {
  return {
    name: 'oyakata-far-terminal-library',
    writeBundle(output: { dir?: string }) {
      if (!output.dir) return
      for (const { library, to, parts } of [
        { library: 'node-pty-windows-part', to: 'node-pty', parts: ['x64', 'arm64'].flatMap((arch) => [`linux-${arch}/pty.node`, `darwin-${arch}/pty.node`, `darwin-${arch}/spawn-helper`]) },
        { library: 'node-pty', to: 'node-pty-win32', parts: ['x64', 'arm64'].flatMap((arch) => ['conpty.node', 'conpty_console_list.node'].map((part) => `win32-${arch}/${part}`)) },
      ]) {
        const from = dirname(createRequire(join(__dirname, 'package.json')).resolve(`${library}/package.json`))
        const wanted = /^(package\.json|LICENSE|lib|lib\/.*(?<!\.map)(?<!\.test\.js))$/
        cpSync(from, resolve(output.dir, 'far', to), { recursive: true, filter: (path) => path === from || wanted.test(relative(from, path).split(sep).join('/')) })
        for (const part of parts) {
          if (!existsSync(join(from, 'prebuilds', part))) throw new Error(`The terminal library has no part ${part}`)
          cpSync(join(from, 'prebuilds', part), resolve(output.dir, 'far', to, 'prebuilds', part))
        }
      }
    },
  }
}

/** The licenses of the third-party code the builds take in, written beside the app's code. */
const notices = thirdPartyNotices({
  appDir: __dirname,
  handWritten: resolve(__dirname, '../../THIRD-PARTY-NOTICES.md'),
  out: resolve(__dirname, 'out/THIRD-PARTY-NOTICES.txt'),
})

/**
 * monaco-editor 0.57 imports its own copy of DOMPurify 3.4.15 (vs/base/browser/dompurify), which
 * has known advisories fixed in 3.5.0, instead of the dompurify package. Point that import at the
 * package (3.5.0). Remove this once monaco-editor itself bundles 3.5.0 or later.
 */
function monacoCurrentDompurify() {
  return {
    name: 'oyakata-monaco-current-dompurify',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      const own = importer?.replace(/\\/g, '/').includes('/monaco-editor/esm/vs/base/browser/')
      if (own && /(^|\/)dompurify\/dompurify\.js$/.test(source)) return resolve(__dirname, 'node_modules/dompurify/dist/purify.es.mjs')
      return null
    },
  }
}

/**
 * The code is written without its comments and spaces (electron-vite leaves them in otherwise): each
 * process keeps the text of what it loads, so this takes some 15 MB less memory with ten sessions open. The
 * names stay as they are, so that an error in the log or in a report can still be read.
 */
const compact = (shortNames = false) => ({ minify: { compress: { keepNames: { function: true, class: true } }, mangle: shortNames, codegen: { removeWhitespace: true } } })

export default defineConfig({
  main: {
    plugins: [windowsLauncher(), farTerminalLibrary(), notices()],
    define: {
      __USAGE_PROJECT_TOKEN__: JSON.stringify(process.env.OYAKATA_POSTHOG_PROJECT_TOKEN?.trim() ?? ''),
      __BUILD_COMMIT__: JSON.stringify(buildCommit()),
      __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          host: resolve(__dirname, 'src/host/index.ts'),
          connect: resolve(__dirname, 'src/host/connect.ts'),
          far: resolve(__dirname, 'src/host/far.ts'),
          'history-worker': resolve(__dirname, 'src/main/historyWorker.ts'),
          'chat-worker': resolve(__dirname, 'src/main/chatWorker.ts'),
          'folder-worker': resolve(__dirname, 'src/main/folderWorker.ts'),
          'usage-worker': resolve(__dirname, 'src/main/usageWorker.ts'),
        },
        // Native module: loaded from node_modules at runtime, never bundled.
        external: ['node-pty'],
        output: compact(),
      },
    },
  },
  preload: {
    plugins: [notices()],
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: [
        // The diagram library's optional ELK layout engine (EPL-2.0 or GPL-3.0) is left out of
        // the app; see src/renderer/src/elkUnavailable.ts.
        { find: 'elkjs/lib/elk.bundled.js', replacement: resolve(__dirname, 'src/renderer/src/elkUnavailable.ts') },
      ],
    },
    build: {
      rollupOptions: {
        // The app's window, and the page it serves to a phone (see src/main/mobile.ts).
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          previous: resolve(__dirname, 'src/renderer/previous.html'),
          mobile: resolve(__dirname, 'src/renderer/mobile.html'),
        },
        output: compact(),
      },
    },
    // The editor's own workers, none of the app's code: with short names too.
    worker: { rollupOptions: { output: compact(true) } },
    plugins: [react(), monacoCurrentDompurify(), notices()],
  },
})
