// How the chat draws a message's text: Markdown with tables, code blocks with a copy button,
// diagrams, and the file paths and links in it, which open as the app opens files and pages.
import { createContext, Fragment, isValidElement, memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown'
import { breakTags, githubMarkdown } from '../../shared/markdownFlavor'
import { texMarks } from '../../shared/texMarks'
import remarkMath from 'remark-math'
import { remarkLineBreaks } from './remarkLineBreaks'
import { remarkWebAddresses } from './remarkWebAddresses'
import { mayNameWindowsPath, remarkWindowsPaths } from './remarkWindowsPaths'
import { appLinkScheme, shownAppLink } from '../../shared/appLinks'
import { askAppLink } from './appLinkDialog'
import { askLinkPlace } from './linkPlaceDialog'
import { shownLinkAddress } from './linkAddress'
import { fileLinkPosition, fileLinkTarget, isDrivePath, isNetworkPath, pathPieces, type FileLinkPosition, type TextPiece } from '@oyakata/core'
import { chatTerminal, LINK_MENU_EVENT, type TerminalLink } from './chatTerminal'
import { ChatLocation } from './chatContexts'
import { clipboardCode, SAFE_IMAGE } from './chatFormat'
import { Diagram } from './diagram'
import { Formula, looksLikeMath } from './math'
import { fileExists, openFile, showChatImage } from './files'
import { t } from './i18n'
import { annotateVideoFrame, useFrameReady } from './videoFrame'
import { isPicturePath, isVideoPath, picturePath, videoPath } from './videoPath'
import { useForAWhile } from './forAWhile'
import { streamingBlocks } from './streamingBlocks'

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5l3 3 7-7" />
    </svg>
  )
}

/** Copies text on explicit request and shows brief confirmation. */
export function CopyTextButton(props: { label: string; read: () => string }) {
  const [copied, showCopied] = useForAWhile<true>(1500)
  const copy = () => {
    const text = props.read()
    if (!text) return
    window.oyakata.copyText(text)
    showCopied(true)
  }
  const label = t(copied ? 'Copied' : props.label)
  return (
    <button type="button" className={`code-copy${copied ? ' copied' : ''}`} onClick={copy} aria-label={label} title={label}>
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  )
}

/** A fenced code block: its language and a copy button above it, or the button on hover without a language. */
function CodeBlock(props: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(props.children) ? props.children : null
  const text = typeof code?.props.children === 'string' ? code.props.children.replace(/\n$/, '') : ''
  const language = /language-([\w+#.-]+)/.exec(code?.props.className ?? '')?.[1]
  // A formula on lines of its own ($$ … $$) is typeset, not shown as code.
  if (language === 'math' && text) return <Formula tex={text} display source={`$$\n${text}\n$$`} />
  return (
    <div className={`code-block${language ? '' : ' bare'}`}>
      {language ? (
        <div className="code-head">
          <span className="code-lang">{language}</span>
          {text && <CopyTextButton label="Copy code" read={() => clipboardCode(text)} />}
        </div>
      ) : (
        text && (
          <div className="code-float">
            <CopyTextButton label="Copy code" read={() => clipboardCode(text)} />
          </div>
        )
      )}
      {/* A diagram's code is drawn as the diagram; the copy button above still copies the code. */}
      {language === 'mermaid' && text ? <Diagram code={text} fallback={<pre>{props.children}</pre>} /> : <pre>{props.children}</pre>}
    </div>
  )
}

/** The line a path was written with, as kept on its element. */
const writtenPosition = (kept: unknown): FileLinkPosition | undefined => (typeof kept === 'string' ? (JSON.parse(kept) as FileLinkPosition) : undefined)

/** A Markdown tree node, as far as the file-path pass reads it. */
interface MdNode {
  type: string
  value?: string
  children?: MdNode[]
  data?: { hName?: string; hProperties?: Record<string, unknown>; hChildren?: unknown[] }
}

/**
 * Marks the file paths a reply names, in its words and in inline code that holds a path and
 * nothing else, so they can be opened. Code blocks and links are left as they are.
 */
function remarkFilePaths() {
  const lineOf = (p: TextPiece) => (p.position ? { dataPosition: JSON.stringify(p.position) } : {})
  const visit = (node: MdNode): void => {
    if (node.type === 'code' || node.type === 'link' || node.type === 'linkReference' || !node.children) return
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type === 'inlineCode') {
        const [only, ...rest] = pathPieces(child.value ?? '')
        if (only?.path && !rest.length) child.data = { ...child.data, hProperties: { ...child.data?.hProperties, dataPath: only.path, ...lineOf(only) } }
        return [child]
      }
      if (child.type !== 'text') {
        visit(child)
        return [child]
      }
      const pieces = pathPieces(child.value ?? '')
      if (!pieces.some((p) => p.path)) return [child]
      return pieces.map((p) =>
        p.path
          ? { type: 'filePath', data: { hName: 'span', hProperties: { dataPath: p.path, ...lineOf(p), ...(p.others ? { dataOthers: JSON.stringify(p.others) } : {}) }, hChildren: [{ type: 'text', value: p.text }] } }
          : { type: 'text', value: p.text },
      )
    })
  }
  return (tree: MdNode) => visit(tree)
}

