import { freemem } from 'node:os'

/**
 * The memory programs can still be given, in bytes. A Mac fills what is not in use with files it
 * has read, and gives it up when asked: what it calls free leaves that out, and is next to nothing
 * on a Mac with room to spare. Not read, what the system calls free is all there is to go by.
 */
export function freeMemory(read: () => { free: number; fileBacked?: number; purgeable?: number } = () => process.getSystemMemoryInfo(), platform: NodeJS.Platform = process.platform): number {
  if (platform !== 'darwin') return freemem()
  try {
    const { free, fileBacked = 0, purgeable = 0 } = read()
    const available = (free + fileBacked + purgeable) * 1024
    return available > 0 ? available : freemem()
  } catch {
    return freemem()
  }
}
