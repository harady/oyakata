// The request to go on as the Japanese screen worded it before it named the app Oyakata, left in Claude Code's box by an
// earlier run of the app, is still sent as the app's own words (see mail-leftover.e2e.mjs).
process.argv[2] = 'go-on-former'
await import('./mail-leftover.e2e.mjs')