/** The name of an image a Grok Build reply gives as `images/<name>` (it saves what it makes there, under its conversation), else null. */
const grokImageName = (path: string): string | null => /^(?:\.\/)?images\/([\w.-]+\.(?:png|jpe?g|gif|webp))$/i.exec(path)?.[1] ?? null

/** Words that can be read as more than one path (see TextPiece.others): the first on disk is the link, the rest stay words. */
function PathReadings({ text, path, others }: { text: string; path: string; others: NonNullable<TextPiece['others']> }) {
  const { folder } = useContext(ChatLocation)
  const [chosen, setChosen] = useState<{ start: number; end: number; path: string } | null>(null)
  const tried = JSON.stringify(others)
  useEffect(() => {
    let live = true
    setChosen(null)
    const readings = [{ start: 0, end: text.length, path }, ...(JSON.parse(tried) as typeof others)].filter((r) => !isNetworkPath(r.path))
    void Promise.all(readings.map((r) => fileExists(r.path, folder))).then((there) => {
      if (live) setChosen(readings[there.indexOf(true)] ?? null)
    })
    return () => {
      live = false
    }
  }, [text, path, tried, folder])
  if (!chosen) return <>{text}</>
  return <>{text.slice(0, chosen.start)}<FilePath path={chosen.path}>{text.slice(chosen.start, chosen.end)}</FilePath>{text.slice(chosen.end)}</>
}

/**
 * A file path in a reply. Once it is found on disk (from the session's folder when it is
 * relative), a click opens it the way the app opens files; until then, or when it is not
 * there, it stays plain text.
 */
/** A small picture of an image a reply names, shown while the mouse rests on its path. */
function ImagePeekCard(props: { peek: { url: string; width: number; height: number; bytes: number }; at: DOMRect }) {
  const { peek, at } = props
  const size = peek.bytes < 1024 ? `${peek.bytes} B` : peek.bytes < 1024 * 1024 ? `${Math.round(peek.bytes / 1024)} KB` : `${(peek.bytes / 1024 / 1024).toFixed(1)} MB`
  const below = at.top < 260
  return createPortal(
    <div className="image-peek" role="img" aria-label={`${peek.width} × ${peek.height}`} style={{ left: Math.max(8, Math.min(at.left, window.innerWidth - 220)), ...(below ? { top: at.bottom + 6 } : { bottom: window.innerHeight - at.top + 6 }) }}>
      <img src={peek.url} alt="" />
      <span>{peek.width} × {peek.height} · {size}</span>
    </div>,
    document.body,
  )
}

const PEEKABLE_IMAGE = /\.(png|jpe?g)$/i

