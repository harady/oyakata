/** Puts a value under a key, as the latest: past `max` entries, the one used longest ago is let go. */
export function keepRecent<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) map.delete(map.keys().next().value!)
}
