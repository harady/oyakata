// Run the guide capture with the same sample data on a hosted Windows machine.
import { fileURLToPath } from 'node:url'

process.argv[2] = fileURLToPath(new URL('../../../.scratch/e2e/guides/', import.meta.url))
await import('./doc-shots.mjs')
