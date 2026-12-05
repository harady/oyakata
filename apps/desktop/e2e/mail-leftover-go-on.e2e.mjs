// The request to go on, left in Claude Code's box by an earlier run of the app, is sent as the app's own
// words too (see mail-leftover.e2e.mjs).
process.argv[2] = 'go-on'
await import('./mail-leftover.e2e.mjs')
