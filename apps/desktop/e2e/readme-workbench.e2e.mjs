// Capture the README example with the screen checks on Windows.
import { fileURLToPath } from 'node:url'

process.argv[2] = fileURLToPath(new URL('../../../.scratch/e2e/', import.meta.url))
await import('./readme-shots.mjs')