function FilePath(props: { path: string; children: ReactNode; code?: boolean; position?: FileLinkPosition }) {
  const { folder, origin, grokConversation } = useContext(ChatLocation)
  const [there, setThere] = useState(false)
  // An image a Grok Build reply names, which that conversation holds (see grokImageName).
  const [grokImage, setGrokImage] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const [peek, setPeek] = useState<{ peek: { url: string; width: number; height: number; bytes: number }; at: DOMRect } | null>(null)
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const peekLive = useRef(0)
  const stopPeek = () => {
    clearTimeout(peekTimer.current)
    peekLive.current++
    setPeek(null)
  }
  useEffect(() => () => clearTimeout(peekTimer.current), [])
  // A reply that goes on streaming can change the path under the card; a scroll moves the path away from it.
  useEffect(stopPeek, [props.path, folder])
  useEffect(() => {
    if (!peek) return
    window.addEventListener('scroll', stopPeek, true)
    return () => window.removeEventListener('scroll', stopPeek, true)
  }, [peek])
  useEffect(() => {
    // Another computer's files are never looked at (the main process refuses them too).
    if (isNetworkPath(props.path)) return
    let live = true
    void fileExists(props.path, folder).then(async (found) => {
      if (!live) return
      setThere(found)
      const name = found ? null : grokImageName(props.path)
      if (name && grokConversation) {
        const url = await window.oyakata.grokImageNamed(grokConversation, name).catch(() => null)
        if (live) setGrokImage(url)
      }
    })
    return () => {
      live = false
    }
  }, [props.path, folder, grokConversation])
  const content = props.code ? <code>{props.children}</code> : props.children
  if (!there && !grokImage) return <>{content}</>
  return (
    <>
      <button
        type="button"
        className="file-link"
        // The paths in a reply are for the mouse; Tab keeps to the box and the cards.
        tabIndex={-1}
        title={t('Open {path}', { path: props.path })}
        onClick={(e) => {
          // A double click selects a word (to quote it); it opens nothing, and never twice.
          if (e.detail > 1) return
          if (grokImage) return showChatImage(grokImage, props.path, e.currentTarget)
          void openFile(props.path, folder, origin, props.position).then((why) => setProblem(why ? t(why) : ''))
        }}
        onContextMenu={(e) => { stopPeek(); showPathMenu(e, props.path, folder, props.position) }}
        // Resting on the path of an image shows it small; only while the mouse stays, nothing in the layout.
        onMouseEnter={PEEKABLE_IMAGE.test(props.path) && folder ? (e) => {
          const el = e.currentTarget
          const mine = ++peekLive.current
          clearTimeout(peekTimer.current)
          peekTimer.current = setTimeout(() => {
            void window.oyakata.imagePeek(props.path, folder).catch(() => null).then((found) => {
              if (found && peekLive.current === mine && el.isConnected) setPeek({ peek: found, at: el.getBoundingClientRect() })
            })
          }, 350)
        } : undefined}
        onMouseLeave={stopPeek}
        onClickCapture={stopPeek}
      >
        {content}
      </button>
      {peek && <ImagePeekCard peek={peek.peek} at={peek.at} />}
      {problem && <span className="file-link-problem"> ({problem})</span>}
    </>
  )
}

/**
 * Right-click on a file the chat names (a path in a reply, a tool's file, a changed file): open
 * it, open it in the editor, show it in its folder, or copy its path, as for a path in a terminal.
 */
export function showPathMenu(e: React.MouseEvent, path: string, folder: string, position?: FileLinkPosition): void {
  showLinkMenu(e, { kind: 'file', target: path, sessionId: '', cwd: folder || undefined, position })
}

function showLinkMenu(e: React.MouseEvent, link: TerminalLink): void {
  e.preventDefault()
  e.stopPropagation()
  window.dispatchEvent(new CustomEvent(LINK_MENU_EVENT, { detail: { link, x: e.clientX, y: e.clientY, fromChat: true } }))
}

