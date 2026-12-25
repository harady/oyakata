/** An amount of disk space to free, rounded up. */
export function roomText(bytes: number): string {
  return bytes > 950e6 ? `${(Math.ceil(bytes / 1e8) / 10).toFixed(1)} GB` : `${Math.ceil(bytes / 5e7) * 50} MB`
}
