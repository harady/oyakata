// The message box's pickers and ＋ menu. Typing `/` lists the agent's
// commands and skills (`$` in Codex, its skills alone), `@` the files of the session's folder, `#` its repository's pull
// requests and issues (on the computer); arrows move,
// Enter or Tab picks, Esc closes. The ＋ menu attaches files or starts either
// picker. The lists come from the main process and are kept while the box is shown.

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { applyPick, builtInCommands, enterPicksCommand, messageOpensOwnScreen, pickerTrigger, groupCommands, rankFiles, rankReferences, referenceToken, runsChatOnly, sessionMentions, vendorById, withFolderMentions, type CommandItem, type GithubReference, type MobileQuickCommand, type PickerTrigger, type Session } from '@oyakata/core'
import { t } from './i18n'
import { chatTerminal } from './chatTerminal'
import { onPointerMoved } from './pointerMoved'
import { sessionsSource } from './terminalState'

/** A folder's file list is read again when the picker opens after this long. */
const FILES_FRESH_MS = 30_000
/** The same on a phone, where the whole list comes over the network (about 1 MB for a large folder). */
const PHONE_FILES_FRESH_MS = 5 * 60_000

type Item = { key: string; token: string; label: string; detail?: string; kind: 'command' | 'skill' | 'session' | 'file' | 'quick' | 'reference'; opensInTerminal?: boolean }

export interface Picker {
  includeFolders: boolean
  trigger: PickerTrigger | null
  items: Item[]
  index: number
  setIndex: (i: number) => void
  pick: (item: Item) => void
  /** Handles the picker's keys; true when it took the key. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean
  /** Follows the caret, so the picker knows what is being typed. */
  onCaret: () => void
  /** Tells the picker where the caret is about to be, for text put in the box from outside it. */
  caretAt: (at: number) => void
  /** Whether the command this text sends opens the agent's own screen. */
  opensInTerminal: (text: string) => boolean
}

