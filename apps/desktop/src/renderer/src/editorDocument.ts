// A file has one buffer and one queue of disk operations, even when several panes show it.
// Only an unsaved buffer is kept when the last editor goes away.
import type * as Monaco from 'monaco-editor/editor/editor.api'
import { isProtectedFile, type TextFile } from '@oyakata/core'
import type { FileContentMatch } from '../../shared/api'
import { formatterFor, type TextChange } from './formatEdits.ts'
import { keepOnDisk, onDisk, textToSave } from './lineBreaksOnDisk.ts'
import { loadItem, saveItem } from './storage.ts'
import { nameModel } from './codeNavigation.ts'

type Contents = Extract<TextFile, { text: string }>
type Problem = 'changed' | 'missing' | 'failed' | 'unreadable' | 'apart' | null
const documents = new Map<string, EditorDocument>()
const preference = 'oyakata.editor.autoSave'
let automatic = loadItem(preference) !== 'off'
export const autoSave = () => automatic
let finalNewline = false

export function setEditorFinalNewline(enabled: boolean): void {
  finalNewline = enabled
}
type Format = (api: typeof Monaco, model: Monaco.editor.ITextModel, path: string) => Promise<TextChange[] | null>
/** What formats a file that is saved by hand, when that is turned on. */
let format: Format | null = null

export function setEditorFormatter(next: Format | null): void {
  format = next
}

/** A formatter that does not answer keeps a save waiting no longer than this. */
const FORMAT_WAIT = 5000

function applyAutoSave() {
  automatic = loadItem(preference) !== 'off'
  for (const doc of documents.values()) doc.modeChanged()
}
export function setAutoSave(on: boolean) {
  saveItem(preference, on ? 'on' : 'off')
  applyAutoSave()
}
window.addEventListener('storage', (e) => {
  if (e.key === preference || e.key === null) applyAutoSave()
})

export function needsFileChoice(path: string): boolean {
  const doc = documents.get(path)
  return !!doc?.dirty && (!automatic || !!doc.problem)
}

export function hasFileEdits(): boolean {
  return [...documents.values()].some((doc) => doc.dirty || doc.saving)
}

export function pendingFileSaves(paths: readonly string[]): Promise<void[]> | undefined {
  const saves = paths.flatMap((path) => {
    const save = documents.get(path)?.saving
    return save ? [save] : []
  })
  return saves.length ? Promise.all(saves) : undefined
}

let reportedDirty = false
let reportedSaving = false
let reportedPaths: string[] = []
function reportFileEdits() {
  const open = [...documents.values()]
  const dirty = open.some((doc) => doc.dirty)
  const saving = open.some((doc) => !!doc.saving)
  const paths = [...documents].filter(([, doc]) => doc.dirty || doc.saving).map(([path]) => path)
  if (dirty === reportedDirty && saving === reportedSaving && paths.length === reportedPaths.length &&
      paths.every((path, i) => path === reportedPaths[i])) return
  reportedDirty = dirty
  reportedSaving = saving
  reportedPaths = paths
  window.oyakata.setFileEdits(dirty, saving, paths)
}

export function forgetFileEdits(path: string) {
  documents.get(path)?.abandon()
}

export class EditorDocument {
  readonly model: Monaco.editor.ITextModel
  dirty = false
  saving?: Promise<void>
  problem: Problem = null
  private known: string
  private bom: boolean
  private savedVersion: number
  private taking = false
  private version = 0
  private timer?: ReturnType<typeof setTimeout>
  private queue = Promise.resolve()
  /** Saves asked for by hand that are being formatted or written, and the text of the latest. */
  private byHand = 0
  private byHandVersion = 0
  /** A save to another machine that was cut off before it answered: whether it is on the disk there is seen when that is read again. */
  private unsure: { text: string; at: number } | null = null
  /** How often the text on disk has replaced what is here. */
  private taken = 0
  private listeners = new Set<() => void>()

  static find(path: string) {
    return documents.get(path)
  }

