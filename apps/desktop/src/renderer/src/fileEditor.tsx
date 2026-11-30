// A file of a session's folder open in a pane's tab, to read and make a small change: the same
// editor VS Code uses (Monaco), loaded the first time a file is opened. Saved by itself a moment
// after typing stops and when the editor loses the keyboard (Ctrl+S saves at once); there is no
// unsaved state to keep in mind. A file changed on disk while it is open (an agent wrote it) is
// read again when nothing was typed; with edits not saved yet, nothing is overwritten: a bar asks
// whether to take the file on disk or keep these edits over it.

import { useEffect, useRef, useState } from 'react'
import type * as Monaco from 'monaco-editor/editor/editor.api'
import { watchFolder } from './files'
import { t } from './i18n'

type MonacoApi = typeof Monaco

let monaco: Promise<MonacoApi> | null = null

/** The editor, loaded once: its code is large, so not before a file is opened. */
function loadMonaco(): Promise<MonacoApi> {
  monaco ??= (async () => {
    const [api, worker] = await Promise.all([import('monaco-editor/editor/editor.api'), import('monaco-editor/editor/editor.worker?worker')])
    // Only the editor's own helper: no language service (they are large). Colors for each
    // language are read when a file of it is opened.
    ;(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new worker.default() }
    await import('monaco-editor/basic-languages/monaco.contribution')
    return api
  })()
  return monaco
}

