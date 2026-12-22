// terminal-history while every processor is busy (temporary, to learn whether a slow computer alone breaks it).
import { spawn } from 'node:child_process'
import { cpus } from 'node:os'
const busy = Array.from({ length: cpus().length * 2 }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore', windowsHide: true }))
process.on('exit', () => { for (const b of busy) try { b.kill() } catch {} })
await import('./terminal-history.e2e.mjs')
