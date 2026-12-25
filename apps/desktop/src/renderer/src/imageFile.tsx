// An image file open in a pane's tab: the picture itself, fitted to the pane (a GIF plays). A press on
// it opens the viewer over the app, to zoom. It is only ever drawn in an <img>, where the scripts of
// an SVG do not run and nothing it names is loaded.

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isHere, parsePlace, type ImageFile, type TextFile } from '@oyakata/core'
import type * as Monaco from 'monaco-editor/editor/editor.api'
import { downloadFar } from './farDownload'
import { SHOW_IMAGE_EVENT, watchFolder, type ShownImage } from './files'
import { t } from './i18n'
import { askForPicture, pictureAsked } from './outsideFiles'

/** Images only shown, never edited. An SVG is text too: the editor shows its picture as a preview. */
const OUTSIDE_PICTURE = /\.(?:png|jpe?g|gif|webp|svg)$/i
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i
/** Whether a file outside the session's folder is shown as a picture (an SVG too), not as text. */
export const isOutsidePicture = (path: string): boolean => OUTSIDE_PICTURE.test(path)
export const isPictureFile = (path: string): boolean => PICTURE.test(path)

export type WhyNotShown = Extract<TextFile, { error: string }>['error'] | 'picture' | 'hidden'

/** Opens a file of this computer in the app the system picks. */
export function OpenElsewhere({ path }: { path: string }) {
  return (
    <button className="mini" onClick={() => void window.oyakata.openFile(path).then((failed) => { if (failed) alert(t(failed)) })}>
      {t('Open in another app')}
    </button>
  )
}

/**
 * Why a file is not shown in its tab, with the way to open it elsewhere when there is one. An image
 * outside the session's folder is shown here once the person asks for it: an agent can have its tab
 * opened, not the picture shown. That lasts while the tab is open, and is never saved.
 * `onShowText`: the same for a text file, shown by the editor.
 */
export function FileNotShown({ path, why: first, onShowText }: { path: string; why: WhyNotShown; onShowText?: () => void }) {
  const [asked, setAsked] = useState<{ url: string } | { why: WhyNotShown } | null>(null)
  const shown = useRef(true)
  const showHere = async () => {
    const got: ImageFile = await window.oyakata.readOutsideImage(path).catch(() => ({ error: 'unreadable' }))
    if (!shown.current) return
    if ('error' in got) return setAsked({ why: got.error === 'unreadable' ? 'picture' : got.error })
    askForPicture(path)
    setAsked({ url: got.url ?? '' })
  }
  const again = first === 'outside' && pictureAsked(path)
  useEffect(() => {
    shown.current = true
    if (again) void showHere()
    return () => { shown.current = false }
    // Once, as the tab is shown again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const why = asked && 'why' in asked ? asked.why : first
  const offered = why === 'outside' && isHere(path) && (!!onShowText || isOutsidePicture(path))
  const machine = parsePlace(path)?.machine?.name ?? ''
  if (asked && 'url' in asked) return <Picture path={path} url={asked.url} />
  if (again && !asked) return <p className="changes-none">{t('Loading…')}</p>
  return (
    <div className="file-not-shown">
      <p className="changes-none">{why === 'binary' && /\.(docx|xlsx)$/i.test(path) ? t('This file format cannot be previewed here.')
        : why === 'binary' ? t('This file is not text.')
        : why === 'encoding' ? t('This file is not UTF-8 text. It is not opened here, so that saving cannot damage it.')
        : why === 'apart' ? t('Not connected to {machine}. Open or restart a session there to connect.', { machine })
        : why === 'large' ? t('This file is too large to open here.')
        : offered ? t('This file is outside the session’s folder.')
        : why === 'outside' ? t('This file is outside the session’s folder, so it cannot be opened here.')
        : why === 'hidden' ? t('This file may hold passwords or keys, so it is not shown here.')
        : why === 'picture' ? t('This image cannot be shown.')
        : t('This file cannot be read.')}</p>
      {offered && (
        <button className="mini" onClick={() => (onShowText ? onShowText() : void showHere())}>
          {t('Show here')}
        </button>
      )}
      {why !== 'unreadable' && isHere(path) && <OpenElsewhere path={path} />}
      {machine && ['binary', 'encoding', 'large', 'picture'].includes(why) && <button className="mini" onClick={() => void downloadFar(path)}>{t('Download…')}</button>}
    </div>
  )
}

function Picture({ path, url, onSize }: { path: string; url: string; onSize?: (size: string) => void }) {
  // The address that failed, so another one is tried again.
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === url) return <FileNotShown path={path} why="picture" />
  const name = path.split(/[\\/]/).pop() || path
  return (
    <div className="image-file">
      <button title={t('Zoom in')} onClick={() => window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE_EVENT, { detail: { path, url } }))}>
        <img src={url} alt={name} draggable={false} onError={() => setFailed(url)}
          onLoad={(e) => onSize?.(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
      </button>
    </div>
  )
}

/** The picture of an SVG open in the editor, as its text is now. */
export function SvgPreview({ model, path }: { model: Monaco.editor.ITextModel; path: string }) {
  const [text, setText] = useState(() => model.getValue())
  useEffect(() => {
    const watch = model.onDidChangeContent(() => setText(model.getValue()))
    return () => watch.dispose()
  }, [model])
  return <Picture path={path} url={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`} />
}

export function ImageFileTab({ path, folder, tools }: { path: string; folder: string | null; tools: HTMLElement | null }) {
  const [shown, setShown] = useState<{ url: string } | { why: WhyNotShown } | null>(null)
  const [size, setSize] = useState('')
  useEffect(() => {
    let live = true
    let known: number | undefined
    let reading = false
    let again = false
    const read = async (): Promise<void> => {
      if (reading) { again = true; return }
      reading = true
      const got: ImageFile = await window.oyakata.readImageFile(path, known).catch(() => ({ error: 'unreadable' }))
      reading = false
      if (!live) return
      if ('error' in got) {
        known = undefined
        setShown({ why: got.error })
      } else if (got.url) {
        known = got.mtimeMs
        setShown({ url: got.url })
      }
      if (again) { again = false; void read() }
    }
    void read()
    // One made again (by an agent, say) shows as it is now. On another machine the whole picture
    // would be sent over at every change in the folder: there it is read as the tab is shown.
    const stop = folder && isHere(path) ? watchFolder(folder, () => void read()) : undefined
    return () => { live = false; stop?.() }
  }, [path, folder])
  return (
    <div className="file-editor">
      {shown && 'url' in shown && size && tools && createPortal(<span className="image-file-size">{size}</span>, tools)}
      {!shown ? <p className="changes-none">{t('Loading…')}</p>
        : 'why' in shown ? <FileNotShown path={path} why={shown.why} />
        : <Picture path={path} url={shown.url} onSize={setSize} />}
    </div>
  )
}
