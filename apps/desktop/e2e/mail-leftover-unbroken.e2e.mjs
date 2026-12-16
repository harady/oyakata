// Claude Code’s box is read as well where its rows reach the terminal in one piece, so that each counts
// as the rest of the one before (see mail-leftover.e2e.mjs).
process.argv[2] = 'unbroken'
await import('./mail-leftover.e2e.mjs')