/** Keeps a link to a Windows drive (`C:\…`), which the default check takes for a scheme. */
function chatUrl(url: string, key?: string): string {
  // A video or picture the agent made, named as a file address: kept as written and read once, where it is drawn (see videoPath); only an image's address, a link's is dropped as any other.
  const shown = key === 'src' && (isVideoPath(url) || isPicturePath(url))
  if (shown && /^file:\/\//i.test(url)) return url
  // A link's backslashes are encoded by now, and those of what is shown.
  if (/^[a-z]:%5c/i.test(url) && (key === 'href' || shown)) return url
  if (key === 'href' && appLinkScheme(url)) return url
  return isDrivePath(url) ? url : defaultUrlTransform(url)
}

/**
 * A video the agent made, written in its reply as an image with the path of a file on this computer.
 * It plays where it is: a first frame and the player's controls, never by itself, and nothing is read
 * until it comes into view. Right-click offers the file's path and folder, as for a path in a reply.
 */
function ChatVideo({ path, alt }: { path: string; alt: string }) {
  const { folder, origin } = useContext(ChatLocation)
  const box = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [url, setUrl] = useState('')
  // The phone has no player for a file on the computer: it shows the description alone.
  const [failed, setFailed] = useState(isNetworkPath(path) || typeof window.oyakata.openMedia !== 'function')
  const player = useRef<HTMLVideoElement>(null)
  const ready = useFrameReady(player, url)
  const name = path.split(/[\\/]/).pop() || path
  useEffect(() => {
    const element = box.current
    if (near || !element) return
    const watcher = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true) }, { rootMargin: '200px' })
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [near])
  useEffect(() => {
    if (!near || failed) return
    let disposed = false
    let address: string | null = null
    void window.oyakata.openMedia(path, folder).catch(() => null).then((result) => {
      address = result
      if (disposed) {
        if (result) window.oyakata.closeMedia(result)
      } else if (result) setUrl(result)
      else setFailed(true)
    })
    return () => {
      disposed = true
      if (address) window.oyakata.closeMedia(address)
    }
  }, [near, failed, path, folder])
  return (
    <span ref={box} className="chat-video" onContextMenu={(e) => showPathMenu(e, path, folder)}>
      {failed ? <span className="chat-video-failed">{alt || name}{typeof window.oyakata.openMedia === 'function' && <> · {t('This file could not be played.')}</>}</span>
        : url ? <>
          <video ref={player} controls preload="metadata" crossOrigin="anonymous" src={url} aria-label={alt || name} onError={() => setFailed(true)}
            // The first frame stands in for the picture before it is played.
            onLoadedMetadata={(e) => { if (e.currentTarget.currentTime === 0) e.currentTarget.currentTime = 0.001 }} />
          <button type="button" className="chat-video-mark" disabled={!ready} title={ready ? t('Mark this frame and send it to the chat') : t('Pause the video to mark a frame')}
            onClick={() => { if (player.current) annotateVideoFrame(player.current, path, folder, origin?.sessionId) }}>{t('Annotate')}</button>
        </>
        : <span className="chat-video-wait" role="img" aria-label={alt || name} />}
    </span>
  )
}

/** What is drawn inside a link: a press is the link's. */
const InLink = createContext(false)

/**
 * A picture the agent made, written in its reply with the path of a file on this computer. It is read once
 * it comes into view, and only from inside the session's folder (see replyImage): what a reply names must
 * not make the app read elsewhere by itself. One not shown leaves its description and its path, which opens
 * as any path in a reply does.
 */
function ChatPicture({ path, alt }: { path: string; alt: string }) {
  const { folder, origin } = useContext(ChatLocation)
  const inLink = useContext(InLink)
  const box = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [url, setUrl] = useState('')
  // The phone has no way to read it.
  const [failed, setFailed] = useState(typeof window.oyakata.replyImage !== 'function')
  const name = path.split(/[\\/]/).pop() || path
  useEffect(() => {
    const element = box.current
    if (near || !element) return
    const watcher = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) setNear(true) }, { rootMargin: '200px' })
    watcher.observe(element)
    return () => watcher.disconnect()
  }, [near])
  useEffect(() => {
    if (!near || failed) return
    let live = true
    void window.oyakata.replyImage(path, folder).catch(() => null).then((found) => {
      if (!live) return
      if (found) setUrl(found)
      else setFailed(true)
    })
    return () => { live = false }
  }, [near, failed, path, folder])
  if (failed) return <>{alt && alt !== name && alt !== path ? `${alt} · ` : ''}{inLink ? <code>{path}</code> : <FilePath path={path} code>{path}</FilePath>}</>
  const picture = <img src={url} alt={alt || name} decoding="async" draggable={false} onError={() => setFailed(true)} />
  return (
    <span ref={box} className="chat-picture" onContextMenu={inLink ? undefined : (e) => showPathMenu(e, path, folder)}>
      {url
        ? inLink ? picture : <button type="button" title={t('Click to enlarge')} onClick={() => void openFile(path, folder, origin)}>{picture}</button>
        : <span className="chat-picture-wait" role="img" aria-label={alt || name} />}
    </span>
  )
}

