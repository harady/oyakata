// The rows of a chat for the agent's work: its tool calls, alone or as a run, the images they gave,
// its questions and plans, what it thought on the way, and the files a turn changed.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { summarizeToolRun, type AutoModeBlock, type ChangedFile, type ChatAsk, type ChatTool, type ChatToolRun } from '@oyakata/core'
import { dragChatImage } from './attachments'
import { BackgroundTools, ChatLocation, LiveOutput, ToolProgress, ToolsStopped, useWholeWhenOpen } from './chatContexts'
import { DiffView } from './chatDiff'
import { runSentence, SAFE_CHAT_IMAGE, shortPath } from './chatFormat'
import { MessageText, showPathMenu } from './chatMarkdown'
import { useRememberedOpen } from './chatOpenRows'
import { chatTerminal, phoneCan } from './chatTerminal'
import { openFigureInTab, openFile, showChatImage } from './files'
import { t } from './i18n'

/** Tools whose one line is the file they work on. */
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookRead', 'NotebookEdit', 'View image'])

/** The file a tool call works on, when it is one file: for the menu on its row. */
function toolFile(tool: ChatTool): string | null {
  if (tool.edits?.length === 1) return tool.edits[0]!.path
  return FILE_TOOLS.has(tool.name) && tool.summary ? tool.summary : null
}

/** A row shows at most this many images at its end; more, and the last place counts the rest ("+N"). */
const ROW_IMAGES = 4
/** The bounds of an image at the end of a row, in CSS pixels. */
const THUMB_HEIGHT = 25
const THUMB_MAX_WIDTH = 80

/** Tools whose one image is the image file they read (its path is their one line). */
const IMAGE_READING_TOOLS = new Set(['Read', 'View image'])

/**
 * An image of the chat, dragged to a message box (this chat's or another's), goes there as its
 * path: with the file a tool read it from and when, which is named instead of the app's copy while
 * it still holds the same picture. Not on a phone, which has no files to name.
 */
function chatImageDrag(image: string, read?: { source: string; at?: number } | null) {
  if (chatTerminal().remote) return {}
  return {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => dragChatImage(e, read ? { image, source: read.source, ...(read.at !== undefined ? { readAt: read.at } : {}) } : { image }),
  }
}

/**
 * Images a tool gave (an image made, a screenshot, an image file read), small at the end of its
 * row, seen without opening it. Clicked, one opens over the app; "+N" opens the row, where each
 * call shows its own. Dragged, one goes to a message box as its path.
 */
export function RowImages(props: { tools: readonly ChatTool[] }) {
  const images = props.tools.flatMap((tool) => {
    const own = (tool.images ?? []).filter((src) => SAFE_CHAT_IMAGE.test(src))
    const source = own.length === 1 && IMAGE_READING_TOOLS.has(tool.name) ? toolFile(tool) : null
    const read = source ? { source, ...(tool.imagesAt !== undefined ? { at: tool.imagesAt } : {}) } : null
    return own.map((src) => ({ src, read }))
  })
  if (!images.length) return null
  const shown = images.length > ROW_IMAGES ? images.slice(0, ROW_IMAGES - 1) : images
  return (
    <span className="row-images">
      {shown.map(({ src, read }, i) => (
        <Thumb key={`${i}:${src}`} src={src} read={read} name={t('Image {n}', { n: i + 1 })} />
      ))}
      {images.length > shown.length && <span className="row-images-more">+{images.length - shown.length}</span>}
    </span>
  )
}

/**
 * Small images made at the size they are shown, once, and kept: a row that comes back (its tab
 * brought forward, scrolled back to) draws at once, and a large image is not decoded at its full
 * size for a 25-pixel picture. The ones used longest ago go beyond the limit.
 */
const thumbsLoading = new Map<string, Promise<ImageBitmap | null>>()
const thumbsReady = new Map<string, ImageBitmap | null>()
const KEEP_THUMBS = 300

