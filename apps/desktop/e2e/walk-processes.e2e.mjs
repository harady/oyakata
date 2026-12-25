// This version predates the separate workflow for random walks.
process.argv.push('--minutes', '3', '--seed', '20261222')
await import('./random-walk.mjs')