export function usePicker(session: Session, text: string, setText: (value: string) => void, box: RefObject<HTMLTextAreaElement | null>, localCodex: boolean, onExport?: () => void, mode: 'chat' | 'references' | 'off' = 'chat'): Picker {
  const [caret, setCaret] = useState(text.length)
  // Null until one is moved to: the list's preferred one is highlighted.
  const [index, setIndex] = useState<number | null>(null)
  // Whether a candidate was chosen with the arrows or the mouse since the query last changed.
  const [chosen, setChosen] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [commands, setCommands] = useState<CommandItem[]>([])
  const [commandsRead, setCommandsRead] = useState(0)
  const [quick, setQuick] = useState<MobileQuickCommand[]>([])
  const [files, setFiles] = useState<string[] | null>(null)
  // The folder's pull requests and issues, for the folder they were read for.
  const [references, setReferences] = useState<{ cwd: string; list: GithubReference[] } | null>(null)
  const includeFolders = session.vendor === 'claude'
  const paths = useMemo(() => files && includeFolders ? withFolderMentions(files) : files, [files, includeFolders])
  const filesAt = useRef(0)
  // While the folder's files are being read for the first time, for an `@` that has no list yet.
  const filesComing = useRef(false)

  // Esc closes the picker until the text changes.
  const found = mode === 'off' || dismissed === text ? null : pickerTrigger(text.slice(0, caret), session.vendor === 'codex')
  const trigger = mode === 'chat' || found?.kind === 'reference' ? found : null

  // Look up saved lines once per opening, so edits on the computer reach an open phone chat.
  const offerQuick = trigger?.kind === 'command' && trigger.start === 0 && chatTerminal().can?.('quick-commands')
  useEffect(() => {
    if (!offerQuick) return
    let current = true
    void chatTerminal().quickCommands?.(session.id).then((lines) => {
      if (current) setQuick(lines)
    }, () => {}) // The agent's own commands still work. Try again on the next slash.
    return () => {
      current = false
      setQuick([])
    }
  }, [offerQuick, session.id])

  const listsCommands = trigger?.kind === 'command' || trigger?.kind === 'skill'
  // Read at each opening, so that one just written is there; what was read before shows until then.
  useEffect(() => {
    if (!listsCommands) return
    let current = true
    void window.oyakata.composerCommands(session.vendor, session.cwd, session.id).then((list) => {
      if (current) setCommands(list)
    }, () => {}) // Asked again at the next "/".
    return () => {
      current = false
    }
  }, [listsCommands, commandsRead, session.vendor, session.cwd, session.id])
  useEffect(() => {
    if (trigger?.kind === 'file' && (files === null || Date.now() - filesAt.current > (chatTerminal().remote ? PHONE_FILES_FRESH_MS : FILES_FRESH_MS))) {
      filesAt.current = Date.now()
      filesComing.current = true
      void window.oyakata.composerFiles(session.cwd, session.id).then(setFiles, () => setFiles(null)) // Asked again at the next "@".
        .finally(() => { filesComing.current = false })
    }
  }, [trigger?.kind, files, session.cwd, session.id])
  // The main process reads GitHub at most once a minute for a repository, whatever is typed; a
  // folder not on GitHub (or without gh) has none, and the picker then never opens. Not on a phone.
  const wantsReferences = trigger?.kind === 'reference' && !chatTerminal().remote
  useEffect(() => {
    if (!wantsReferences) return
    let current = true
    void window.oyakata.githubReferences(session.cwd).then((reply) => {
      if (current) setReferences({ cwd: session.cwd, list: reply.ok ? reply.references : [] })
    }, () => {})
    return () => {
      current = false
    }
  }, [wantsReferences, session.cwd])
  // A chat with no terminal says which skills and commands it takes once it has started, and when
  // they change: an open list is read again.
  useEffect(
    () => mode === 'chat' ? window.oyakata.onStreamEvent((id, event) => {
      if (id === session.id && event.kind === 'commands') setCommandsRead((n) => n + 1)
    }) : undefined,
    [session.id, mode],
  )

  let items: Item[] = []
  let preferred = 0
  if (trigger && listsCommands) {
    const seen = new Set<string>()
    // A chat with no terminal offers no command that opens the agent's own screen (its model,
    // its settings…): the chips change what they would, and there is no screen to answer in.
    const chatOnly = runsChatOnly(session)
    // The app describes the built-in commands, in the user's language; the user's own commands
    // and skills say what they do in their authors' words.
    const builtIn = builtInCommands(session.vendor).map((c) => ({
      ...c,
      description: c.description ? t(c.description) : undefined,
      opensInTerminal: localCodex && c.name === 'status' ? false : c.opensInTerminal,
    }))
    const side: CommandItem[] = session.vendor === 'codex' && !chatTerminal().remote
      ? [{ name: 'side', description: t('Ask a side question in a fork beside this chat'), kind: 'command' }]
      : []
    const save: CommandItem[] = onExport
      ? [{ name: 'export', description: t('Save messages and commands as Markdown, without tool output'), kind: 'command' }]
      : []
    const all = [...side, ...save, ...builtIn, ...commands].filter((c) => !seen.has(c.token ?? c.name) && seen.add(c.token ?? c.name) && !(chatOnly && c.opensInTerminal) &&
      // Codex's own /new is done by the window of the computer.
      !(chatOnly && chatTerminal().remote && session.vendor === 'codex' && c.name === 'new'))
    // After a space, `/` is for a skill; a command only works at the start of a message.
    const allowed = trigger.start === 0 && trigger.kind === 'command' ? all : all.filter((c) => c.kind === 'skill')
    const grouped = groupCommands(allowed, trigger.query)
    preferred = grouped.preferred
    items = grouped.items.map((c) => ({
      key: `${c.kind}:${c.name}`,
      token: c.token ?? `/${c.name}`,
      label: c.token ?? `/${c.name}`,
      detail: c.description,
      kind: c.kind,
      opensInTerminal: c.opensInTerminal,
    }))
    if (offerQuick && quick.length) {
      const query = trigger.query.toLowerCase()
      // Keep saved names separate: two projects' global and local commands can share a name.
      const saved = quick.flatMap(({ name, command }, i) =>
        name.toLowerCase().includes(query) || command.toLowerCase().includes(query)
          ? [{ key: `quick:${i}`, kind: 'quick' as const, label: name, detail: command, token: command }]
          : [],
      )
      if (query && items.length) preferred += saved.length
      items = [...saved, ...items]
    }
  } else if (trigger?.kind === 'file') {
    const found = rankFiles(paths ?? [], trigger.query).map((path): Item => ({
      key: `file:${path}`,
      token: `@${path.endsWith('/') ? path.slice(0, -1) : path}`,
      label: path,
      kind: 'file',
    }))
    // Not before the files have come: Enter would take a session for a file not listed yet.
    const sessions = paths === null ? [] : sessionMentions(sessionsSource(), session.id, trigger.query).map((s): Item => ({
      key: `session:${s.id}`,
      token: s.token,
      label: s.title,
      detail: vendorById(s.vendor).label,
      kind: 'session',
    }))
    items = [...sessions, ...found]
    // A file stays the first choice, as before, unless what was typed only begins a session's name.
    const q = trigger.query.toLowerCase()
    const namesSession = q !== '' && sessions[0]?.label.toLowerCase().startsWith(q) && !found[0]?.label.toLowerCase().split('/').filter(Boolean).pop()?.startsWith(q)
    preferred = found.length && !namesSession ? sessions.length : 0
  }
  else if (trigger?.kind === 'reference' && wantsReferences && references?.cwd === session.cwd) {
    items = rankReferences(references.list, trigger.query).map((r): Item => ({
      key: `${r.kind}:${r.number}`,
      token: referenceToken(r),
      label: `#${r.number} ${r.title}`,
      detail: `${r.kind === 'pull' ? t('Pull request') : t('Issue')} · ${t(r.state === 'open' ? 'open' : r.state === 'merged' ? 'merged' : 'closed')}`,
      kind: 'reference',
    }))
  }
  const open = trigger !== null && items.length > 0
  const at = Math.min(index ?? preferred, Math.max(0, items.length - 1))

  // A new query starts at its preferred candidate.
  useEffect(() => {
    setIndex(null)
    setChosen(false)
  }, [trigger?.kind, trigger?.query])

  const pick = (item: Item) => {
    if (!trigger) return
    const next = applyPick(text, caret, trigger, item.token, paths ?? [])
    if (onExport && item.key === 'command:export' && next.text.trim() === '/export') {
      setDismissed(text)
      onExport()
      return
    }
    setText(next.text)
    setCaret(next.caret)
    // The caret goes after the pick as the box shows it, not on a later frame: a frame can be
    // held back for long, and the caret moved then would undo what was done in the box meanwhile
    // (text selected to delete it would be left in place).
    caretAfterRender.current = next.caret
  }
  const caretAfterRender = useRef<number | null>(null)
  useLayoutEffect(() => {
    const at = caretAfterRender.current
    if (at === null) return
    caretAfterRender.current = null
    box.current?.focus()
    box.current?.setSelectionRange(at, at)
  })

  return {
    includeFolders,
    trigger: open ? trigger : null,
    items: open ? items : [],
    index: at,
    setIndex: (i) => {
      setIndex(i)
      setChosen(true)
    },
    pick,
    onCaret: () => setCaret(box.current?.selectionStart ?? text.length),
    caretAt: setCaret,
    onKeyDown: (e) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return false
      // Enter right after an `@`, before its list has come, was meant for the list: nothing is sent.
      if (trigger?.kind === 'file' && files === null && filesComing.current && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        return true
      }
      if (!open) return false
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setIndex((at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
        setChosen(true)
        return true
      }
      if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
        const item = items[at]
        // Enter does not turn what was typed into a command of another name: it sends it as typed.
        // A candidate chosen with the arrows or the mouse is picked, as Tab does.
        if (e.key === 'Enter' && item && item.kind !== 'quick' && !chosen && listsCommands && !enterPicksCommand(item.token.slice(1), trigger?.query ?? '')
          // A skill named in full after a `/`, which Codex would take for words, is picked: its `$` name goes in.
          && !(trigger?.kind === 'command' && item.token.startsWith('$') && item.token.slice(1).toLowerCase() === trigger.query.toLowerCase())) return false
        e.preventDefault()
        if (item) pick(item)
        return true
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setDismissed(text)
        return true
      }
      return false
    },
    opensInTerminal: (value) => {
      return !runsChatOnly(session) && messageOpensOwnScreen(session.vendor, value)
    },
  }
}