function loadThumb(src: string): Promise<ImageBitmap | null> {
  const known = thumbsLoading.get(src)
  if (known) return known
  const loading = (async () => {
    const img = new Image()
    // Read by the app's own address, which allows it: the picture can be drawn on a canvas.
    img.crossOrigin = 'anonymous'
    img.src = src
    await img.decode()
    const scale = Math.min(THUMB_MAX_WIDTH / img.naturalWidth, THUMB_HEIGHT / img.naturalHeight) * window.devicePixelRatio
    const height = Math.max(1, Math.round(img.naturalHeight * scale))
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    return createImageBitmap(img, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
  })()
    .catch(() => null)
    .then((bitmap) => {
      thumbsReady.set(src, bitmap)
      return bitmap
    })
  thumbsLoading.set(src, loading)
  for (const old of [...thumbsLoading.keys()].slice(0, Math.max(0, thumbsLoading.size - KEEP_THUMBS))) {
    thumbsLoading.delete(old)
    thumbsReady.get(old)?.close()
    thumbsReady.delete(old)
  }
  return loading
}

function Thumb(props: { src: string; name: string; read?: { source: string; at?: number } | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState(() => thumbsReady.get(props.src))
  useEffect(() => {
    if (bitmap !== undefined) return
    let live = true
    void loadThumb(props.src).then((b) => live && setBitmap(b))
    return () => {
      live = false
    }
  }, [props.src, bitmap])
  useLayoutEffect(() => {
    const c = canvas.current
    if (!c || !bitmap) return
    c.width = bitmap.width
    c.height = bitmap.height
    c.getContext('2d')?.drawImage(bitmap, 0, 0)
  }, [bitmap])
  // One that cannot be read is left out.
  if (bitmap === null) return null
  const width = bitmap ? Math.min(THUMB_MAX_WIDTH, (bitmap.width / bitmap.height) * THUMB_HEIGHT) : THUMB_HEIGHT
  return (
    <button
      type="button"
      className="row-image"
      title={t('Click to enlarge')}
      data-viewer-url={props.src}
      data-viewer-name={props.name}
      {...(props.read ? { 'data-viewer-source': props.read.source, ...(props.read.at !== undefined ? { 'data-viewer-read-at': String(props.read.at) } : {}) } : {})}
      {...chatImageDrag(props.src, props.read)}
      onClick={(e) => {
        // In a row's heading: the row stays as it is.
        e.preventDefault()
        e.stopPropagation()
        showChatImage(props.src, props.name, e.currentTarget)
      }}
    >
      <canvas ref={canvas} role="img" aria-label={props.name} style={{ width, height: THUMB_HEIGHT }} />
    </button>
  )
}

/** One image the user attached, shown large above their message; opened over the app when clicked, and dragged to a message box as its path. `path`: it was sent as this path, not as the picture. */
export function ChatImage(props: { src: string; name: string; path?: string }) {
  if (!SAFE_CHAT_IMAGE.test(props.src)) return null
  const { path } = props
  return (
    <button type="button" className="chat-image" title={path ? `${t('Sent as its path, not as the picture')}\n${path}` : t('Click to enlarge')} data-viewer-url={props.src} data-viewer-name={props.name} data-viewer-source={path} {...chatImageDrag(props.src, path ? { source: path } : null)} onClick={(e) => showChatImage(props.src, props.name, e.currentTarget)}>
      <img src={props.src} alt={props.name} decoding="async" draggable={false} />
    </button>
  )
}

/** A tool row's state and the mark it shows. */
function toolState(tool: ChatTool, stopped = false): { state: 'running' | 'blocked' | 'error' | 'done'; icon: string; label: string } {
  // A call that never got a result, in a conversation whose agent is not running: it stopped, as an interrupted one does.
  if (tool.result === undefined && (stopped || tool.stopped)) return { state: 'error', icon: '✕', label: t('Interrupted') }
  if (tool.result === undefined) return { state: 'running', icon: '◐', label: t('Running') }
  if (tool.autoMode) return { state: 'blocked', icon: '⊘', label: t('Not run') }
  return tool.isError ? { state: 'error', icon: '✕', label: t('Failed') } : { state: 'done', icon: '✓', label: t('Done') }
}

/** What a call auto mode stopped says under its heading, in the words Claude Code's terminal uses. */
function autoModeWords({ kind, reason }: AutoModeBlock): string {
  if (kind === 'unchecked') return t("Not run · auto mode's check had no usable answer")
  return reason ? t('Blocked by auto mode: {reason}', { reason }) : t('Blocked by auto mode')
}

/**
 * Questions put to the user: the first question and its answer on the row, in view; opened, every
 * question with its answer.
 */
function AskRow(props: { tool: ChatTool; asks: readonly ChatAsk[] }) {
  const { tool, asks } = props
  const { state, icon, label } = toolState(tool, useContext(ToolsStopped))
  const { drawn, ...remembered } = useRememberedOpen(`tool:${tool.id}`)
  const first = asks[0]!
  const unanswered = tool.result === undefined ? t('Waiting for an answer') : t('Not answered')
  return (
    <details className={`chat-tool chat-ask ${state}`} {...remembered}>
      <summary>
        <span className="tool-icon" aria-label={label}>
          {icon}
        </span>
        <span className="ask-question" dir="auto">{first.question}</span>
        {asks.length > 1 && <span className="ask-more">{t('and {n} more', { n: asks.length - 1 })}</span>}
        {first.answer !== undefined ? <span className="ask-answer">{first.answer}</span> : tool.result !== undefined && <span className="ask-answer none">{unanswered}</span>}
      </summary>
      {drawn && <div className="ask-list">
        {asks.map((a, i) => (
          <div key={i} className="ask-item">
            <div className="ask-item-question" dir="auto">{a.question}</div>
            <div className={`ask-item-answer${a.answer === undefined ? ' none' : ''}`}>{a.answer ?? unanswered}</div>
          </div>
        ))}
        {tool.isError && tool.result && <pre className="tool-result">{tool.result}</pre>}
      </div>}
    </details>
  )
}

/** A plan longer than this (in characters or lines) shows its first lines until it is opened. */
const PLAN_LONG_CHARS = 900
const PLAN_LONG_LINES = 20
const PLAN_PREVIEW_LINES = 10

/** The plan the agent asked to go ahead with, in view, and whether it was approved. */
function PlanRow(props: { tool: ChatTool; plan: string }) {
  const { tool, plan } = props
  const { state, icon, label } = toolState(tool, useContext(ToolsStopped))
  const lines = plan.split('\n')
  const long = plan.length > PLAN_LONG_CHARS || lines.length > PLAN_LONG_LINES
  const [open, setOpen] = useState(false)
  const verdict = tool.result === undefined ? null : tool.isError ? t('Not approved') : t('Approved')
  const feedback = tool.isError ? planFeedback(tool.result) : ''
  return (
    <div className={`chat-plan ${state}`}>
      <div className="chat-plan-head">
        <span className="tool-icon" aria-label={label}>
          {icon}
        </span>
        <span className="tool-name">{t('Plan')}</span>
        {verdict && <span className="chat-plan-verdict">{verdict}</span>}
      </div>
      <MessageText text={long && !open ? lines.slice(0, PLAN_PREVIEW_LINES).join('\n') : plan} />
      {long && (
        <button className="mini chat-plan-more" onClick={() => setOpen(!open)}>
          {open ? t('Show less') : t('Show more')}
        </button>
      )}
      {feedback ? <div className="chat-plan-feedback">{t('What to change: {words}', { words: feedback })}</div> : tool.isError && tool.result && <pre className="tool-result">{tool.result}</pre>}
    </div>
  )
}

/** What the user asked to change in a plan, from the words its refusal sent the agent. */
function planFeedback(result: string | undefined): string {
  return /the user said:\s*([\s\S]+)$/i.exec(result ?? '')?.[1]?.trim() ?? ''
}

/** The tallest a figure grows before it scrolls inside its frame. */
const VISUAL_MAX_HEIGHT = 560

/**
 * A figure or table the agent showed (its `show_html` tool), drawn in the chat. It is in a frame
 * with every sandbox right off: no script runs, nothing is submitted or opened, and the page's own
 * rules (no network, images only as data:) apply to it. Not letting it run scripts is what lets the
 * chat read the frame's height, so it fits what it holds.
 */
function VisualRow(props: { tool: ChatTool; html: string }) {
  const { tool, html } = props
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(120)
  const { origin } = useContext(ChatLocation)
  const ink = useRef(typeof document === 'undefined' ? '' : getComputedStyle(document.body).color)
  const paper = useRef(typeof document === 'undefined' ? '' : getComputedStyle(document.body).backgroundColor)
  const figurePage = (extra: string) => `<!doctype html><meta charset="utf-8"><style>:root{color-scheme:light dark}body{margin:8px;font:13px/1.5 system-ui,sans-serif;color:${ink.current}}img,svg{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid rgba(128,128,128,.4);padding:3px 8px}${extra}</style>${html}`
  const doc = figurePage('')
  // In a tab the page has its own background, so it takes the chat's, and a wider margin as a page.
  const tabPage = () => figurePage(`html{background:${paper.current}}body{margin:16px 24px;font-size:14px}`)
  const fit = () => {
    const body = frame.current?.contentDocument?.body
    // The page's own height: the root element is never shorter than the frame, so it cannot say when the frame is too tall.
    if (body) setHeight(Math.min(VISUAL_MAX_HEIGHT, Math.max(40, Math.ceil(body.getBoundingClientRect().height + 16))))
  }
  useLayoutEffect(() => {
    const el = frame.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // A narrower pane wraps the figure taller.
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return (
    <figure className="chat-visual">
      {(tool.summary || origin) && (
        <figcaption>
          <span>{tool.summary}</span>
          {origin && <button className="mini chat-visual-open" onClick={() => void openFigureInTab(tabPage(), tool.summary ?? '', origin)}>{t('Open in a new tab')}</button>}
        </figcaption>
      )}
      <iframe ref={frame} title={tool.summary || t('Figure from the agent')} sandbox="allow-same-origin" srcDoc={doc} onLoad={fit} style={{ height }} />
    </figure>
  )
}

export function ToolRow(props: { tool: ChatTool }) {
  const { tool } = props
  if (tool.html) return <VisualRow tool={tool} html={tool.html} />
  if (tool.asks?.length) return <AskRow tool={tool} asks={tool.asks} />
  if (tool.plan) return <PlanRow tool={tool} plan={tool.plan} />
  return <PlainToolRow tool={tool} />
}

/** Claude Code's tools whose work the turn waits for, and which it can move to the background (as Ctrl+B does). */
const MOVABLE_TOOLS = new Set(['Bash', 'Agent', 'Task'])
/** How long a call runs before its button shows: not for one that ends at once (as in Claude Code's VS Code extension). */
const BACKGROUND_AFTER_MS = 2_000
/** Inside a run's row, whose own row shows the button for the call still going. */
const InToolRun = createContext(false)

/**
 * Moves a running command or subagent to the background: the turn goes on, and it is listed under
 * Background tasks until it ends. At the end of its row, so that nothing moves as it shows.
 */
function BackgroundButton(props: { toolId: string }) {
  const sessionId = useContext(BackgroundTools)
  const [shown, setShown] = useState(false)
  const [state, setState] = useState<'idle' | 'moving' | 'failed'>('idle')
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), BACKGROUND_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!sessionId || !shown) return null
  // In a slot of no height: the row is as high with it as without it, whatever the font.
  return (
    <span className="tool-background-slot">
    {/* Said before the button, which stays to be pressed again. */}
    {state === 'failed' && <span className="tool-background-failed" role="alert">{t('Could not move it to the background.')}</span>}
    <button
      type="button"
      className="mini tool-background"
      disabled={state === 'moving'}
      onClick={(e) => {
        // Not a click on the row, which opens it.
        e.preventDefault()
        e.stopPropagation()
        setState('moving')
        void window.oyakata.streamBackgroundTask(sessionId, props.toolId).then((moved) => setState(moved ? 'moving' : 'failed'), () => setState('failed'))
      }}
    >
      {t('Run in background')}
    </button>
    </span>
  )
}

/** The tools of Claude Code and of Codex that run a command, whose output can be read as it runs. */
const COMMAND_TOOLS = new Set(['Bash', 'Shell'])
/** How often an opened row reads its command's output again. */
const LIVE_EVERY_MS = 2_000

/**
 * What a running command has written so far, in its opened row: read again while the row is on
 * screen, and nothing read once it is not (the chat in a tab not shown, the window hidden). Its end,
 * and so the next lines, stay in view, unless the box was scrolled up to read. Nothing shows while
 * none can be read; the result takes its place once the command ends.
 */
function LiveOutputView(props: { sessionId: string; toolId: string }) {
  const { sessionId, toolId } = props
  const [output, setOutput] = useState('')
  const place = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLPreElement>(null)
  const atEnd = useRef(true)
  useEffect(() => {
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      const here = place.current
      if (document.visibilityState === 'visible' && here?.isConnected && here.getClientRects().length) {
        const now = await window.oyakata.streamLiveOutput(sessionId, toolId).catch(() => null)
        if (gone) return
        setOutput(now ?? '')
      }
      if (!gone) timer = setTimeout(() => void read(), LIVE_EVERY_MS)
    }
    void read()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [sessionId, toolId])
  useLayoutEffect(() => {
    const el = box.current
    if (el && atEnd.current) el.scrollTop = el.scrollHeight
  }, [output])
  return (
    <div ref={place} className="tool-live">
      {output && (
        <pre ref={box} className="tool-result" onScroll={(e) => {
          const el = e.currentTarget
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 4
        }}>{output}</pre>
      )}
    </div>
  )
}

function PlainToolRow(props: { tool: ChatTool }) {
  const { tool } = props
  const { folder } = useContext(ChatLocation)
  const file = toolFile(tool)
  const { state, icon, label } = toolState(tool, useContext(ToolsStopped))
  const inRun = useContext(InToolRun)
  const progress = useContext(ToolProgress)?.get(tool.id)
  const { drawn, ...remembered } = useRememberedOpen(`tool:${tool.id}`)
  const stopped = tool.autoMode && autoModeWords(tool.autoMode)
  const liveSession = useContext(LiveOutput)
  // Only while the row is open: once closed, nothing of it is read.
  const live = remembered.open && state === 'running' && !!liveSession && COMMAND_TOOLS.has(tool.name)
  useWholeWhenOpen(remembered.open, tool.cut ? [tool.id] : null)
  return (
    <>
      <details className={`chat-tool ${state}`} {...remembered}>
        <summary>
          <span className="tool-icon" aria-label={label}>
            {icon}
          </span>
          <span className="tool-name">{tool.name}</span>
          <span className="tool-summary" onContextMenu={file ? (e) => showPathMenu(e, file, folder) : undefined}>
            {state === 'running' && progress ? <span className="tool-progress" title={progress}>{progress}</span> : tool.summary}
          </span>
          {tool.edits && <LineCounts added={tool.edits.reduce((n, e) => n + e.added, 0)} removed={tool.edits.reduce((n, e) => n + e.removed, 0)} />}
          <RowImages tools={[tool]} />
          {state === 'running' && MOVABLE_TOOLS.has(tool.name) && !inRun && <BackgroundButton toolId={tool.id} />}
          {stopped && <span className="tool-stopped" title={stopped}>{stopped}</span>}
        </summary>
        {/* An edit shows what it changed; a failed one also says why. */}
        {drawn && tool.edits && !tool.cut && tool.edits.map((e, i) => <DiffView key={i} lines={e.lines} />)}
        {live && liveSession && <LiveOutputView sessionId={liveSession} toolId={tool.id} />}
        {/* Kept short (an old call): read again from the file as it opens. */}
        {!drawn ? null : tool.cut ? (
          <p className="tool-loading">{t(phoneCan('chat-parts') ? 'Loading…' : 'Update Oyakata on the computer to see this.')}</p>
        ) : (
          tool.result !== undefined && (!tool.edits || tool.isError) && (tool.result || !tool.images?.length) && <pre className="tool-result">{tool.result || t('(no output)')}</pre>
        )}
      </details>
      </>
  )
}

/** Lines added and removed, in their colors: "+3 −1". */
export function LineCounts(props: { added: number; removed: number }) {
  return (
    <span className="line-counts">
      <span className="added">+{props.added}</span> <span className="removed">−{props.removed}</span>
    </span>
  )
}

/**
 * The files a finished turn changed, after its answer: how many and how many lines. It opens
 * to list them; a file opens to its changes, and Open opens the file itself.
 */
export function TurnChangesCard(props: { id: string; files: readonly ChangedFile[]; toolIds: readonly string[]; cut?: boolean }) {
  const { folder, origin } = useContext(ChatLocation)
  const [shown, setShown] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const added = props.files.reduce((n, f) => n + f.added, 0)
  const removed = props.files.reduce((n, f) => n + f.removed, 0)
  const open = (path: string) => void openFile(path, folder, origin).then((why) => setProblem(why ? `${shortPath(path, folder)}: ${t(why)}` : ''))
  const { drawn, ...remembered } = useRememberedOpen(`turn-changes:${props.id}`)
  useWholeWhenOpen(remembered.open, props.cut ? props.toolIds : null)
  return (
    <details className="turn-changes" {...remembered}>
      <summary>
        <span>{t(props.files.length === 1 ? 'Changed 1 file' : 'Changed {n} files', { n: props.files.length })}</span>
        <LineCounts added={added} removed={removed} />
      </summary>
      <ul className="changed-files">
        {drawn && props.files.map((f) => (
          <li key={f.path} className={shown === f.path ? 'open' : ''}>
            <div className="changed-file">
              <button
                type="button"
                className="changed-file-name"
                aria-expanded={shown === f.path}
                onClick={() => setShown(shown === f.path ? null : f.path)}
                onContextMenu={(e) => showPathMenu(e, f.path, folder)}
              >
                {shortPath(f.path, folder)}
              </button>
              <LineCounts added={f.added} removed={f.removed} />
              <button type="button" className="mini" onClick={() => open(f.path)}>
                {t('Open')}
              </button>
            </div>
            {shown === f.path && props.cut && !phoneCan('chat-parts') && <p className="tool-loading">{t('Update Oyakata on the computer to see this.')}</p>}
            {shown === f.path && f.edits.map((e, i) => <DiffView key={i} lines={e.lines} />)}
          </li>
        ))}
      </ul>
      {problem && <div className="composer-note ask">{problem}</div>}
    </details>
  )
}

/** What the agent thought on the way, as one faint row that opens to show it. */
export function ThinkingRow(props: { id: string; text: string }) {
  const { drawn, ...remembered } = useRememberedOpen(`thinking:${props.id}`)
  return (
    <details className="chat-thinking" {...remembered}>
      <summary>
        <span className="chat-thinking-mark" aria-hidden="true">
          ∴
        </span>
        {t('Thought')}
      </summary>
      <div className="chat-thinking-body">
        {drawn && <MessageText text={props.text} />}
      </div>
    </details>
  )
}

/**
 * Tool calls an agent made between two replies, as one row: what they did, or the call
 * still going while it works. It opens to list the calls.
 */
export function ToolRunRow(props: { run: ChatToolRun }) {
  const { tools } = props.run
  const { kinds, failed, blocked, running } = summarizeToolRun(tools)
  const agentStopped = useContext(ToolsStopped)
  const progress = useContext(ToolProgress)?.get(running?.id ?? '')
  const stopped = !!running && (agentStopped || !!running.stopped)
  const state = stopped ? 'error' : running ? 'running' : failed ? 'error' : blocked ? 'blocked' : 'done'
  const icon = { running: '◐', error: '✕', blocked: '⊘', done: '✓' }[state]
  const { drawn, ...remembered } = useRememberedOpen(`tool-run:${props.run.id}`)
  return (
    <>
      <details className={`chat-tool chat-tool-run ${state}`} {...remembered}>
        <summary>
          <span className="tool-icon" aria-label={state === 'running' ? t('Running') : stopped ? t('Interrupted') : state === 'error' ? t('Failed') : state === 'blocked' ? t('Not run') : t('Done')}>
            {icon}
          </span>
          {running ? (
            <>
              <span className="tool-name">{running.name}</span>
              <span className="tool-summary">{!stopped && progress ? <span className="tool-progress" title={progress}>{progress}</span> : running.summary}</span>
            </>
          ) : (
            <span className="tool-run-sentence">{runSentence(kinds)}</span>
          )}
          {failed > 0 && <span className="tool-run-failed">· {t('{n} failed', { n: failed })}</span>}
          {blocked > 0 && <span className="tool-run-blocked">· {t('{n} blocked', { n: blocked })}</span>}
          <RowImages tools={tools} />
          {running && !stopped && MOVABLE_TOOLS.has(running.name) && <BackgroundButton key={running.id} toolId={running.id} />}
        </summary>
        <div className="tool-run-calls">
          <InToolRun.Provider value>
            {drawn && tools.map((tool) => (
              <ToolRow key={tool.id} tool={tool} />
            ))}
          </InToolRun.Provider>
        </div>
      </details>
    </>
  )
}