function WebLink({ href, children }: { href: string | undefined; children?: ReactNode }) {
  const sessionId = useContext(ChatLocation).origin?.sessionId ?? ''
  const webAddress = href && /^https?:\/\//i.test(href) ? href : null
  // The phone's browser asks about an e-mail by itself; another app's link means nothing there.
  const appLink = appLinkScheme(href)
  const remote = chatTerminal().remote
  // An address that leads nowhere from here is not drawn as a link that does nothing.
  if (!href || (appLink && remote && appLink !== 'mailto')) return <>{children}</>
  if (appLink && !remote) {
    return <a href={href} title={shownLinkAddress(shownAppLink(href))} onClick={(e) => { e.preventDefault(); void askAppLink(href) }} onAuxClick={(e) => e.preventDefault()}>{children}</a>
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={webAddress ? (e) => {
        const open = chatTerminal().openWebLink
        if (!open) return
        e.preventDefault()
        // A plain press asks where, the first time; Shift and the others say where themselves.
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey && askLinkPlace(webAddress, sessionId)) return
        open(webAddress, e.shiftKey, sessionId)
      } : undefined}
      onContextMenu={webAddress ? (e) => {
        if (!chatTerminal().remote) showLinkMenu(e, { kind: 'url', target: webAddress, sessionId })
      } : undefined}
    >
      {children}
    </a>
  )
}

const MARKDOWN: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  p: ({ children }) => <p dir="auto">{children}</p>,
  ul: ({ node: _node, ...props }) => <ul {...props} dir="auto" />,
  ol: ({ node: _node, ...props }) => <ol {...props} dir="auto" />,
  th: ({ node: _node, ...props }) => <th {...props} dir="auto" />,
  td: ({ node: _node, ...props }) => <td {...props} dir="auto" />,
  a: ({ href, children }) => {
    const file = fileLinkTarget(href)
    const inside = <InLink.Provider value={true}>{children}</InLink.Provider>
    if (file) return <FilePath path={file} position={fileLinkPosition(href)}>{inside}</FilePath>
    return <WebLink href={href}>{inside}</WebLink>
  },
  span: ({ node: _node, children, ...rest }) => {
    const { 'data-path': path, 'data-others': others, 'data-position': at } = rest as Record<string, unknown>
    if (typeof path === 'string' && typeof others === 'string' && typeof children === 'string') return <PathReadings text={children} path={path} others={JSON.parse(others)} />
    return typeof path === 'string' ? <FilePath path={path} position={writtenPosition(at)}>{children}</FilePath> : <span {...rest}>{children}</span>
  },
  code: ({ node: _node, children, ...rest }) => {
    const tex = typeof children === 'string' && /\bmath-inline\b/.test(String(rest.className ?? '')) ? children : null
    if (tex !== null) return looksLikeMath(tex) ? <Formula tex={tex} display={false} source={`$${tex}$`} /> : <>{`$${tex}$`}</>
    const { 'data-path': path, 'data-position': at } = rest as Record<string, unknown>
    return typeof path === 'string' ? (
      <FilePath path={path} position={writtenPosition(at)} code>
        {children}
      </FilePath>
    ) : (
      <code {...rest}>{children}</code>
    )
  },
  img: ({ src, alt }) => {
    if (typeof src !== 'string') return null
    if (SAFE_IMAGE.test(src)) return <img src={src} alt={alt ?? ''} />
    const path = videoPath(src)
    if (path) return <ChatVideo path={path} alt={alt ?? ''} />
    const picture = picturePath(src)
    // One that is not shown still says what it was to be.
    return picture ? <ChatPicture path={picture} alt={alt ?? ''} /> : <>{alt}</>
  },
  table: ({ children }) => <MessageTable>{children}</MessageTable>,
}

