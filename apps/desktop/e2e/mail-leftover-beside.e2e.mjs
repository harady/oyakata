// Claude Code’s box is read as well with something drawn beside it, as its buddy is in a wide terminal
// (see mail-leftover.e2e.mjs): its picture is not taken for words in the box.
process.argv[2] = 'beside'
await import('./mail-leftover.e2e.mjs')