  /** Map a saved search result through edits before or after it without guessing between copies. */
  searchPosition({ line, column, text }: FileContentMatch) {
    if (!this.dirty) {
      return line <= this.model.getLineCount() && this.model.getLineContent(line).startsWith(text, column - 1)
        ? { lineNumber: line, column } : null
    }
    const eol = this.model.getEOL()
    const savedLines = this.known.split(/\r\n|\r|\n/)
    if (this.problem || !savedLines[line - 1]?.startsWith(text, column - 1)) return null
    const saved = savedLines.join(eol)
    const offset = savedLines.slice(0, line - 1).reduce((start, value) => start + value.length + eol.length, column - 1)
    const draft = this.model.getValue()
    const sameBefore = draft.startsWith(saved.slice(0, offset + text.length))
    const sameAfter = draft.endsWith(saved.slice(offset))
    const shifted = draft.length - saved.length + offset
    if ((!sameBefore && !sameAfter) || (sameBefore && sameAfter && shifted !== offset)) return null
    return this.model.getPositionAt(sameBefore ? offset : shifted)
  }

  private lineEnds: typeof Monaco.editor.EndOfLineSequence

  /** A file whose cells the table preview changes: its line breaks are kept as the disk has them. */
  private table: boolean

  private path: string

  private api: typeof Monaco

  constructor(api: typeof Monaco, path: string, read: Contents) {
    this.api = api
    this.path = path
    this.lineEnds = api.editor.EndOfLineSequence
    this.known = read.text
    this.bom = read.bom === true
    this.model = api.editor.createModel(read.text, undefined, api.Uri.file(path))
    nameModel(this.model, path)
    this.table = /\.[ct]sv$/i.test(path)
    if (this.table) keepOnDisk(this.model, read.text)
    const name = path.split(/[/\\]/).at(-1)?.toLowerCase() ?? ''
    // Preserve Monaco's known extensions and leave Docker's ignore files as plain text.
    if (this.model.getLanguageId() === 'plaintext' && name.startsWith('dockerfile.') && !name.endsWith('.dockerignore')) {
      // Plain text is also a registered language, for names like Dockerfile.txt.
      const registeredExtension = api.languages.getLanguages().some(
        (language) => language.extensions?.some((extension) => name.endsWith(extension.toLowerCase())),
      )
      if (!registeredExtension) api.editor.setModelLanguage(this.model, 'dockerfile')
    }
    this.savedVersion = this.model.getAlternativeVersionId()
    documents.set(path, this)
    this.model.onDidChangeContent(() => {
      if (this.taking) return
      this.version++
      const wasDirty = this.dirty
      this.dirty = this.model.getAlternativeVersionId() !== this.savedVersion
      if (!this.dirty && this.problem) {
        this.problem = null
        this.refresh()
      }
      this.schedule()
      if (wasDirty !== this.dirty) this.notify()
    })
  }

