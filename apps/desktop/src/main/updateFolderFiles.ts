// Which files the update folder's server hands out (see serveFolder in updater.ts): the update's own
// files, by name, from the folder itself. Apart from the server so it can be checked on its own.

/**
 * The file a request asks for, by name; null for anything else. A path that does not decode (a
 * stray `%`) is refused here: thrown in the server, it would be an error nothing catches.
 */
export function updateFileAsked(requestUrl: string | undefined): string | null {
  let path: string
  try {
    path = decodeURIComponent(new URL(requestUrl ?? '/', 'http://localhost').pathname)
  } catch {
    return null
  }
  const name = path.split(/[\\/]/).pop() ?? ''
  // No colon: on Windows a name with one reaches a stream of a file, not the file.
  return /^[^:\0]+\.(yml|exe|blockmap)$/i.test(name) ? name : null
}
