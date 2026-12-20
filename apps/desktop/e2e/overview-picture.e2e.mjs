// Capture the overview separately, with no account or context figures.
import { fileURLToPath } from 'node:url'

process.argv[2] = fileURLToPath(new URL('../../../.scratch/e2e/guides/', import.meta.url))
await import('./readme-shots.mjs')