/** GitHub text can come from anyone. Keep chat formatting without loading media or looking up local files. */
const ISSUE_MARKDOWN: Components = {
  ...MARKDOWN,
  img: ({ alt }) => <>{alt}</>,
  // A chat's browser and link menu would open behind the modal dialog.
  a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>,
}

export const IssueText = memo(function IssueText({ text }: { text: string }) {
  return <div className="md"><Markdown remarkPlugins={[githubMarkdown, breakTags, remarkMath, remarkWebAddresses, remarkLineBreaks]} components={ISSUE_MARKDOWN}>{text}</Markdown></div>
})

function MessageTable({ children }: { children: ReactNode }) {
  const table = useRef<HTMLTableElement>(null)
  const csv = () => {
    if (!table.current) return ''
    return Array.from(table.current.rows, (row) =>
      Array.from(row.cells, (cell) => {
        const value = cell.innerText
        return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
      }).join(',')).join('\r\n')
  }
  return (
    <div className="md-table">
      <table ref={table}>{children}</table>
      {!chatTerminal().remote && <div className="md-table-actions">
        <CopyTextButton label="Copy table as CSV" read={csv} />
      </div>}
    </div>
  )
}

const REMARK_PLUGINS = [githubMarkdown, breakTags, remarkMath, remarkWebAddresses, remarkLineBreaks, remarkFilePaths]
const REMARK_PLUGINS_WITH_PATHS = [githubMarkdown, breakTags, remarkMath, remarkWebAddresses, remarkWindowsPaths, remarkLineBreaks, remarkFilePaths]

/**
 * How many messages are kept read (see readMarkdown): those in view in about ten chats, with the
 * rows drawn above and below them.
 */
export const MARKDOWN_KEPT = 200
const readMessages = new Map<string, ReactNode>()

/**
 * A message's Markdown, read into what is drawn. What is read depends on the text alone (the
 * options above never change), so a message read once is kept by its text: a chat drawn again,
 * when its workbench or tab is shown again, then draws its messages without reading them again,
 * which was much of what a switch took. A reply still coming in is not kept at each step (`keep`
 * false), and the oldest read go once MARKDOWN_KEPT are kept.
 */
export function readMarkdown(text: string, keep: boolean): ReactNode {
  const kept = readMessages.get(text)
  if (kept !== undefined) {
    readMessages.delete(text)
    readMessages.set(text, kept)
    return kept
  }
  const read = Markdown({ remarkPlugins: mayNameWindowsPath(text) ? REMARK_PLUGINS_WITH_PATHS : REMARK_PLUGINS, components: MARKDOWN, urlTransform: chatUrl, children: texMarks(text) })
  if (keep) {
    readMessages.set(text, read)
    if (readMessages.size > MARKDOWN_KEPT) readMessages.delete(readMessages.keys().next().value!)
  }
  return read
}

/** A part of a reply still coming in (see streamingBlocks): read again only when it changes. */
const StreamingBlock = memo(function StreamingBlock(props: { text: string }) {
  return <>{readMarkdown(props.text, false)}</>
})

/**
 * Markdown with tables and openable file paths. Raw HTML in a message is shown as text, never run. An agent's reply
 * in the conversation is quotable: text selected in it can be added to the message box.
 */
export const MessageText = memo(function MessageText(props: { text: string; quotable?: boolean; findCurrent?: boolean; copy?: boolean; streaming?: boolean }) {
  // Kept when it is first drawn: a reply coming in is drawn again at each step, and only kept once
  // a chat is drawn anew with it.
  const drawn = useRef(false)
  useEffect(() => {
    drawn.current = true
  }, [])
  return (
    <div className="md" data-quotable={props.quotable ? '' : undefined} data-chat-find-current={props.findCurrent ? '' : undefined}>
      {props.streaming
        // The line break react-markdown puts between two blocks, between two parts too.
        ? streamingBlocks(props.text).map((block, i) => <Fragment key={i}>{i > 0 && '\n'}<StreamingBlock text={block} /></Fragment>)
        : readMarkdown(props.text, !drawn.current)}
      {props.copy && <div className="chat-reply-actions">
        <CopyTextButton label="Copy message" read={() => props.text} />
      </div>}
    </div>
  )
})
