// An image the chat names, shown over the app (see openFile in files.ts): fitted to the
// window, or at its own size when clicked. Esc or a click outside closes it; the image can
// also be opened in the program the system picks.

import { useEffect, useState } from 'react'
import { SHOW_IMAGE_EVENT, type ShownImage } from './files'
import { t } from './i18n'

export function ImageViewer() {
  const [image, setImage] = useState<ShownImage | null>(null)
  const [actual, setActual] = useState(false)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const onShow = (e: Event) => {
      setImage((e as CustomEvent<ShownImage>).detail)
      setActual(false)
      setSize(null)
    }
    window.addEventListener(SHOW_IMAGE_EVENT, onShow)
    return () => window.removeEventListener(SHOW_IMAGE_EVENT, onShow)
  }, [])
  useEffect(() => {
    if (!image) return
    // Taken first: Esc closes the image and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      e.stopPropagation()
      setImage(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [image])
  if (!image) return null
  const name = image.path.split(/[\\/]/).pop() || image.path
  return (
    <div className="image-viewer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setImage(null)}>
      <section className="image-viewer" role="dialog" aria-modal="true" aria-label={name}>
        <header className="image-viewer-head">
          <span className="image-viewer-name" title={image.path}>
            {name}
          </span>
          {size && (
            <span className="image-viewer-size">
              {size.w} × {size.h}
            </span>
          )}
          <button className="mini" onClick={() => setActual((a) => !a)}>
            {actual ? t('Fit to window') : t('Actual size')}
          </button>
          <button
            className="mini"
            onClick={() => {
              void window.oyakata.openFile(image.path, image.cwd)
              setImage(null)
            }}
          >
            {t('Open in another app')}
          </button>
          <button className="mini" aria-label={t('Close')} onClick={() => setImage(null)}>
            ×
          </button>
        </header>
        <div className={`image-viewer-body ${actual ? 'actual' : ''}`}>
          <img
            src={image.url}
            alt={name}
            title={actual ? t('Click to fit the window') : t('Click for the actual size')}
            onClick={() => setActual((a) => !a)}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          />
        </div>
      </section>
    </div>
  )
}
