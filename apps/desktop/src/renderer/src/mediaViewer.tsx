import { useEffect, useRef, useState } from 'react'
import { SHOW_MEDIA_EVENT, type ShownMedia } from './files'
import { t } from './i18n'
import { annotateVideoFrame } from './videoFrame'

export function MediaViewer() {
  const [media, setMedia] = useState<ShownMedia | null>(null)
  useEffect(() => {
    const show = (event: Event) => setMedia((event as CustomEvent<ShownMedia>).detail)
    window.addEventListener(SHOW_MEDIA_EVENT, show)
    return () => window.removeEventListener(SHOW_MEDIA_EVENT, show)
  }, [])
  return media && <Player key={JSON.stringify([media.cwd, media.path])} media={media} close={() => setMedia(null)} />
}

function Player({ media, close }: { media: ShownMedia; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const player = useRef<HTMLVideoElement>(null)
  const [paused, setPaused] = useState(true)
  // The chat the file was opened from, which a marked frame can be sent to.
  const opener = useRef<{ sessionId?: string }>({ sessionId: document.activeElement?.closest<HTMLElement>('.chat')?.dataset.sessionId })
  const name = media.path.split(/[\\/]/).pop() || media.path
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    let disposed = false
    let address: string | null = null
    void window.oyakata.openMedia(media.path, media.cwd).catch(() => null).then((result) => {
      address = result
      if (disposed) {
        if (result) window.oyakata.closeMedia(result)
      } else if (result) setUrl(result)
      else setFailed(true)
    })
    return () => {
      disposed = true
      element.close()
      if (address) window.oyakata.closeMedia(address)
    }
  }, [media.cwd, media.path])
  const Control = media.type.startsWith('audio/') ? 'audio' : 'video'
  return (
    <dialog ref={dialog} className="media-viewer image-viewer-backdrop" aria-label={name}
      onCancel={(e) => { e.preventDefault(); close() }}>
      <section className="image-viewer" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
        <button type="button" className="image-viewer-close" autoFocus aria-label={t('Close')} onClick={close}>×</button>
        <div className="media-viewer-body" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
          {failed ? <p role="alert">{t('This file could not be played.')}</p> :
            url && <Control ref={player as never} controls preload="metadata" crossOrigin="anonymous" src={url} aria-label={name} onError={() => setFailed(true)}
              onPlay={() => setPaused(false)} onPause={() => setPaused(true)} />}
        </div>
        <footer className="image-viewer-foot">
          <span className="image-viewer-name" title={media.path}>{name}</span>
          <span className="image-viewer-tools">
            {Control === 'video' && opener.current.sessionId && (
              <button disabled={!paused || !url} title={paused ? t('Mark this frame and send it to the chat') : t('Pause the video to mark a frame')}
                onClick={() => { const video = player.current; if (video && annotateVideoFrame(video, media.path, media.cwd, opener.current.sessionId)) close() }}>{t('Annotate')}</button>
            )}
            <button onClick={() => { void window.oyakata.openFile(media.path, media.cwd); close() }}>{t('Open in another app')}</button>
          </span>
        </footer>
      </section>
    </dialog>
  )
}
