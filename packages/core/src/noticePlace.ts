/**
 * Where a line of the app's own goes among the loaded items of a conversation: before the first
 * message sent after it, or, when it `answers` a message, right after the last one sent before it.
 *
 * `more`: whether items before or after the loaded ones are not loaded. A line that answers a message
 * which may be among those gets no place (null), as it would stand under another one's.
 */
export function noticePlace(items: readonly { kind: string; at?: unknown }[], at: number, answers: boolean, more: { before: boolean; after: boolean }): number | null {
  const sentAt = (item: { kind: string; at?: unknown }) => (item.kind === 'user' && typeof item.at === 'number' ? item.at : undefined)
  let next = items.findIndex((item) => (sentAt(item) ?? -Infinity) > at)
  if (answers) {
    if (more.after && next < 0) return null
    const asked = items.findLastIndex((item) => (sentAt(item) ?? Infinity) <= at)
    if (asked >= 0) next = asked + 1
    else if (more.before) return null
  }
  return next < 0 ? items.length : next
}
