import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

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

export default defineConfig({
  main: {
    define: {
      __BUILD_COMMIT__: JSON.stringify(buildCommit()),
      __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          host: resolve(__dirname, 'src/host/index.ts'),
          'history-worker': resolve(__dirname, 'src/main/historyWorker.ts'),
        },
        // Native module: loaded from node_modules at runtime, never bundled.
        external: ['node-pty'],
      },
    },
  },
  preload: {},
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
          mobile: resolve(__dirname, 'src/renderer/mobile.html'),
        },
      },
    },
    plugins: [react()],
  },
})
