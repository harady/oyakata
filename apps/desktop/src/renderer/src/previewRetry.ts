// Only the first load of a new tab opened from a running local preview may try again.
// A tab reused by Open in browser keeps its own id, so it never takes the new id's ticket.
type Preview = { shellId: string; url: string; startedAt: number; stop?: string }
const starting = new Map<string, Preview>()
const START_MS = 10_000
const RETRY_MS = 750

export function noteStartingPreview(pageId: string, preview: Preview): void {
  const left = preview.startedAt + START_MS - Date.now()
  if (left <= 0 || preview.stop) return
  const url = new URL(preview.url)
  if (!/^https?:$/.test(url.protocol) || !/^(localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) return
  starting.set(pageId, preview)
  setTimeout(() => starting.delete(pageId), left)
}

/** An exit, Stop, or closing the shell ends the wait too. */
export function keepRunningPreviews(previews: readonly Preview[]): void {
  for (const [id, preview] of starting) if (!previews.includes(preview)) starting.delete(id)
}

export function followPreviewStart(pageId: string, load: (url: string) => void) {
  const preview = starting.get(pageId)
  if (!preview) return
  const address = new URL(preview.url).href
  const before = preview.startedAt + START_MS
  let expected = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = () => {
    clearTimeout(timer)
    starting.delete(pageId)
  }
  return {
    end,
    navigating() {
      if (!expected) end()
      expected = false
    },
    failed(url: string, error: number) {
      // ERR_CONNECTION_REFUSED on the original GET only. Never follow a redirect or replay a form.
      if (error !== -102 || url !== address || Date.now() + RETRY_MS >= before) return end()
      if (!starting.has(pageId)) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!starting.has(pageId) || Date.now() >= before) return
        expected = true
        load(address)
      }, RETRY_MS)
    },
  }
}