/** The picker's list, above the message box. */
export function PickerList(props: { picker: Picker }) {
  const { picker } = props
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [picker.index])
  if (!picker.trigger) return null
  return (
    <ul className="picker" role="listbox" ref={list} aria-label={picker.trigger.kind === 'file' ? t(picker.includeFolders ? 'Files and folders' : 'Files') : picker.trigger.kind === 'reference' ? t('Pull requests and issues') : t('Commands and skills')}>
      {picker.items.map((item, i) => (
        <Fragment key={item.key}>
          {item.kind !== picker.items[i - 1]?.kind && (item.kind !== 'file' || i > 0) && (
            <li className="picker-heading" role="presentation">
              {item.kind === 'quick' ? t('Quick commands') : item.kind === 'skill' ? t('Skills') : item.kind === 'command' ? t('Commands')
                : item.kind === 'session' ? t('Sessions') : item.kind === 'reference' ? t('Pull requests and issues') : t(picker.includeFolders ? 'Files and folders' : 'Files')}
            </li>
          )}
          <li
            role="option"
            aria-selected={i === picker.index}
            className={i === picker.index ? 'on' : ''}
            onMouseMove={onPointerMoved(() => {
              if (i !== picker.index) picker.setIndex(i)
            })}
            // Keep the box focused, so the pick lands where the caret is.
            onMouseDown={(e) => {
              e.preventDefault()
              picker.pick(item)
            }}
          >
            <span className="picker-label">{item.label}</span>
            {item.detail && <span className="picker-detail">{item.detail}</span>}
          </li>
        </Fragment>
      ))}
    </ul>
  )
}

