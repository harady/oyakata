import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FileLinkPosition } from '@oyakata/core'
import { createPortal } from 'react-dom'
import { isHere, keysForPlatform, isProtectedFile, mayHoldSecrets, parsePlace, pressesShortcut, symbolLanguage } from '@oyakata/core'
import { ChipMenu, MenuItem } from './agents'
import { refreshChanges } from './changes'
import { showConflicts, type ConflictsLeft, type EditorConflicts } from './editorConflicts'
import { inlineBlame, setInlineBlame, showBlame } from './editorBlame'
import { autoSave, EditorDocument, setAutoSave } from './editorDocument'
import { addCodeNavigation, goBack } from './codeNavigation'
import type * as Monaco from 'monaco-editor/editor/editor.api'
import type { FileContentMatch } from '../../shared/api'
import { watchFolder } from './files'
import { currentLanguage, t } from './i18n'
import { FileNotShown, isOutsidePicture, OpenElsewhere, SvgPreview, type WhyNotShown } from './imageFile'
import { askForText, forgetText, onTextAsked, textAsked } from './outsideFiles'
import { chosenShortcutKeys } from './shortcutChoices'
import { DiffView } from './chatDiff'
import type { ChangePatch } from '../../shared/api'

import type { DocumentNotes } from './documentNotes'
import { keepRecent } from './keptRecent'
const DocumentPreview = lazy(() => import('./documentPreview'))

type MonacoApi = typeof Monaco

let monaco: Promise<MonacoApi> | null = null

/** The editor, loaded once: its code is large, so not before a file is opened. */
function loadMonaco(): Promise<MonacoApi> {
  monaco ??= (async () => {
    // Its own words (the find box, its menu) in the app's language: read before the rest of it.
    if (currentLanguage() === 'ja') await import('monaco-editor/nls/lang/ja')
    const [api, worker] = await Promise.all([import('monaco-editor/editor/editor.api'), import('monaco-editor/editor/editor.worker?worker')])
    // Only the editor's own helper: no language service (they are large). Colors for each
    // language are read when a file of it is opened.
    ;(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new worker.default() }
    await Promise.all([
      import('monaco-editor/basic-languages/monaco.contribution'),
      import('monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess'),
      import('monaco-editor/editor/contrib/contextmenu/browser/contextmenu'),
      // Ctrl+Left and Right, and the other keys that move and delete by word (Option on a Mac).
      import('monaco-editor/editor/contrib/wordOperations/browser/wordOperations'),
      // Find and replace (Ctrl+F, Ctrl+H), lines commented, moved, copied and deleted, and several cursors.
      import('monaco-editor/editor/contrib/find/browser/findController'),
      // The icons of its buttons, by the file's place: the package offers its scripts by name only.
      import('../../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css'),
      import('monaco-editor/editor/contrib/comment/browser/comment'),
      import('monaco-editor/editor/contrib/linesOperations/browser/linesOperations'),
      import('monaco-editor/editor/contrib/multicursor/browser/multicursor'),
      // F12, Ctrl+click and Shift+F12, with the peek of the places found (see codeNavigation.ts).
      import('monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands'),
      import('monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition'),
      import('monaco-editor/editor/standalone/browser/referenceSearch/standaloneReferenceSearch'),
    ])
    addCodeNavigation(api, {
      far: () => t('Go to Definition and Find All References are not available yet for files on another computer.'),
      more: (count) => t('Only the first {count} places are shown: there are more.', { count }),
    })
    return api
  })()
  return monaco
}

