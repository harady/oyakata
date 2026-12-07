/** Whether two `lstat` results (read with `bigint: true`) are one and the same file system entry. */
export function isSameEntry(a: { dev: bigint; ino: bigint }, b: { dev: bigint; ino: bigint }): boolean {
  return a.dev === b.dev && a.ino === b.ino
}