const themeOf = () => (document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs')

/** How long after the last key a change is saved. */
const SAVE_AFTER_MS = 1000

/** The files open in an editor, each one model shared by every editor showing it. */
const users = new Map<string, number>()

type Problem = null | 'changed' | 'failed'

/** The editors' font (the terminals') and whether they wrap long lines, as the settings say. */
export interface EditorLook {
  fontFamily: string
  wordWrap: boolean
}
let look: EditorLook = { fontFamily: 'Cascadia Mono, Consolas, Menlo, monospace', wordWrap: true }
/** The editors open, to take a change of look at once. */
const open = new Set<Monaco.editor.IStandaloneCodeEditor>()
/** Told when Alt+Z is pressed in an editor: the settings turn wrapping the other way. */
let toggleWrap: () => void = () => {}

const optionsOf = (l: EditorLook): Monaco.editor.IEditorOptions => ({ fontFamily: l.fontFamily, wordWrap: l.wordWrap ? 'on' : 'off' })

/** Applies the settings' font and wrapping to every editor, open now or later. */
export function setEditorLook(next: EditorLook, onToggleWrap: () => void): void {
  toggleWrap = onToggleWrap
  if (next.fontFamily === look.fontFamily && next.wordWrap === look.wordWrap) return
  look = next
  for (const e of open) e.updateOptions(optionsOf(look))
}

export function FileEditor(props: { path: string; folder: string | null; onEdited: () => void }) {
  const { path, folder } = props
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'binary' | 'large' | 'unreadable'>('loading')
  const [problem, setProblem] = useState<Problem>(null)
  // What the bar's buttons do, set once the editor is there.
  const actions = useRef<{ reload: () => void; overwrite: () => void } | null>(null)
  const onEdited = useRef(props.onEdited)
  onEdited.current = props.onEdited

  useEffect(() => {
    let live = true
    let editor: Monaco.editor.IStandaloneCodeEditor | null = null
    let model: Monaco.editor.ITextModel | null = null
    let bom = false
    /**
     * The file's text as last saved or read: what tells a change on disk from the editor's own.
     * Not its time on disk: a time read just as an agent wrote the file is the agent's.
     */
    let known = ''
    /** Edits not saved yet. */
    let dirty = false
    /** Saving is held while the bar asks what to do. */
    let held = false
    /** The editor is taking the file on disk: not an edit. */
    let taking = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let saving: Promise<void> = Promise.resolve()
    const cleanups: Array<() => void> = []

    const save = (overwrite = false): Promise<void> => {
      if (timer) clearTimeout(timer)
      timer = null
      if (!model || (!dirty && !overwrite) || (held && !overwrite)) return saving
      const text = model.getValue()
      saving = saving.then(async () => {
        // Written only if the file is still as known: changed on disk since it was saved or read
        // (an agent wrote it), it is not written over, and the bar asks. The main process reads
        // and compares right before it writes.
        const saved = await window.oyakata.writeTextFile(path, text, overwrite ? null : known, bom)
        if ('error' in saved) {
          held = true
          if (live) setProblem(saved.error === 'changed' ? 'changed' : 'failed')
          return
        }
        known = text
        held = false
        if (live) setProblem(null)
        // Typed again while it was being saved: that is saved in turn.
        dirty = model !== null && !model.isDisposed() && model.getValue() !== text
        if (dirty) timer = setTimeout(() => void save(), SAVE_AFTER_MS)
      })
      return saving
    }

    /** The file on disk, read again: taken as it is when nothing was typed meanwhile. */
    const lookAgain = async (take = false) => {
      // After a save under way, so what it wrote is known.
      await saving
      const read = await window.oyakata.readTextFile(path)
      if (!live || !model || 'error' in read) return
      // Its text as known: nothing changed (the editor's own save, or the file only touched).
      if (!take && read.text === known) return
      if (dirty && !take) {
        held = true
        setProblem('changed')
        return
      }
      known = read.text
      bom = read.bom === true
      if (model.getValue() !== read.text) {
        // As an edit, so the cursor stays and Ctrl+Z can take it back.
        taking = true
        try {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: read.text }], () => null)
        } finally {
          taking = false
        }
      }
      dirty = false
      held = false
      setProblem(null)
    }

    void (async () => {
      const [api, read] = await Promise.all([loadMonaco(), window.oyakata.readTextFile(path)])
      if (!live) return
      if ('error' in read) return setState(read.error)
      known = read.text
      bom = read.bom === true
      const uri = api.Uri.file(path)
      model = api.editor.getModel(uri) ?? api.editor.createModel(read.text, undefined, uri)
      users.set(path, (users.get(path) ?? 0) + 1)
      editor = api.editor.create(box.current!, {
        model,
        theme: themeOf(),
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontSize: 13,
        renderLineHighlight: 'line',
        ...optionsOf(look),
      })
      open.add(editor)
      const shown = editor
      cleanups.push(() => open.delete(shown))
      setState('ready')
      // Ctrl+S saves at once.
      editor.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.KeyS, () => void save())
      // Alt+Z wraps long lines or not, in every editor (as editors do).
      editor.addCommand(api.KeyMod.Alt | api.KeyCode.KeyZ, () => toggleWrap())
      const typed = model.onDidChangeContent((e) => {
        // Not the editor taking the file on disk.
        if (e.isFlush || taking) return
        dirty = true
        onEdited.current()
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => void save(), SAVE_AFTER_MS)
      })
      const left = editor.onDidBlurEditorText(() => void save())
      cleanups.push(
        () => typed.dispose(),
        () => left.dispose(),
      )
      // The editor's colors follow the app's.
      const themeWatch = new MutationObserver(() => api.editor.setTheme(themeOf()))
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
      cleanups.push(() => themeWatch.disconnect())
      if (folder) cleanups.push(watchFolder(folder, () => void lookAgain()))
      actions.current = {
        reload: () => void lookAgain(true),
        overwrite: () => void save(true),
      }
    })()

    return () => {
      live = false
      // Closed with edits not saved yet: saved now (unless the bar was asking about them).
      void save()
      for (const c of cleanups) c()
      editor?.dispose()
      const left = (users.get(path) ?? 1) - 1
      if (left > 0) users.set(path, left)
      else {
        users.delete(path)
        // After the last save has read it.
        void saving.then(() => model?.dispose())
      }
    }
  }, [path, folder])

  return (
    <div className="file-editor">
      {problem && (
        <div className="file-editor-bar" role="alert">
          <span>{problem === 'changed' ? t('This file was changed on disk. Your edits are kept here until you choose.') : t('This file could not be saved.')}</span>
          {problem === 'changed' && (
            <button className="mini" onClick={() => actions.current?.reload()}>
              {t('Take the file on disk')}
            </button>
          )}
          <button className="mini" onClick={() => actions.current?.overwrite()}>
            {problem === 'changed' ? t('Keep my edits (overwrite)') : t('Try again')}
          </button>
        </div>
      )}
      {state !== 'ready' && state !== 'loading' && (
        <p className="changes-none">{state === 'binary' ? t('This file is not text.') : state === 'large' ? t('This file is too large to open here.') : t('This file cannot be read.')}</p>
      )}
      <div className={`file-editor-box ${state === 'ready' ? '' : 'hidden'}`} ref={box} />
    </div>
  )
}