const themeOf = () => document.documentElement.dataset.editorTheme ?? (document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs')

/** The editors' font (the terminals') and whether they wrap long lines, as the settings say. */
export interface EditorLook {
  fontFamily: string
  wordWrap: boolean
  minimap: boolean
}
let look: EditorLook = { fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace', wordWrap: true, minimap: false }
/** The editors open, to take a change of look at once. */
const open = new Set<Monaco.editor.IStandaloneCodeEditor>()
/** Told when Alt+Z is pressed in an editor: the settings turn wrapping the other way. */
let toggleWrap: () => void = () => {}

const optionsOf = (l: EditorLook): Monaco.editor.IEditorOptions => ({
  fontFamily: l.fontFamily, wordWrap: l.wordWrap ? 'on' : 'off', minimap: { enabled: l.minimap },
})

/** Applies the settings' font and wrapping to every editor, open now or later. */
export function setEditorLook(next: EditorLook, onToggleWrap: () => void): void {
  toggleWrap = onToggleWrap
  if (next.fontFamily === look.fontFamily && next.wordWrap === look.wordWrap && next.minimap === look.minimap) return
  look = next
  for (const e of open) e.updateOptions(optionsOf(look))
}

/**
 * Puts a place in a file into the chat: its lines as a reference, or with the text a quote of
 * them (a rendered document has no lines: 0).
 */
export type FileReference = (firstLine: number, lastLine: number, quote?: string) => void

export type EditorJump = {
  path: string
  workbenchId: string
  paneId: string
} & ({ position: FileLinkPosition } | { match: FileContentMatch })

export const EditorJumpContext = createContext<{ request: EditorJump | null; complete: (request: EditorJump) => void }>({
  request: null,
  complete: () => {},
})

const editorAt = (target: EventTarget | null) =>
  target instanceof Node ? [...open].find((editor) => editor.getContainerDomNode().contains(target)) : undefined

/** Opens the editor's own find box when the keyboard is in an editor. */
export function requestEditorFind(target: EventTarget | null): boolean {
  const find = editorAt(target)?.getAction('actions.find')
  void find?.run()
  return !!find
}

/** Whether the keyboard is in the text of a file that can be changed, where Ctrl+/ comments its lines. */
export function editsLines(target: EventTarget | null): boolean {
  const editor = editorAt(target)
  return !!editor?.hasTextFocus() && !editor.getRawOptions().readOnly
}

const TOGGLE_MARKDOWN_PREVIEW = 'oyakata:toggle-markdown-preview'

/** In a Markdown tab this chord is local to the editor and its preview. */
export function requestMarkdownPreview(target: EventTarget | null, repeat: boolean): boolean {
  const editor = target instanceof Element ? target.closest('[data-markdown-editor]') : null
  if (!editor) return false
  if (!repeat) editor.dispatchEvent(new Event(TOGGLE_MARKDOWN_PREVIEW))
  return true
}

/** The images of a drop or a paste, when there is nothing else in it. */
function onlyImages(data: DataTransfer | null): File[] {
  const files = Array.from(data?.files ?? [])
  return files.length && files.every((file) => file.type.startsWith('image/')) ? files : []
}

/**
 * Takes images dropped or pasted into a Markdown file: each is put beside the file and its link
 * written where it was dropped, or at the selection. Everything else is left to the editor.
 */
function takeImages(api: MonacoApi, editor: Monaco.editor.IStandaloneCodeEditor, box: HTMLElement, path: string, failed: (failed: boolean) => void): () => void {
  let live = true
  const insert = async (files: File[], at: Monaco.IRange) => {
    failed(false)
    const model = editor.getModel()!
    // The place follows what is typed while the images are saved.
    const [mark] = model.deltaDecorations([], [{ range: at, options: { stickiness: api.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }])
    const links: string[] = []
    for (const file of files) {
      const source = window.oyakata.pathForFile(file)
      const link = await window.oyakata.addDocumentImage(path, source ? { path: source }
        : { data: new Uint8Array(await file.arrayBuffer()), mime: file.type }).catch(() => null)
      if (link === null) failed(true)
      else links.push(`![](${link})`)
    }
    if (model.isDisposed()) return
    const range = model.getDecorationRange(mark!)
    model.deltaDecorations([mark!], [])
    if (!live || !range || !links.length) return
    editor.pushUndoStop()
    editor.executeEdits('add-image', [{ range, text: links.join('\n'), forceMoveMarkers: true }])
    editor.pushUndoStop()
    editor.focus()
  }
  const over = (e: DragEvent) => {
    const items = Array.from(e.dataTransfer?.items ?? [])
    if (!items.length || !items.every((item) => item.kind === 'file' && item.type.startsWith('image/'))) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer!.dropEffect = 'copy'
  }
  const drop = (e: DragEvent) => {
    const files = onlyImages(e.dataTransfer)
    if (!files.length) return
    e.preventDefault()
    e.stopPropagation()
    const position = editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position ?? editor.getPosition()
    if (position) void insert(files, api.Range.fromPositions(position))
  }
  const paste = (e: ClipboardEvent) => {
    // Text copied with a picture of it (from a document) is pasted as text.
    if (e.clipboardData?.types.includes('text/plain')) return
    const files = onlyImages(e.clipboardData)
    const selection = editor.getSelection()
    // Only into the text itself, not the editor's own find box.
    if (!files.length || !selection || !editor.hasTextFocus()) return
    e.preventDefault()
    e.stopPropagation()
    void insert(files, selection)
  }
  box.addEventListener('dragover', over, true)
  box.addEventListener('drop', drop, true)
  box.addEventListener('paste', paste, true)
  return () => {
    live = false
    box.removeEventListener('dragover', over, true)
    box.removeEventListener('drop', drop, true)
    box.removeEventListener('paste', paste, true)
  }
}

function EditorChanges({ path, folder }: { path: string; folder: string | null }) {
  const [patch, setPatch] = useState<ChangePatch | null>()
  useEffect(() => {
    let active = true
    let reading = false
    let again = false
    const read = async () => {
      if (reading) { again = true; return }
      reading = true
      const next = await window.oyakata.fileEditorDiff(path).catch(() => null)
      reading = false
      if (!active) return
      setPatch(next)
      if (again) { again = false; void read() }
    }
    void read()
    const stop = folder ? watchFolder(folder, () => void read()) : undefined
    return () => { active = false; stop?.() }
  }, [path, folder])
  return <section className="file-editor-diff" aria-label={t('Changes from HEAD')}>
    {patch?.lines.length ? <DiffView lines={patch.lines} /> : <p className="changes-note" role="status">
      {t(patch === undefined ? 'Loading…' : patch === null ? 'This file cannot be compared with HEAD.' : 'No text changes to display.')}
    </p>}
  </section>
}

/**
 * A text file outside the session's folder: shown once the person asks for it (here, or by pressing
 * its name in a chat), and to read only. While its tab shows it follows the file, looked at now and
 * then: a folder no session works in is not watched.
 */
const OUTSIDE_LOOK_MS = 2_000
function OutsideFile({ path, at, tools }: { path: string; at: FileLinkPosition | null; tools: HTMLElement | null }) {
  const [shown, setShown] = useState<{ text: string } | { why: WhyNotShown } | null>(() =>
    mayHoldSecrets(path) ? { why: 'hidden' } : textAsked(path) === undefined ? { why: 'outside' } : null)
  const asked = useSyncExternalStore(onTextAsked, () => textAsked(path)) !== undefined
  const live = useRef(true)
  const seen = useRef<string | undefined>(undefined)
  const missed = useRef(false)
  const read = async () => {
    const got = await window.oyakata.readOutsideText(path, undefined, textAsked(path), seen.current).catch(() => ({ error: 'unreadable' as const }))
    if (!live.current) return
    if ('same' in got) {
      missed.current = false
      return
    }
    // One put in its place by a program that saves so is gone for a moment.
    if ('error' in got && got.error === 'unreadable' && seen.current !== undefined && !missed.current) {
      missed.current = true
      return
    }
    missed.current = false
    seen.current = 'text' in got ? got.stamp : undefined
    if ('text' in got) {
      askForText(path, got.real)
      setShown({ text: got.text })
    } else if (got.error === 'moved') {
      // Another file now: it is asked for anew.
      forgetText(path)
      setShown({ why: 'outside' })
    } else setShown({ why: got.error })
  }
  useEffect(() => {
    live.current = true
    if (asked && !(shown && 'text' in shown)) void read()
    return () => { live.current = false }
    // As the tab is shown, or once its file is asked for in a chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked])
  useEffect(() => {
    if (!asked) return
    let looking = false
    const timer = setInterval(() => {
      if (looking || document.hidden) return
      looking = true
      void read().finally(() => { looking = false })
    }, OUTSIDE_LOOK_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, path])
  if (!shown) return <p className="changes-none">{t('Loading…')}</p>
  if ('why' in shown) return <FileNotShown path={path} why={shown.why} onShowText={shown.why === 'outside' ? () => void read() : undefined} />
  return <>
    {tools && createPortal(<><span className="image-file-size">{t('Read-only')}</span><OpenElsewhere path={path} /></>, tools)}
    <ReadOnlyText path={path} text={shown.text} at={at} />
  </>
}

let readOnlyTexts = 0

function ReadOnlyText({ path, text, at }: { path: string; text: string; at: FileLinkPosition | null }) {
  const box = useRef<HTMLDivElement>(null)
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const place = useRef(at)
  place.current = at
  const latest = useRef(text)
  latest.current = text
  const go = () => {
    const to = place.current
    const model = editor.current?.getModel()
    if (!to || !editor.current || !model) return
    const position = model.validatePosition({ lineNumber: to.line, column: to.column })
    editor.current.setPosition(position)
    editor.current.revealPositionInCenterIfOutsideViewport(position)
    editor.current.focus()
  }
  useEffect(() => {
    let stop = () => {}
    let live = true
    void loadMonaco().then((api) => {
      if (!live) return
      // Its own model, also when two panes show the file: the name is only for its colors.
      const model = api.editor.createModel(latest.current, undefined, api.Uri.file(path).with({ scheme: 'read-only', query: String(++readOnlyTexts) }))
      const made = api.editor.create(box.current!, {
        model, theme: themeOf(), autoDetectHighContrast: false, automaticLayout: true, scrollBeyondLastLine: false, fontSize: 13,
        renderLineHighlight: 'line', readOnly: true, domReadOnly: true, ...optionsOf(look),
      })
      editor.current = made
      open.add(made)
      made.addCommand(api.KeyMod.Alt | api.KeyCode.KeyZ, () => toggleWrap())
      const themeWatch = new MutationObserver(() => api.editor.setTheme(themeOf()))
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-editor-theme'] })
      go()
      stop = () => {
        themeWatch.disconnect()
        editor.current = null
        open.delete(made)
        made.dispose()
        model.dispose()
      }
    })
    return () => { live = false; stop() }
  }, [path])
  // Written to since: the new text, where it was being read.
  useEffect(() => {
    const model = editor.current?.getModel()
    if (!model || model.getValue() === text) return
    const view = editor.current!.saveViewState()
    model.setValue(text)
    editor.current!.restoreViewState(view)
  }, [text])
  useEffect(go, [at])
  return <div className="file-editor-box" ref={box} />
}

/**
 * Where each file was being read in each pane, kept while the app runs: the line, the selection and
 * what was folded, and whether it was shown as a document. Also kept under the file alone, for a tab
 * that moves to another pane or is opened again.
 */
const places = new Map<string, { view?: Monaco.editor.ICodeEditorViewState | null; preview: boolean }>()
const PLACES_KEPT = 200

export function FileEditor(props: {
  path: string
  folder: string | null
  workbenchId: string
  paneId: string
  tools: HTMLElement | null
  onEdited: () => void
  onReference?: FileReference
  /** Notes on the file, shown as a document. */
  notes?: DocumentNotes
}) {
  const { path, folder } = props
  // Settings that change how an agent runs are shown to read, not to change.
  const protectedFile = isProtectedFile(path)
  // On another machine: read and saved there; what git says of its lines is not asked for there so far.
  const far = parsePlace(path)?.machine ?? null
  const readOnly = protectedFile
  const { request, complete } = useContext(EditorJumpContext)
  const jump = request?.path === path && request.workbenchId === props.workbenchId && request.paneId === props.paneId ? request : null
  const activeEditor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const markdown = /\.(?:md|markdown|mdown|mkd)$/i.test(path)
  const canPreview = /\.(?:md|markdown|mdown|mkd|mmd|mermaid|csv|tsv|ipynb|svg)$/i.test(path)
  const svg = /\.svg$/i.test(path)
  const placeKey = `${props.paneId}\0${path}`
  const [was] = useState(() => places.get(placeKey) ?? places.get(path))
  const [preview, setPreview] = useState(() => was?.preview ?? /\.(?:[ct]sv|ipynb|mmd|mermaid|svg)$/i.test(path))
  const [outline, setOutline] = useState(true)
  const [findRequest, setFindRequest] = useState<number | null>(null)
  const [showChanges, setShowChanges] = useState(false)
  const [blame, setBlame] = useState(inlineBlame)
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | WhyNotShown>('loading')
  const [doc, setDoc] = useState<EditorDocument | null>(null)
  const [staleResult, setStaleResult] = useState(false)
  // Where a link names a file outside the folder: gone to once it is shown.
  const [outsideAt, setOutsideAt] = useState<FileLinkPosition | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  // The editor's place, put back once it is in view (before that it has no size to scroll in).
  const viewToRestore = useRef(was?.view ?? null)
  const previewShown = useRef(preview)
  previewShown.current = preview
  useLayoutEffect(() => {
    const editor = activeEditor.current
    const view = viewToRestore.current
    if (!view || state !== 'ready' || preview || showChanges || !editor) return
    viewToRestore.current = null
    editor.layout()
    editor.restoreViewState(view)
  }, [state, preview, showChanges])
  // Taken as the source gives way to the document or the changes: hidden, the editor has no place to tell.
  const placeWhileHidden = useRef<Monaco.editor.ICodeEditorViewState | null>(null)
  useLayoutEffect(() => {
    if (state !== 'ready' || preview || showChanges) return
    placeWhileHidden.current = null
    return () => {
      if (root.current?.offsetParent && !viewToRestore.current) placeWhileHidden.current = activeEditor.current?.saveViewState() ?? null
    }
  }, [state, preview, showChanges])
  // Taken before the editor goes. One never brought into view keeps the place it had.
  useLayoutEffect(() => () => {
    const editor = activeEditor.current
    if (!editor) return
    const inView = !!editor.getDomNode()?.offsetParent
    const view = inView && !viewToRestore.current ? editor.saveViewState() : viewToRestore.current ?? placeWhileHidden.current ?? places.get(placeKey)?.view
    const place = { view, preview: previewShown.current }
    for (const key of [placeKey, path]) keepRecent(places, key, place, PLACES_KEPT)
  }, [placeKey, path])
  useLayoutEffect(() => {
    const element = root.current
    if (!element || !markdown || !doc) return
    const toggle = () => { moveFocus.current = true; setPreview((before) => !before) }
    element.addEventListener(TOGGLE_MARKDOWN_PREVIEW, toggle)
    return () => element.removeEventListener(TOGGLE_MARKDOWN_PREVIEW, toggle)
  }, [markdown, doc])
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (preview) root.current?.focus()
    else activeEditor.current?.focus()
  }, [preview])
  useLayoutEffect(() => {
    if (!jump || state === 'loading') return
    const match = 'match' in jump ? jump.match : null
    setStaleResult(false)
    const editor = activeEditor.current
    const model = editor?.getModel()
    const cannotJump = () => {
      setStaleResult(!!match)
      if (match) root.current?.focus()
      complete(jump)
    }
    if (state === 'outside' && 'position' in jump) setOutsideAt(jump.position)
    if (!doc || !editor || !model) return cannotJump()
    setPreview(false)
    setFindRequest(null)
    setShowChanges(false)
    let live = true
    let frame = 0
    void (async () => {
      const version = model.getVersionId()
      // The file may have changed since the search, including while an open editor refreshes.
      if (match && !await doc.matchesSavedFile(match.revision)) {
        if (live) cannotJump()
        return
      }
      if (!live) return
      // A document preview must be replaced before the editor can measure and focus its text.
      frame = requestAnimationFrame(() => {
        if (match && version !== model.getVersionId()) return cannotJump()
        const position = 'position' in jump
          ? { lineNumber: jump.position.line, column: jump.position.column }
          : doc.searchPosition(jump.match)
        if (!position) return cannotJump()
        const at = model.validatePosition(position)
        editor.layout()
        editor.focus()
        editor.setPosition(at)
        editor.revealPositionInCenterIfOutsideViewport(at)
        complete(jump)
      })
    })()
    return () => { live = false; cancelAnimationFrame(frame) }
  }, [jump, complete, state, doc])
  useEffect(() => {
    const editor = activeEditor.current
    if (!blame || far || !doc || !editor) return
    let stop = () => {}
    let live = true
    void loadMonaco().then((api) => { if (live) stop = showBlame(api, editor, path) })
    return () => { live = false; stop() }
  }, [blame, doc, path])
  // The places where two branches clash, while Git calls the file unmerged.
  const [conflicts, setConflicts] = useState<ConflictsLeft | null>(null)
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<string | null>(null)
  const conflictTools = useRef<EditorConflicts | null>(null)
  useEffect(() => {
    const editor = activeEditor.current
    if (protectedFile || !doc || !editor) return
    let live = true
    let tools: EditorConflicts | undefined
    void loadMonaco().then((api) => {
      if (!live) return
      tools = showConflicts(api, editor, path, (left) => { setConflicts(left); setResolveError(null) })
      conflictTools.current = tools
    })
    const stop = folder ? watchFolder(folder, () => tools?.ask()) : undefined
    return () => {
      live = false
      stop?.()
      tools?.stop()
      conflictTools.current = null
      setConflicts(null)
    }
  }, [doc, path, folder, protectedFile])
  const markResolved = async ({ file: { folder: top, file } }: ConflictsLeft) => {
    if (!doc || resolving) return
    setResolving(true)
    setResolveError(null)
    try {
      doc.save()
      await doc.saving
      // A save held back says why in its own bar.
      if (doc.dirty || doc.problem) return
      // Git stages what is on disk: only when that is what is shown here.
      const result = await doc.matchesSavedFile() ? await window.oyakata.stageChangeFile(top, true, file).catch(() => 'failed' as const) : 'stale'
      if (result !== 'ok') {
        setResolveError(result === 'filtered' ? t('Use the terminal to stage this file because it has a Git filter.')
          : result === 'stale' || result === 'marks' ? t('The file changed. Review it and try again.')
          : t('Could not change the staging for {file}.', { file }))
      }
      conflictTools.current?.ask()
      refreshChanges(top)
      if (folder && folder !== top) refreshChanges(folder)
    } finally {
      setResolving(false)
    }
  }
  const [dirty, setDirty] = useState(false)
  // How the file's lines end (as it was read: the editor keeps them as they are, and saves them so).
  const [crlf, setCrlf] = useState(false)
  const [problem, setProblem] = useState<EditorDocument['problem']>(null)
  const [automatic, setAutomatic] = useState(autoSave)
  const onEdited = useRef(props.onEdited)
  onEdited.current = props.onEdited
  const onReference = useRef(props.onReference)
  onReference.current = props.onReference
  const syncReference = useRef<(() => void) | null>(null)
  const canReference = !!props.onReference
  useEffect(() => { syncReference.current?.() }, [canReference])

  useEffect(() => {
    let live = true
    const cleanups: Array<() => void> = []
    void (async () => {
      const [api, read] = await Promise.all([loadMonaco(), window.oyakata.readTextFile(path)])
      if (!live) return
      let file = EditorDocument.find(path)
      if (!file) {
        if ('error' in read) return setState(read.error)
        file = new EditorDocument(api, path, read)
      }
      const editor = api.editor.create(box.current!, {
        model: file.model,
        theme: themeOf(),
        autoDetectHighContrast: false,
        automaticLayout: true,
        scrollBeyondLastLine: false,
        fontSize: 13,
        renderLineHighlight: 'line',
        readOnly,
        ...optionsOf(look),
      })
      activeEditor.current = editor
      open.add(editor)
      cleanups.push(() => {
        activeEditor.current = null
        open.delete(editor)
        editor.dispose()
      })
      if (markdown && !readOnly && !far) cleanups.push(takeImages(api, editor, box.current!, path, setImageFailed))
      const referenceKey = editor.createContextKey<boolean>('canReferenceSavedSelection', false)
      const enabled = () => !!onReference.current && !file.dirty && !file.saving && !file.problem
      syncReference.current = () => referenceKey.set(enabled())
      cleanups.push(() => { syncReference.current = null })
      const referenceAction = editor.addAction({
        id: 'reference-selection-in-chat',
        label: t('Reference selection in chat'),
        precondition: 'editorHasSelection && canReferenceSavedSelection',
        keybindingContext: 'editorTextFocus',
        contextMenuGroupId: 'navigation',
        run: async (source) => {
          const range = source.getSelection()
          if (!range || range.isEmpty() || !enabled()) return
          const version = file.model.getVersionId()
          if (!await file.matchesSavedFile() || !live || !enabled() || version !== file.model.getVersionId()) return
          if (!range.equalsRange(source.getSelection())) return
          const first = range.startLineNumber
          const last = range.endLineNumber > first && range.endColumn === 1 ? range.endLineNumber - 1 : range.endLineNumber
          onReference.current?.(first, last)
        },
      })
      cleanups.push(() => referenceAction.dispose())
      // The selected text quoted in the chat: from the menu, and from a small offer beside the
      // selection once it is made (never one that stays in view).
      const quoteSelection = (source: Monaco.editor.ICodeEditor) => {
        const range = source.getSelection()
        if (!range || range.isEmpty() || !onReference.current) return
        // The lines the selection reaches; the quote drops its blank ends and the range with them.
        // Lines of unsaved text are not the file's lines: it is then quoted by name only.
        onReference.current(file.dirty ? 0 : range.startLineNumber, file.dirty ? 0 : range.endLineNumber, file.model.getValueInRange(range))
      }
      const quoteAction = editor.addAction({
        id: 'quote-selection-in-chat',
        label: t('Quote selection in chat'),
        precondition: 'editorHasSelection && canQuoteSelection',
        contextMenuGroupId: 'navigation',
        run: quoteSelection,
      })
      cleanups.push(() => quoteAction.dispose())
      const quoteKey = editor.createContextKey<boolean>('canQuoteSelection', !!onReference.current)
      const prevSync = syncReference.current
      syncReference.current = () => { prevSync?.(); quoteKey.set(!!onReference.current) }
      const offer = document.createElement('div')
      const offerButton = document.createElement('button')
      offerButton.type = 'button'
      offerButton.className = 'quote-selection'
      offerButton.textContent = t('Add to chat')
      // Pressing must not clear the selection before the click reads it.
      offerButton.addEventListener('mousedown', (e) => e.preventDefault())
      offerButton.addEventListener('click', () => {
        quoteSelection(editor)
        hideOffer()
      })
      offer.appendChild(offerButton)
      let offerShown = false
      let pressed = false
      const offerWidget: Monaco.editor.IContentWidget = {
        getId: () => 'oyakata.quote-offer',
        getDomNode: () => offer,
        getPosition: () => {
          const end = editor.getSelection()?.getEndPosition()
          return end ? { position: end, preference: [api.editor.ContentWidgetPositionPreference.BELOW, api.editor.ContentWidgetPositionPreference.ABOVE] } : null
        },
      }
      function hideOffer() {
        if (!offerShown) return
        offerShown = false
        editor.removeContentWidget(offerWidget)
      }
      const showOffer = () => {
        const range = editor.getSelection()
        if (pressed || !onReference.current || !range || range.isEmpty() || !file.model.getValueInRange(range).trim()) return hideOffer()
        if (offerShown) editor.layoutContentWidget(offerWidget)
        else {
          offerShown = true
          editor.addContentWidget(offerWidget)
        }
      }
      // Offered for a selection made with the mouse or the keyboard, not one a search makes.
      const selectionWatch = editor.onDidChangeCursorSelection((e) => { if (!pressed && e.source === 'keyboard') showOffer(); else hideOffer() })
      // The mouse is read on the whole page: its release may fall outside the editor (or on a menu).
      const down = (e: MouseEvent) => {
        if (e.button !== 0 || !(e.target instanceof Node) || offer.contains(e.target) || !editor.getDomNode()?.contains(e.target)) return
        pressed = true
        hideOffer()
      }
      let settle: ReturnType<typeof setTimeout> | undefined
      const up = () => {
        if (!pressed) return
        pressed = false
        // The selection settles after the release.
        clearTimeout(settle)
        settle = setTimeout(showOffer, 0)
      }
      document.addEventListener('mousedown', down, true)
      document.addEventListener('mouseup', up, true)
      cleanups.push(() => {
        clearTimeout(settle)
        document.removeEventListener('mousedown', down, true)
        document.removeEventListener('mouseup', up, true)
        selectionWatch.dispose()
        hideOffer()
      })
      let wasDirty = false
      const sync = () => {
        setDirty(file.dirty)
        setProblem(file.problem)
        setAutomatic(autoSave())
        syncReference.current?.()
        if (file.dirty && !wasDirty) onEdited.current()
        wasDirty = file.dirty
      }
      cleanups.push(file.attach(sync))
      const readEnding = () => setCrlf(file.model.getEOL() === '\r\n')
      readEnding()
      const endingWatch = file.model.onDidChangeContent(readEnding)
      cleanups.push(() => endingWatch.dispose())
      sync()
      setDoc(file)
      setState('ready')
      // An action, not a command: a command's key answers in every editor, for the one made last.
      const saveAction = editor.addAction({
        id: 'save-file',
        label: t('Save'),
        keybindings: [api.KeyMod.CtrlCmd | api.KeyCode.KeyS],
        run: () => file.saveByHand(),
      })
      cleanups.push(() => saveAction.dispose())
      editor.addCommand(api.KeyMod.Alt | api.KeyCode.KeyZ, () => toggleWrap())
      // Back from a definition in another file, with the keys of other editors (Option+Left moves by word on a Mac).
      editor.addCommand(window.oyakata.platform === 'darwin' ? api.KeyMod.WinCtrl | api.KeyCode.Minus : api.KeyMod.Alt | api.KeyCode.LeftArrow, () => { goBack() })
      // Go to line and Reference selection answer to the keys chosen in the shortcut sheet, so the
      // editor reads the key presses itself instead of binding fixed keys.
      // (Ctrl+L stays taken from the editor's own select-line, as before.)
      editor.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.KeyL, () => {}, 'editorTextFocus')
      const keyWatch = editor.onKeyDown((event) => {
        const press = event.browserEvent
        const action = pressesShortcut(press, 'goToLine', chosenShortcutKeys())
          ? 'editor.action.gotoLine'
          : pressesShortcut(press, 'referenceSelection', chosenShortcutKeys()) ? 'reference-selection-in-chat' : null
        if (!action) return
        event.preventDefault()
        event.stopPropagation()
        void editor.getAction(action)?.run()
      })
      cleanups.push(() => keyWatch.dispose())
      editor.onDidBlurEditorText(() => {
        if (autoSave() && !file.problem) file.save()
      })
      const themeWatch = new MutationObserver(() => api.editor.setTheme(themeOf()))
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-editor-theme'] })
      cleanups.push(() => themeWatch.disconnect())
      if (folder) cleanups.push(watchFolder(folder, () => file.refresh()))
      // An edit kept while this tab was hidden may now conflict with the file on disk.
      if (file.dirty) file.refresh()
    })()

    return () => {
      live = false
      for (const cleanup of cleanups) cleanup()
    }
  }, [path, folder])

  // Its machine may be reached again: looked at as the window comes back, as the list of files is.
  useEffect(() => {
    if (problem !== 'apart' || !doc) return
    const again = () => doc.refresh()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [problem, doc])

  const conflict = problem === 'changed'
  const message = conflict ? t('This file was changed on disk. Your edits are kept here until you choose.')
    : problem === 'missing' ? t('This file was deleted on disk. Your edits are kept here.')
    : problem === 'apart' ? t('Not connected to {machine}. Your edits are kept here.', { machine: far?.name ?? '' })
    : problem === 'failed' ? t('This file could not be saved.')
    : problem === 'unreadable' ? t('This file cannot be read.') : t('Unsaved changes')

  return (
    <div className="file-editor" ref={root} tabIndex={-1} data-markdown-editor={markdown && doc ? '' : undefined} data-follows-names={symbolLanguage(path) ? '' : undefined} onKeyDown={(e) => {
      // A preview has no editor of its own to take Ctrl+S: a cell changed in a table is saved here.
      if (!preview || !doc || readOnly || e.altKey || e.shiftKey || e.ctrlKey === e.metaKey || e.key.toLowerCase() !== 's') return
      e.preventDefault()
      void doc.save()
    }}>
      {doc && props.tools && createPortal(
        <>
          {!readOnly && (
            <button
              className="mini"
              title={t('Line endings: press to switch to {other}', { other: crlf ? 'LF' : 'CRLF' })}
              aria-label={t('Line endings: press to switch to {other}', { other: crlf ? 'LF' : 'CRLF' })}
              onClick={() => void loadMonaco().then((api) => doc.model.pushEOL(crlf ? api.editor.EndOfLineSequence.LF : api.editor.EndOfLineSequence.CRLF))}
            >
              {crlf ? 'CRLF' : 'LF'}
            </button>
          )}
          {canPreview && <button className="mini" aria-pressed={preview}
            title={markdown ? keysForPlatform(t('Toggle Markdown preview (Ctrl+Shift+M)')) : undefined}
            onClick={() => {
              setShowChanges(false)
              setPreview(!preview)
              setFindRequest(null)
            }}>{preview ? t('Show source') : t('Preview')}</button>}
          <ChipMenu below className="icon" label="⋯" ariaLabel={t('File editor options')} title={t('File editor options')}>
          {(close) => (
            <>
              {preview && markdown && (
                <>
                  <MenuItem label={t('Find in preview')} onPick={() => {
                    setFindRequest((n) => (n ?? 0) + 1)
                    close()
                  }} />
                  <MenuItem toggle label={t('Show contents')} checked={outline} onPick={() => {
                    setOutline(!outline)
                    close()
                  }} />
                </>
              )}
              <MenuItem toggle label={t('Auto save')} checked={automatic} onPick={() => {
                setAutoSave(!automatic)
                close()
              }} />
              {!far && <MenuItem toggle label={t('Inline Git blame')} checked={blame} onPick={() => {
                setInlineBlame(!blame)
                setBlame(!blame)
                close()
              }} />}
              {!far && <MenuItem toggle label={t('Show changes from HEAD')} checked={showChanges} onPick={() => {
                setPreview(false)
                setFindRequest(null)
                setShowChanges(!showChanges)
                close()
              }} />}
            </>
          )}
          </ChipMenu>
        </>,
        props.tools,
      )}
      {staleResult && <div className="file-editor-bar" role="alert">
        <span>{t('The result no longer matches this file. Search again.')}</span>
      </div>}
      {imageFailed && <div className="file-editor-bar" role="alert">
        <span>{t('Failed to insert image.')}</span>
      </div>}
      {doc && protectedFile && (
        <div className="file-editor-bar" role="status">
          <span>{t('This file changes how the agent runs, so it is shown to read only.')}</span>
        </div>
      )}
      {doc && (problem || (!automatic && dirty)) && (
        <div className="file-editor-bar" role={problem ? 'alert' : 'status'}>
          <span>{message}</span>
          <button className="mini" onClick={() => (problem === 'missing' ? doc.saveAgain() : doc.saveByHand(conflict))}>
            {conflict ? t('Keep my edits (overwrite)') : problem === 'missing' ? t('Save it again') : t('Save')}
          </button>
          {/* A file gone from disk has nothing to go back to, nor one that cannot be read now. */}
          {problem !== 'missing' && problem !== 'apart' && (
            <button className="mini" onClick={() => doc.refresh(true)}>
              {conflict ? t('Use the file on disk') : t('Discard changes')}
            </button>
          )}
        </div>
      )}
      {doc && conflicts && (
        <div className="file-editor-bar conflicts" role="status">
          <span>{conflicts.count ? t('Conflicts left: {n}', { n: conflicts.count })
            : conflicts.broken ? t('Some conflict markers are incomplete. Edit the text to resolve them.')
            : t('All conflicts are resolved.')}</span>
          {conflicts.count > 0 && <>
            <button className="mini" aria-label={t('Previous conflict')} title={t('Previous conflict')} onClick={() => conflictTools.current?.go(-1)}>↑</button>
            <button className="mini" aria-label={t('Next conflict')} title={t('Next conflict')} onClick={() => conflictTools.current?.go(1)}>↓</button>
          </>}
          {!conflicts.count && !conflicts.broken && <button className="mini" disabled={resolving} onClick={() => void markResolved(conflicts)}>{t('Mark as resolved')}</button>}
        </div>
      )}
      {resolveError && <div className="file-editor-bar" role="alert"><span>{resolveError}</span></div>}
      {state !== 'ready' && state !== 'loading' && (
        state === 'outside' && isHere(path) && !isOutsidePicture(path)
          ? <OutsideFile path={path} at={outsideAt} tools={props.tools} />
          : <FileNotShown path={path} why={state} />
      )}
      {preview && doc && (
        <Suspense fallback={<p className="changes-none">{t('Loading…')}</p>}>
          {svg ? <SvgPreview model={doc.model} path={path} /> : <DocumentPreview model={doc.model} path={path} editable={!readOnly} showOutline={outline} findRequest={findRequest} onCloseFind={() => setFindRequest(null)} onQuote={props.onReference ? (text) => props.onReference?.(0, 0, text) : undefined} notes={markdown ? props.notes : undefined} />}
        </Suspense>
      )}
      {showChanges && <EditorChanges path={path} folder={folder} />}
      <div className={`file-editor-box ${state === 'ready' && !preview && !showChanges ? '' : 'hidden'}`} ref={box} />
    </div>
  )
}
