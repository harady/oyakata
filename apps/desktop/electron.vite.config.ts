import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

/** The commit being built, for the About box; empty outside git. */
function buildCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: __dirname, encoding: 'utf8', windowsHide: true }).trim()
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
        input: resolve(__dirname, 'src/renderer/index.html'),
      },
    },
    plugins: [react()],
  },
})
