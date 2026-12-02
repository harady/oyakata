import { isValidElement, useSyncExternalStore, useCallback, useEffect, useRef, useState } from 'react'
import type { editor } from 'monaco-editor/editor/editor.api'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { splitFrontMatter } from '@oyakata/core'
import { NotebookPreview } from './notebookPreview'
import { TablePreview } from './tablePreview'
import { Diagram } from './diagram'
import { t } from './i18n'
import { openFile } from './files'

function DocumentImage({ path, src, alt }: { path: string; src: string; alt: string }) {
  const holder = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      let ref: string
      try { ref = decodeURIComponent(src.split(/[?#]/, 1)[0]!) } catch { return }
      void window.oyakata.documentImage(path, ref).then((value) => { if (live) setUrl(value) })
    })
    if (holder.current) observer.observe(holder.current)
    return () => { live = false; observer.disconnect() }
  }, [path, src])
  return <span ref={holder} className="document-image">{url ? <img src={url} alt={alt} /> : alt}</span>
}

/** A document can contain raw HTML. Render Markdown as React elements and open links only on a click. */
function DocumentMarkdown({ text, path }: { text: string; path: string }) {
  const directory = path.replace(/[\\/][^\\/]+$/, '')
  return <div className="md"><Markdown remarkPlugins={[remarkGfm]} components={{
    a: ({ href, children }) => {
      if (!href) return <>{children}</>
      if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>
      if (/^[a-z]+:|^[\\/#]/i.test(href)) return <>{children}</>
      return <a href={href} onClick={(e) => {
        e.preventDefault()
        try { void openFile(decodeURIComponent(href.split('#')[0]!), directory) } catch { /* Malformed link. */ }
      }}>{children}</a>
    },
    // A ```mermaid block is drawn as the diagram; its text stays when it cannot be drawn.
    pre: ({ children }) => {
      const code = isValidElement<{ className?: string; children?: unknown }>(children) ? children : null
      const source = typeof code?.props.children === 'string' ? code.props.children.replace(/\n$/, '') : ''
      return /language-mermaid\b/.test(code?.props.className ?? '') && source ? <Diagram code={source} fallback={<pre>{children}</pre>} /> : <pre>{children}</pre>
    },
    img: ({ alt, src }) => typeof src === 'string' ? <DocumentImage key={src} path={path} src={src} alt={alt ?? ''} /> : null,
  }}>{text}</Markdown></div>
}

export default function DocumentPreview({ model, path }: { model: editor.ITextModel; path: string }) {
  const subscribe = useCallback((changed: () => void) => {
    const listener = model.onDidChangeContent(changed)
    return () => listener.dispose()
  }, [model])
  const snapshot = useCallback(() => model.getValue(), [model])
  const text = useSyncExternalStore(subscribe, snapshot)
  const notebook = /\.ipynb$/i.test(path)
  const body = useRef<HTMLDivElement>(null)
  const [headings, setHeadings] = useState<{ level: number; text: string }[]>([])
  // Read from what is drawn, so that every kind of heading is found (and in the order it is shown).
  useEffect(() => {
    const found = [...(body.current?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? [])].map((h) => ({ level: Number(h.tagName[1]), text: h.textContent ?? '' }))
    setHeadings((now) => (JSON.stringify(now) === JSON.stringify(found) ? now : found))
  }, [text])
  let content
  let outline = null
  if (text.length > (notebook ? 4 * 1024 * 1024 : 256 * 1024)) {
    content = <p>{t('This document is too large to preview. Open the source to read it.')}</p>
  } else if (notebook) {
    content = <NotebookPreview text={text} />
  } else if (/\.(?:mmd|mermaid)$/i.test(path)) {
    content = <Diagram code={text} fallback={<pre>{text}</pre>} />
  } else if (/\.[ct]sv$/i.test(path)) {
    content = <TablePreview text={text} tabs={/\.tsv$/i.test(path)} />
  } else {
    const { front, body: bodyText } = splitFrontMatter(text)
    content = (
      <div className="md-body" ref={body}>
        {front?.trim() ? (
          <details className="front-matter" open>
            <summary>{t('Front matter')}</summary>
            <pre>{front}</pre>
          </details>
        ) : null}
        <DocumentMarkdown text={bodyText} path={path} />
      </div>
    )
    if (headings.length > 1) {
      const lowest = Math.min(...headings.map((h) => h.level))
      outline = (
        <nav className="md-outline" aria-label={t('Contents')}>
          {headings.map((h, i) => (
            <button key={i} className="md-outline-item" style={{ paddingLeft: 8 + (h.level - lowest) * 12 }} onClick={() => body.current?.querySelectorAll('h1, h2, h3, h4, h5, h6')[i]?.scrollIntoView({ block: 'start' })}>
              {h.text}
            </button>
          ))}
        </nav>
      )
    }
  }
  return (
    <article className={`file-preview ${outline ? 'with-outline' : ''}`} aria-label={t('Preview')}>
      {outline}
      {content}
    </article>
  )
}
