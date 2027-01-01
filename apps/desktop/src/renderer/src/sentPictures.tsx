// The pictures of a message the person sent, above its words: those given with it, and those it names
// by their paths at its top (an image of a chat dropped on the message box goes that way). The
// message itself stays as it was sent, for its copy, a reply and going back to it.

import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { isHere, picturesByPath, withoutLines } from '@oyakata/core'
import { ChatLocation } from './chatContexts'
import { ChatImage } from './chatToolRows'
import { t } from './i18n'
import type { PictureLines } from '../../shared/chatFindText'

interface Size {
  width: number
  height: number
}

/** The size of each picture read by its path, or null where there was none to show: a row that comes back takes the same room from the start. The latest. */
const sizes = new Map<string, Size | null>()
const KEEP_SIZES = 300

/** Told when a picture turns out to be none to show: its path is then among the words. */
const noneListeners = new Set<() => void>()
let nones = 0
const onNone = (listener: () => void) => {
  noneListeners.add(listener)
  return () => { noneListeners.delete(listener) }
}

function noteSize(path: string, size: Size | null): void {
  if (size === null && sizes.get(path) !== null) {
    nones++
    queueMicrotask(() => noneListeners.forEach((listener) => listener()))
  }
  sizes.delete(path)
  sizes.set(path, size)
  if (sizes.size > KEEP_SIZES) sizes.delete(sizes.keys().next().value!)
}

async function readPicture(path: string, folder: string): Promise<string | null> {
  try {
    const url = await window.oyakata.sentImage(path, folder)
    if (url) {
      // Decoded before it is shown: it takes its room at once, and one that is damaged is none.
      const image = new Image()
      image.src = url
      await image.decode()
      noteSize(path, { width: image.naturalWidth, height: image.naturalHeight })
      return url
    }
  } catch {
    // Not one to show.
  }
  noteSize(path, null)
  return null
}

const fileName = (path: string): string => path.split(/[\\/]/).pop() || path

// The phone has no way to read them, and another machine's are not read here.
const readHere = (folder: string): boolean => typeof window.oyakata.sentImage === 'function' && !!folder && isHere(folder)

/** Which lines of a text the chat shows as pictures, not as words; one not read yet counts as a picture. */
export function usePictureLines(): PictureLines {
  const { folder } = useContext(ChatLocation)
  const known = useSyncExternalStore(onNone, () => nones)
  return useCallback(
    (text: string) => (readHere(folder) ? picturesByPath(text, folder).filter((picture) => sizes.get(picture.path) !== null).map((picture) => picture.line) : []),
    [folder, known],
  )
}

/** The pictures `text` names by their paths, each `undefined` until it is read, and its words without them. One that cannot be shown stays in the words. */
export function usePicturesByPath(text: string): { pictures: { path: string; url: string | undefined }[]; words: string } {
  const { folder } = useContext(ChatLocation)
  const here = readHere(folder)
  const named = useMemo(() => (here ? picturesByPath(text, folder) : []), [here, text, folder])
  const paths = named.map((picture) => picture.path).join('\n')
  const [read, setRead] = useState<{ paths: string; urls: (string | null)[] } | null>(null)
  useEffect(() => {
    if (!paths) return
    let live = true
    // Shown together: the row changes its height once at the most.
    void Promise.all(paths.split('\n').map((path) => readPicture(path, folder))).then((urls) => {
      if (live) setRead({ paths, urls })
    })
    return () => { live = false }
  }, [paths, folder])
  const urls = read?.paths === paths ? read.urls : null
  const shown = named.flatMap(({ path, line }, i) => {
    const none = urls ? urls[i] === null : sizes.get(path) === null
    return none ? [] : [{ path, line, url: urls?.[i] ?? undefined }]
  })
  return { pictures: shown, words: withoutLines(text, shown.map((picture) => picture.line)) }
}

/** Holds the place of a picture being read, as large as it was the last time. */
function PicturePlace({ path, many }: { path: string; many: boolean }) {
  const size = sizes.get(path)
  // As .chat-images has its pictures: up to 480 px each way, or 200 px high among others; the border is 1 px.
  const scale = size ? (many ? 198 / size.height : Math.min(1, 478 / size.width, 478 / size.height)) : 0
  const width = size ? Math.min(480, size.width * scale + 2) : 200
  const height = size ? size.height * scale + 2 : 200
  return <span className="chat-image-wait" role="img" aria-label={fileName(path)} style={{ width, aspectRatio: `${width} / ${height}` }} />
}

export function SentPictures(props: { images: readonly string[]; byPath?: readonly { path: string; url: string | undefined }[] }) {
  const { images, byPath = [] } = props
  const count = images.length + byPath.length
  if (!count) return null
  return (
    <div className={`chat-images${count > 1 ? ' many' : ''}`}>
      {images.map((src, i) => (
        <ChatImage key={i} src={src} name={t('Pasted image {n}', { n: i + 1 })} />
      ))}
      {byPath.map(({ path, url }, i) => (url ? <ChatImage key={`path:${i}`} src={url} name={fileName(path)} path={path} /> : <PicturePlace key={`path:${i}`} path={path} many={count > 1} />))}
    </div>
  )
}
