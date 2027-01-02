import { Children, cloneElement, isValidElement, useSyncExternalStore, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { editor } from 'monaco-editor/editor/editor.api'
import Markdown, { type Components } from 'react-markdown'
import { breakTags, githubMarkdown } from '../../shared/markdownFlavor'
import { splitFrontMatter, type DocumentBlock } from '@oyakata/core'
import { DocumentWithNotes, NOTED, NotedCode, readBlocks, wordsInRange, type DocumentNotes } from './documentNotes'
import { NotebookPreview } from './notebookPreview'
import { DocumentFind } from './documentFind'
import { TablePreview } from './tablePreview'
import { cellEdit, cellEditOnDisk, csvSeparator } from './tableCells'
import { keepOnDisk, onDisk } from './lineBreaksOnDisk'
import { Diagram } from './diagram'
import { t } from './i18n'
import { openFile } from './files'
import { useKeptScroll } from './keptScroll'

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
  if (!isValidElement<{ children?: ReactNode }>(paragraph) || paragraph.type !== NOTED.p) return <blockquote>{children}</blockquote>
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

/** How the parts of the document at `path` are drawn. */
function drawnParts(path: string): Components {
  const directory = path.replace(/[\\/][^\\/]+$/, '')
  return {
    ...NOTED,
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
    pre: ({ node, children }) => {
      const code = isValidElement<{ className?: string; children?: unknown }>(children) ? children : null
      const source = typeof code?.props.children === 'string' ? code.props.children.replace(/\n$/, '') : ''
      return <NotedCode node={node}>{/language-mermaid\b/.test(code?.props.className ?? '') && source ? <Diagram code={source} fallback={<pre>{children}</pre>} /> : <pre>{children}</pre>}</NotedCode>
    },
    img: ({ alt, src }) => typeof src === 'string' ? <DocumentImage key={src} path={path} src={src} alt={alt ?? ''} /> : null,
  }
}

/**
 * A document can contain raw HTML. Render Markdown as React elements and open links only on a
 * click. It is drawn once for a text, with the blocks notes can be left on read as it is.
 */
function useDocumentMarkdown(text: string | null, path: string): { drawn: ReactNode; blocks: readonly DocumentBlock[] } {
  const components = useMemo(() => drawnParts(path), [path])
  return useMemo(() => {
    const blocks: DocumentBlock[] = []
    if (text === null) return { drawn: null, blocks }
    const { front, body } = splitFrontMatter(text)
    const linesBefore = front === null ? 0 : text.split('\n').length - body.split('\n').length
    // Called, not mounted: it uses no hooks, and the blocks are there once it returns.
    const drawn = Markdown({ children: body, components, remarkPlugins: [githubMarkdown, breakTags], rehypePlugins: [readBlocks(blocks, linesBefore)] })
    return { drawn: <div className="md">{drawn}</div>, blocks }
  }, [text, components])
}

/** Text selected within a rendered document, and where the offer to quote it goes in what scrolls. */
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
      if (!el.contains(range.startContainer) || range.startContainer.parentElement?.closest('.diff-notes')) return setFound(null)
      const inside = range.cloneRange()
      const whole = document.createRange()
      whole.selectNodeContents(el)
      if (range.compareBoundaryPoints(Range.END_TO_END, whole) > 0) {
        inside.setEnd(whole.endContainer, whole.endOffset)
        // Past the document there may be only blank space; text of something else is not quoted.
        if (selection.toString().replace(/\s+/g, '') !== wordsInRange(inside).replace(/\s+/g, '')) return setFound(null)
      }
      const text = wordsInRange(inside)
      if (!text.trim()) return setFound(null)
      const rects = Array.from(inside.getClientRects()).filter((r) => r.width > 0 || r.height > 0)
      const last = rects[rects.length - 1] ?? inside.getBoundingClientRect()
      const view = el.getBoundingClientRect()
      // Not while the end of the selection is out of the document's view.
      if (last.bottom < view.top || last.bottom + 30 > view.bottom) return setFound(null)
      // In the document's own scrolled content, so that the offer scrolls with the text in the same frame.
      const top = last.bottom + 4 - view.top + el.scrollTop
      const left = Math.max(view.left + 8, Math.min(last.right, view.right - 110)) - view.left + el.scrollLeft
      setFound((now) => (now && now.text === text && Math.abs(now.top - top) < 1 && Math.abs(now.left - left) < 1 ? now : { text, top, left }))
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
  const kept = onDisk(model)
  const from = model.getPositionAt(change.start)
  const to = model.getPositionAt(change.end)
  model.pushStackElement()
  model.pushEditOperations([], [{ range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text: change.text }], () => null)
  model.pushStackElement()
  // The model holds one kind of line break: where the file has more, the same cell is changed in the file's own text.
  const next = kept === undefined ? null : cellEditOnDisk(kept, delimiter, row, column, value, model.getEOL())
  if (next !== null && next.replace(/\r\n|\r|\n/g, model.getEOL()) === model.getValue()) keepOnDisk(model, next)
  return true
}

