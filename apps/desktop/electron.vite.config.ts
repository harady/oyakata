import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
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
