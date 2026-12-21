// The pages before and after a changed HTML file, side by side, each drawn as the HTML preview
// draws a file (see main/htmlPreview.ts).

import { useEffect, useRef, useState } from 'react'
import type { BranchFile, ChangeGroup, UncommittedScope } from '@oyakata/core'
import { t } from './i18n'
import type { ChangePreviews, ChangePreviewSide, ChangesComparison } from '../../shared/api'

const close = (pages: ChangePreviews) => {
  for (const side of [pages.before, pages.after]) if (side && side !== 'unavailable') window.oyakata.closeHtmlPreview(side.token)
}

export function HtmlComparison({ folder, group, scope, comparison, file }: { folder: string; group: ChangeGroup; scope?: UncommittedScope; comparison?: ChangesComparison; file: BranchFile }) {
  const [pages, setPages] = useState<ChangePreviews | null>()
  const held = useRef<ChangePreviews | null>(null)
  useEffect(() => () => {
    if (held.current) close(held.current)
    held.current = null
  }, [])
  // Read again when the list is, and drawn anew only when a side changed, so a page keeps its place.
  useEffect(() => {
    let live = true
    const settle = (next: ChangePreviews | 'unchanged' | null) => {
      if (next === 'unchanged') return
      if (!live) {
        if (next) close(next)
        return
      }
      if (held.current) close(held.current)
      held.current = next
      setPages(next)
    }
    void window.oyakata.openChangePreviews(folder, group, file.path, file.oldPath, scope, comparison, held.current?.revision)
      .then(settle, () => settle(null))
    return () => {
      live = false
    }
  }, [folder, group, scope, comparison, file])
  if (!pages) return <p className="changes-note">{pages === undefined ? t('Loading…') : t('This preview could not be opened.')}</p>
  return (
    <div className="change-pages">
      {(['before', 'after'] as const).map((side) => (
        <figure key={side}>
          <figcaption>{side === 'before' ? t('Before') : t('After')}</figcaption>
          <Page side={pages[side]} label={side === 'before' ? t('Before') : t('After')} />
        </figure>
      ))}
    </div>
  )
}

function Page({ side, label }: { side: ChangePreviewSide; label: string }) {
  const holder = useRef<HTMLDivElement>(null)
  const url = side && side !== 'unavailable' ? side.url : undefined
  useEffect(() => {
    if (!url) return
    const view = document.createElement('webview')
    view.setAttribute('partition', 'oyakata-html-preview')
    view.setAttribute('src', url)
    view.setAttribute('aria-label', label)
    holder.current?.appendChild(view)
    return () => view.remove()
  }, [url, label])
  if (side === null) return <p className="changes-note">{t('File absent in this version')}</p>
  if (side === 'unavailable') return <p className="changes-note">{t('Version unavailable')}</p>
  return <div className="change-page" ref={holder} />
}