export default function DocumentPreview({ model, path, editable, showOutline, findRequest, onCloseFind, onQuote, notes }: {
  model: editor.ITextModel
  path: string
  /** Whether a table's cells may be changed (the file is not one shown to read only). */
  editable: boolean
  showOutline: boolean
  findRequest: number | null
  onCloseFind: () => void
  /** Quotes selected text in the chat; none where there is no chat to quote in. */
  onQuote?: (text: string) => void
  /** Notes on the document for an agent; none for a file outside every session's folder. */
  notes?: DocumentNotes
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
  useKeptScroll(article, `preview\0${path}`)
  const quoteOffer = useSelectionOffer(article, !!onQuote)
  const [headings, setHeadings] = useState<{ level: number; text: string }[]>([])
  // Read from what is drawn, so that every kind of heading is found (and in the order it is shown).
  useEffect(() => {
    const found = [...(body.current?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? [])].map((h) => ({ level: Number(h.tagName[1]), text: h.textContent ?? '' }))
    setHeadings((now) => (JSON.stringify(now) === JSON.stringify(found) ? now : found))
  }, [text])
  const tooLarge = text.length > (notebook ? 4 * 1024 * 1024 : 256 * 1024)
  const markdown = !tooLarge && !/\.(?:ipynb|mmd|mermaid|[ct]sv)$/i.test(path)
  const { drawn, blocks } = useDocumentMarkdown(markdown ? text : null, path)
  let content
  let outline: ReactNode = null
  /** Puts the page with its notes in what is `around` it, and the bar that sends them above that. */
  let withNotes: ((around: (page: ReactNode) => ReactNode) => ReactNode) | null = null
  if (tooLarge) {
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
    const { front } = splitFrontMatter(text)
    const page = (gone: ReactNode, document: ReactNode) => (
      <div className="md-body" ref={body}>
        {gone}
        {front?.trim() ? (
          <details className="front-matter" open>
            <summary>{t('Front matter')}</summary>
            <pre>{front}</pre>
          </details>
        ) : null}
        {document}
      </div>
    )
    content = page(null, drawn)
    if (notes) withNotes = (around) => (
      <DocumentWithNotes path={path} notes={notes} blocks={blocks} bar={(bar, gone, document) => <>{bar}{around(page(gone, document))}</>}>{drawn}</DocumentWithNotes>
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
  const around = (page: ReactNode) => (
    <article className={`file-preview ${outline ? 'with-outline' : ''}`} aria-label={t('Preview')} ref={article}>
      {outline}
      {page}
    </article>
  )
  return (
    <>
      {findRequest !== null && <DocumentFind body={body} viewport={article} request={findRequest} revision={text} onClose={onCloseFind} />}
      {quoteOffer && onQuote && article.current && createPortal(
        <button type="button" className="quote-selection quote-selection-placed" style={{ top: quoteOffer.top, left: quoteOffer.left }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onQuote(quoteOffer.text)
            window.getSelection()?.removeAllRanges()
          }}>
          {t('Add to chat')}
        </button>,
        article.current,
      )}
      {withNotes ? withNotes(around) : around(content)}
    </>
  )
}