  attach(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (autoSave() && !this.problem) this.save()
      this.releaseWhenIdle()
    }
  }

  private notify() {
    reportFileEdits()
    for (const listener of this.listeners) listener()
  }

  private releaseWhenIdle() {
    const tail = this.queue
    void tail.then(() => {
      if (this.queue === tail && !this.listeners.size && !this.dirty && documents.get(this.path) === this) {
        clearTimeout(this.timer)
        documents.delete(this.path)
        this.model.dispose()
      }
    })
  }

  private schedule() {
    clearTimeout(this.timer)
    if (autoSave() && this.dirty && !this.problem) this.timer = setTimeout(() => this.save(), 1000)
  }

  modeChanged() {
    this.schedule()
    this.notify()
  }

  /**
   * A save that was asked for (the key or the button): formatted first where the settings say.
   * It saves the text as it was when asked, and counts as a save from then on, so that closing
   * waits for it. What is typed while the formatter works stays unsaved.
   */
  saveByHand(overwrite = false) {
    const formatter = format
    if (!formatter || !formatterFor(this.path) || isProtectedFile(this.path) || (this.held() && !overwrite)) return this.save(overwrite)
    const pressed = this.model.getVersionId()
    if (this.byHand && this.byHandVersion === pressed) return
    clearTimeout(this.timer)
    this.addFinalNewline()
    const version = this.model.getVersionId()
    const typed = { text: textToSave(this.model), at: this.model.getAlternativeVersionId() }
    this.byHand++
    this.byHandVersion = version
    const taken = this.taken
    this.enqueue(async () => {
      try {
        const changes = await this.changesFrom(formatter)
        // The disk's text was taken in since the press: what was asked to be saved is gone, and
        // writing it would put the old text back over the outside change.
        if (this.taken !== taken) {
          this.schedule()
          return
        }
        let saving = typed
        if (this.model.getVersionId() === version) {
          if (changes?.length) this.apply(changes)
          saving = { text: textToSave(this.model), at: this.model.getAlternativeVersionId() }
        }
        await this.write(saving.text, saving.at, overwrite)
      } finally {
        this.byHand--
      }
    })
  }

  private async changesFrom(formatter: Format): Promise<TextChange[] | null> {
    let waiting: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        formatter(this.api, this.model, this.path),
        new Promise<null>((resolve) => { waiting = setTimeout(() => resolve(null), FORMAT_WAIT) }),
      ])
    } catch {
      return null
    } finally {
      clearTimeout(waiting)
    }
  }

  private apply(changes: TextChange[]) {
    const edits = changes.map(({ start, end, text }) => {
      const from = this.model.getPositionAt(start)
      const to = this.model.getPositionAt(end)
      return { range: { startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column }, text }
    })
    this.model.pushStackElement()
    this.model.pushEditOperations([], edits, () => null)
    this.model.pushStackElement()
  }

  private addFinalNewline() {
    const text = this.model.getValue()
    if (!finalNewline || !text || text.endsWith('\n')) return
    const kept = onDisk(this.model)
    const line = this.model.getLineCount()
    const column = this.model.getLineMaxColumn(line)
    this.model.pushStackElement()
    this.model.pushEditOperations([], [{
      range: { startLineNumber: line, startColumn: column, endLineNumber: line, endColumn: column },
      text: this.model.getEOL(),
    }], () => null)
    this.model.pushStackElement()
    if (kept !== undefined) keepOnDisk(this.model, kept + this.model.getEOL())
  }

  /** Not saved by itself: changed on disk (until the person chooses), or gone from it (until asked to write it anew). */
  private held(): boolean {
    return this.problem === 'changed' || this.problem === 'missing'
  }

  save(overwrite = false) {
    clearTimeout(this.timer)
    // A save by hand is on its way; it sees to what is left when it is done.
    if (this.byHand || !this.dirty || (this.held() && !overwrite)) return
    this.addFinalNewline()
    clearTimeout(this.timer)
    const text = textToSave(this.model)
    const at = this.model.getAlternativeVersionId()
    this.enqueue(async () => {
      if (this.dirty) await this.write(text, at, overwrite)
    })
  }

  /** A file gone from disk, saved again where it was: never over one that is there again (that is a change on disk). */
  saveAgain() {
    if (this.problem !== 'missing') return
    clearTimeout(this.timer)
    this.addFinalNewline()
    const text = textToSave(this.model)
    const at = this.model.getAlternativeVersionId()
    // Pressed again while the first was on its way: once that is written, the file is there, and
    // what this press asked for is saved as a press of Save is (nothing typed after it, and
    // nothing at all when it is what was written).
    this.enqueue(async () => {
      if (this.problem === 'missing') await this.write(text, at, false, true)
      else if (text !== this.known) await this.write(text, at, false)
    })
  }

  /** What is on the disk is known again: a save that was cut off may have got there. */
  private seen(text: string) {
    const { unsure } = this
    this.unsure = null
    if (unsure?.text !== text) return
    this.known = text
    this.savedVersion = unsure.at
    this.dirty = this.model.getAlternativeVersionId() !== unsure.at
    // Taken back to what was there before, say: the disk has what was typed then.
    this.schedule()
  }

  private async write(text: string, at: number, overwrite: boolean, anew = false) {
    if (this.held() && !overwrite && !anew) return
    if (this.unsure) {
      const read = await window.oyakata.readTextFile(this.path)
      if ('text' in read) this.seen(read.text)
      else if (read.error === 'apart') return
      else this.unsure = null
      if (!this.dirty) this.problem = null
    }
    // Nothing to write: a save by hand of a file that was saved and needed no formatting.
    if (!this.dirty && !overwrite && !anew && text === this.known) return
    const result = await window.oyakata.writeTextFile(this.path, text, overwrite ? null : this.known, this.bom, anew)
    if ('error' in result) {
      if (result.error === 'apart') this.unsure = { text, at }
      this.problem = result.error
      return
    }
    this.known = text
    this.problem = null
    this.savedVersion = at
    this.dirty = this.model.getAlternativeVersionId() !== at
    if (this.dirty) this.schedule()
  }

  private enqueue(work: () => Promise<void>) {
    const save = this.queue.then(work).catch(() => { this.problem = 'failed' })
    this.saving = save
    this.queue = save.then(() => {
      if (this.saving === save) this.saving = undefined
      this.notify()
      this.releaseWhenIdle()
    })
    reportFileEdits()
  }

  /** Verify the disk contents, and the original snapshot when the range came from a search. */
  async matchesSavedFile(revision?: string): Promise<boolean> {
    const read = await window.oyakata.readTextFile(this.path).catch(() => null)
    if (!read || !('text' in read) || read.text !== this.known) return false
    if (!revision) return true
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(read.text)).catch(() => null)
    if (!digest) return false
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    return read.text === this.known && hex === revision
  }

  /** Taking the disk is explicit. Typing again while the read is pending keeps those edits. */
  refresh(take = false) {
    const version = this.version
    this.queue = this.queue.then(async () => {
      const read = await window.oyakata.readTextFile(this.path)
      if ('error' in read) {
        if (take) this.problem = read.error === 'apart' ? 'apart' : 'unreadable'
        // Its machine is reached again, and the file is not there or not text any more: a save says which.
        else if (this.problem === 'apart' && read.error !== 'apart') {
          this.unsure = null
          this.problem = null
          this.schedule()
        }
        return
      }
      if (take && this.version !== version) return
      this.seen(read.text)
      if (!take && read.text === this.known && (read.bom === true) === this.bom) {
        // Its machine is reached again: what waited for that is saved as any edit is.
        if (this.problem === 'apart') {
          this.problem = null
          this.schedule()
        }
        return
      }
      if (!take && this.dirty) {
        this.problem = 'changed'
        return
      }
      this.taking = true
      try {
        if (this.model.getValue() !== read.text) {
          this.model.pushEditOperations([], [{ range: this.model.getFullModelRange(), text: read.text }], () => null)
        }
        // The model keeps the line ends it was made with: take the disk's too, or a save would write the old ones back.
        const crlf = (read.text.match(/\r\n/g) ?? []).length
        const lf = (read.text.match(/\n/g) ?? []).length - crlf
        if (crlf + lf > 0) this.model.setEOL(crlf > lf ? this.lineEnds.CRLF : this.lineEnds.LF)
        if (this.table) keepOnDisk(this.model, read.text)
        this.known = read.text
        this.taken++
        this.savedVersion = this.model.getAlternativeVersionId()
        this.bom = read.bom === true
        this.dirty = false
        this.problem = null
      } finally {
        this.taking = false
      }
    }).catch(() => { if (take) this.problem = 'unreadable' }).then(() => {
      this.notify()
      this.releaseWhenIdle()
    })
  }

  abandon() {
    clearTimeout(this.timer)
    this.dirty = false
    reportFileEdits()
    this.releaseWhenIdle()
  }
}