/**
 * On a phone: a button to take a photo or choose one from the library (the page's own file chooser, which
 * offers the camera). What is chosen goes to `onPick`, to be sent to the computer by the message box.
 */
export function PhotoButton(props: { disabled: boolean; files?: boolean; onPick: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const label = props.files ? t('Add a photo or file') : t('Add a photo')
  return (
    <div className="plus">
      <button type="button" className="plus-button photo-button" disabled={props.disabled} aria-label={label} title={label} onClick={() => input.current?.click()}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" />
          <circle cx="12" cy="13" r="3.4" />
        </svg>
      </button>
      <input
        ref={input}
        type="file"
        accept={props.files ? undefined : 'image/*'}
        multiple
        hidden
        aria-label={label}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) props.onPick(files)
        }}
      />
    </div>
  )
}

/** The ＋ at the left of the message box: attach files, or start the `/` or `@` picker. */
export function PlusMenu(props: {
  disabled: boolean
  includeFolders: boolean
  onAttach: () => void
  onAddFolder?: () => void
  onInsert: (sigil: '/' | '@') => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false)
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  const choose = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  const addFolder = props.onAddFolder && choose(props.onAddFolder)
  return (
    <div className="plus" ref={root}>
      <button type="button" className="plus-button" disabled={props.disabled} aria-label={t('Add')} title={t('Add')} aria-expanded={open} onClick={() => setOpen(!open)}>
        +
      </button>
      {open && (
        <ul className="plus-menu" role="menu">
          <li role="menuitem" onClick={choose(props.onAttach)}>
            {t('Add files or photos…')}
          </li>
          {addFolder && <li role="menuitem" tabIndex={0} onClick={addFolder} onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            addFolder()
          }}>
            {t('Add working folder…')}
          </li>}
          <li role="menuitem" onClick={choose(() => props.onInsert('/'))}>
            {t('Commands and skills')} <kbd>/</kbd>
          </li>
          <li role="menuitem" onClick={choose(() => props.onInsert('@'))}>
            {t(props.includeFolders ? 'Mention a file or folder' : 'Mention a file')} <kbd>@</kbd>
          </li>
        </ul>
      )}
    </div>
  )
}
