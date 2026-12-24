import { Children, cloneElement, isValidElement, useSyncExternalStore, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { editor } from 'monaco-editor/editor/editor.api'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { splitFrontMatter } from '@oyakata/core'
import { NotebookPreview } from './notebookPreview'
import { DocumentFind } from './documentFind'
import { TablePreview } from './tablePreview'
import { cellEdit, csvSeparator } from './tableCells'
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

const CALLOUTS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' } as const

function Quote({ children }: { children?: ReactNode }) {
  const blocks = Children.toArray(children)
  const index = blocks.findIndex(isValidElement)
  const paragraph = blocks[index]
  if (!isValidElement<{ children?: ReactNode }>(paragraph) || paragraph.type !== 'p') return <blockquote>{children}</blockquote>
  const parts = Children.toArray(paragraph.props.children)
  const first = parts[0]
  const marker = typeof first === 'string' ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\n|$)/.exec(first) : null
  if (!marker || typeof first !== 'string') return <blockquote>{children}</blockquote>
  const kind = marker[1] as keyof typeof CALLOUTS
  const title = t(CALLOUTS[kind])
  const rest = first.slice(marker[0].length)
  blocks[index] = rest || parts.length > 1 ? cloneElement(paragraph, {}, rest, ...parts.slice(1)) : ''
  return <aside className="md-callout" data-kind={kind.toLowerCase()} aria-label={title}><strong>{title}</strong>{blocks}</aside>
}

/** A document can contain raw HTML. Render Markdown as React elements and open links only on a click. */
function DocumentMarkdown({ text, path }: { text: string; path: string }) {
  const directory = path.replace(/[\\/][^\\/]+$/, '')
  return <div className="md"><Markdown remarkPlugins={[remarkGfm]} components={{
    blockquote: Quote,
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

/** Text selected within a rendered document, and where the offer to quote it goes (in the window). */
function useSelectionOffer(area: { current: HTMLElement | null }, enabled: boolean): { text: string; top: number; left: number } | null {
  const [found, setFound] = useState<{ text: string; top: number; left: number } | null>(null)
  useEffect(() => {
    if (!enabled) return setFound(null)
    let pressed = false
    const read = () => {
      const selection = window.getSelection()
      const el = area.current
      if (pressed || !el || !selection || selection.isCollapsed || !selection.rangeCount) return setFound(null)
      const range = selection.getRangeAt(0)
      // A selection that starts in the document, and ends in it or only in blank space after it
      // (a triple click ends at the start of the next block), is quoted up to the document's end.
      if (!el.contains(range.startContainer)) return setFound(null)
      const inside = range.cloneRange()
      const whole = document.createRange()
      whole.selectNodeContents(el)
      if (range.compareBoundaryPoints(Range.END_TO_END, whole) > 0) {
        inside.setEnd(whole.endContainer, whole.endOffset)
        // Past the document there may be only blank space; text of something else is not quoted.
        if (selection.toString().replace(/\s+/g, '') !== inside.toString().replace(/\s+/g, '')) return setFound(null)
      }
      const text = inside.toString()
      if (!text.trim()) return setFound(null)
      const rects = Array.from(inside.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
      const last = rects[rects.length - 1] ?? inside.getBoundingClientRect()
      const view = el.getBoundingClientRect()
      // Not while the end of the selection is out of the document's view.
      if (last.bottom < view.top || last.bottom + 30 > view.bottom) return setFound(null)
      setFound({ text, top: last.bottom + 4, left: Math.max(view.left + 8, Math.min(last.right, view.right - 110)) })
    }
    const down = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.quote-selection')) return
      pressed = true
      setFound(null)
    }
    const up = () => { pressed = false; setTimeout(read, 0) }
    const changed = () => { if (!pressed) read() }
    const scrolled = () => read()
    document.addEventListener('mousedown', down, true)
    document.addEventListener('mouseup', up, true)
    document.addEventListener('selectionchange', changed)
    const el = area.current
    el?.addEventListener('scroll', scrolled)
    return () => {
      document.removeEventListener('mousedown', down, true)
      document.removeEventListener('mouseup', up, true)
      document.removeEventListener('selectionchange', changed)
      el?.removeEventListener('scroll', scrolled)
    }
  }, [area, enabled])
  return found
}

/** Gives a cell of the table in `model` a new value, as a step of its own to undo; false when the text is no longer `shown`. */
function editTableCell(model: editor.ITextModel, delimiter: string, row: number, column: number, shown: string, value: string): boolean {
  const change = cellEdit(model.getValue(), shown, delimiter, row, column, value)
  if (!change) return false
  const from = model.getPositionAt(change.start)
  const to = model.getPositionAt(change.end)
  model.pushStackElement()
  model.pushEditOperations([], [{ range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text: change.text }], () => null)
  model.pushStackElement()
  return true
}

export default function DocumentPreview({ model, path, editable, showOutline, findRequest, onCloseFind, onQuote }: {
  model: editor.ITextModel
  path: string
  /** Whether a table's cells may be changed (the file is not one shown to read only). */
  editable: boolean
  showOutline: boolean
  findRequest: number | null
  onCloseFind: () => void
  /** Quotes selected text in the chat; none where there is no chat to quote in. */
  onQuote?: (text: string) => void
}) {
  const subscribe = useCallback((changed: () => void) => {
    const listener = model.onDidChangeContent(changed)
    return () => listener.dispose()
  }, [model])
  const snapshot = useCallback(() => model.getValue(), [model])
  const text = useSyncExternalStore(subscribe, snapshot)
  const notebook = /\.ipynb$/i.test(path)
  const separator = useRef<{ path: string; is: string } | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const quoteOffer = useSelectionOffer(article, !!onQuote)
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
    content = <Diagram code={text} fallback={<pre>{text}</pre>} interactive />
  } else if (/\.[ct]sv$/i.test(path)) {
    // The one it was read with is kept while it still fits, so a change to a cell never turns the table into another.
    const delimiter = /\.tsv$/i.test(path) ? '\t' : csvSeparator(text, separator.current?.path === path ? separator.current.is : ',')
    separator.current = { path, is: delimiter }
    content = <TablePreview text={text} delimiter={delimiter}
      onEditCell={editable ? (row, column, shown, value) => editTableCell(model, delimiter, row, column, shown, value) : undefined} />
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
    if (showOutline && headings.length > 1) {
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
    <>
      {findRequest !== null && <DocumentFind body={body} viewport={article} request={findRequest} revision={text} onClose={onCloseFind} />}
      {quoteOffer && onQuote && (
        <button type="button" className="quote-selection quote-selection-fixed" style={{ top: quoteOffer.top, left: quoteOffer.left }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onQuote(quoteOffer.text)
            window.getSelection()?.removeAllRanges()
          }}>
          {t('Add to chat')}
        </button>
      )}
      <article className={`file-preview ${outline ? 'with-outline' : ''}`} aria-label={t('Preview')} ref={article}>
        {outline}
        {content}
      </article>
    </>
  )
}
