// The app's menu: a ☰ at the left of the top bar instead of a menu bar, like
// VS Code's compact menu. Each group opens to the side when pointed at.

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { matchAppShortcut } from './shortcutChoices'
import { keysForPlatform, isMac, matchShortcut, PROBLEM_REPORTS_URL, repeatsWhileHeld, type ShortcutId } from '@oyakata/core'
import type { MenuAction } from '../../shared/api'
import { t } from './i18n'
import { openInBrowser } from './browserOpen'
import { toggleSide } from './rightSidebar'
import { requestChangesFind } from './changesFind'
import { requestBrowserFind } from './browser'
import { editsLines, requestEditorFind, requestMarkdownPreview } from './fileEditor'
import { moveFocusArea, trackAreaFocus } from './focusAreas'
import { addsCursor } from './paneFocus'
import { shellRunsFullScreen } from './terminalPool'
import { WorktreeCleanup } from './worktreeCleanup'
import { stepPageUnderPointer } from './browser'

type Item = { label: string; keys?: string; run: () => void } | 'separator'

/** The window's own commands, sent to the main process. */
const win = (action: MenuAction) => () => window.oyakata.menuAction(action)

export function AppMenu(props: {
  onNewSession: () => void
  onJump: () => void
  onAgentActivity: () => void
  onQuickOpen?: () => void
  onFindFileContents?: () => void
  onSwitchBrowser: () => void
  onOtherComputer: () => void
  onShortcuts: () => void
  onSessionResources: () => void
  onSettings: () => void
  onCheckForUpdates: () => void
}) {
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [showCleanup, setShowCleanup] = useState(false)

  const groups: { name: string; items: Item[] }[] = [
    {
      name: t('File'),
      items: [
        { label: t('New session'), keys: 'Ctrl+N', run: props.onNewSession },
        { label: t('Jump to a session…'), keys: 'Ctrl+J', run: props.onJump },
        // Only while the pane in use shows a session's folder.
        ...(props.onQuickOpen ? [{ label: t('Open a file…'), keys: 'Ctrl+P', run: props.onQuickOpen }] : []),
        ...(props.onFindFileContents ? [{ label: t('Find text in project files…'), keys: 'Ctrl+Shift+F', run: props.onFindFileContents }] : []),
        'separator',
        { label: t('Settings…'), keys: 'Ctrl+,', run: props.onSettings },
        'separator',
        { label: t('Quit completely'), run: win('quit') },
      ],
    },
    {
      name: t('Edit'),
      items: [
        { label: t('Undo'), keys: 'Ctrl+Z', run: win('undo') },
        { label: t('Redo'), keys: isMac() ? 'Shift+Ctrl+Z' : 'Ctrl+Y', run: win('redo') },
        'separator',
        { label: t('Cut'), keys: 'Ctrl+X', run: win('cut') },
        { label: t('Copy'), keys: 'Ctrl+C', run: win('copy') },
        { label: t('Paste'), keys: 'Ctrl+V', run: win('paste') },
        { label: t('Select all'), keys: 'Ctrl+A', run: win('selectAll') },
      ],
    },
    {
      name: t('View'),
      items: [
        { label: t('Files, changes and history'), keys: 'Ctrl+Shift+L', run: toggleSide },
        // A tab of the app's browser, in the pane in use, to type an address in.
        { label: t('New browser tab'), run: () => openInBrowser('') },
        { label: t('Switch to the browser or back'), run: props.onSwitchBrowser },
        { label: t('Open another computer…'), run: props.onOtherComputer },
        { label: t('Agent activity…'), run: props.onAgentActivity },
        { label: t('Resource manager…'), run: props.onSessionResources },
        'separator',
        { label: t('Zoom in'), keys: 'Ctrl+=', run: win('zoomIn') },
        { label: t('Zoom out'), keys: 'Ctrl+-', run: win('zoomOut') },
        { label: t('Actual size'), keys: 'Ctrl+0', run: win('resetZoom') },
        'separator',
        { label: t('Full screen'), // macOS keeps F11 for showing the desktop; the menu at the top of the screen has its usual keys.
          keys: isMac() ? '⌃⌘F' : 'F11', run: win('fullScreen') },
        'separator',
        { label: t('Reload'), run: win('reload') },
        { label: t('Developer tools'), keys: 'F12', run: win('devTools') },
        { label: t('Clean up archived worktrees…'), run: () => setShowCleanup(true) },
      ],
    },
    {
      name: t('Window'),
      items: [
        { label: t('Minimize'), run: win('minimize') },
        { label: t('Maximize'), run: win('maximize') },
        'separator',
        { label: t('Close window'), run: win('close') },
      ],
    },
    {
      name: t('Help'),
      // A problem first: a report or its draft and the logs; then help and about this version.
      items: [
        ...(PROBLEM_REPORTS_URL ? [{ label: t('Report a problem…'), run: win('reportProblem') }] : []),
        { label: t('Copy problem report template'), run: win('copyProblemReport') },
        { label: t('Open logs folder'), run: win('logs') },
        { label: t('Save diagnostic bundle…'), run: win('diagnostics') },
        'separator',
        { label: t('Keyboard shortcuts'), keys: 'Ctrl+/', run: props.onShortcuts },
        'separator',
        { label: t('About Oyakata'), run: win('about') },
        { label: t('Check for updates…'), run: props.onCheckForUpdates },
      ],
    },
  ]

  const close = () => {
    setOpen(false)
    setGroup(null)
  }
  useEffect(() => {
    if (!open) return
    // Taken first: Esc closes the menu and must not reach a terminal, where it would stop the agent.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.stopPropagation()
      close()
    }
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [open])

  // Pressing a menu item must not take the focus from the field it acts on (Copy, Paste…).
  const keepFocus = (e: ReactMouseEvent) => e.preventDefault()
  const current = groups.find((g) => g.name === group)

  return (
    <div className="app-menu" ref={ref}>
      {showCleanup && <WorktreeCleanup onClose={() => setShowCleanup(false)} />}
      <button
        className="app-menu-button"
        aria-label={t('Menu')}
        title={t('Menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={keepFocus}
        onClick={() => (open ? close() : setOpen(true))}
      >
        ☰
      </button>
      {open && (
        <div className="app-menu-pop" role="menu" aria-label={t('Menu')}>
          {groups.map((g) => (
            <button
              key={g.name}
              className={`app-menu-item ${group === g.name ? 'on' : ''}`}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={group === g.name}
              onMouseDown={keepFocus}
              onMouseEnter={() => setGroup(g.name)}
              onClick={() => setGroup(g.name)}
            >
              <span>{g.name}</span>
              <span className="mi-arrow" aria-hidden="true">
                ›
              </span>
            </button>
          ))}
          {current && (
            <div className="app-menu-pop app-menu-sub" role="menu" aria-label={current.name} style={{ top: groups.indexOf(current) * 30 }}>
              {current.items.map((item, i) =>
                item === 'separator' ? (
                  <hr key={i} />
                ) : (
                  <button
                    key={item.label}
                    className="app-menu-item"
                    role="menuitem"
                    onMouseDown={keepFocus}
                    onClick={() => {
                      close()
                      item.run()
                    }}
                  >
                    <span>{item.label}</span>
                    {item.keys && <span className="mi-hint">{keysForPlatform(item.keys)}</span>}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Whether a dialog or palette is open, which keys then act on. */
export function hasOverlay(): boolean {
  return document.querySelector('dialog:modal, .modal-backdrop, .palette-overlay') !== null
}

/** The window's own shortcuts, which go to the main process. */
const WINDOW_ACTIONS: Partial<Record<ShortcutId, MenuAction>> = {
  zoomIn: 'zoomIn',
  zoomOut: 'zoomOut',
  resetZoom: 'resetZoom',
  fullScreen: 'fullScreen',
  devTools: 'devTools',
}

/**
 * The app's keyboard shortcuts (core's SHORTCUTS), handled here for the whole window, as it
 * has no menu bar to carry them. They come before the terminals and boxes: a shortcut is the
 * app's even while a terminal has the keyboard. `actions` says what each does now; one with
 * no action here is left to whatever has the keyboard.
 */
export function useAppShortcuts(actions: Partial<Record<ShortcutId, (key?: string) => void>>): void {
  const ref = useRef(actions)
  ref.current = actions
  useEffect(() => {
    trackAreaFocus()
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.hasAttribute('data-shortcut-capture')) return
      const id = matchAppShortcut(e)
      if (!id) return
      // The bracket chords are control input in a terminal (Escape and Group Separator).
      if ((id === 'conversationBack' || id === 'conversationForward') &&
          e.target instanceof Element && e.target.closest('.xterm')) return
      // An image shown large takes the close key itself (it closes the image, not the tab behind).
      if (id === 'closeTab' && document.querySelector('.image-viewer')) return
      const windowAction = WINDOW_ACTIONS[id]
      // While a dialog or palette is open, keys act on it, not on the sessions behind it.
      if (!windowAction && hasOverlay()) return
      if (id === 'permissionMenu' && requestMarkdownPreview(e.target, e.repeat)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (id === 'findInTerminal' && (requestBrowserFind(e.target) || requestChangesFind(e.target) || requestEditorFind(e.target))) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      // Ctrl+/ comments lines in the editor; keys chosen for the sheet instead open it there too.
      if (id === 'shortcuts' && matchShortcut(e) === id && editsLines(e.target)) return
      if (id === 'clearUnread' && e.target instanceof Element && e.target.closest('.xterm')) return
      // In the editor of a file whose names can be followed, F12 goes to a definition, as in other editors.
      if (id === 'devTools' && e.target instanceof Element && e.target.closest('[data-follows-names] .monaco-editor')) return
      // A full-screen program in a shell (vim, say) may use F6 itself.
      if ((id === 'nextArea' || id === 'previousArea') && shellRunsFullScreen(e.target)) return
      if (addsCursor(e, id, window.oyakata.platform) && e.target instanceof Element && e.target.closest('.monaco-editor')) return
      let key = e.key
      if (id === 'removeHoveredWorkbench') {
        if (e.target instanceof Element && e.target.closest('input, select, textarea:not(.xterm-helper-textarea), [contenteditable]:not([contenteditable=false])')) return
        const row = document.querySelector<HTMLElement>('.workbench-list > [data-removable-workbench]:hover')
        if (!row?.dataset.removableWorkbench) return
        key = row.dataset.removableWorkbench
      }
      const run = ref.current[id]
      if (!windowAction && !run) return
      e.preventDefault()
      e.stopPropagation()
      // Held down, closing and splitting happen once; the repeats go nowhere (not to a terminal either).
      if (e.repeat && !repeatsWhileHeld(id)) return
      if (windowAction) window.oyakata.menuAction(windowAction)
      else run?.(key)
    }
    const moveConversation = (step: -1 | 1, at: { x: number; y: number }) => {
      if (hasOverlay()) return
      // Over a web page the buttons are the page's own, as in a browser.
      if (stepPageUnderPointer(step, at)) return
      ref.current[step === -1 ? 'conversationBack' : 'conversationForward']?.()
    }
    const off = window.oyakata.onConversationHistoryMove(moveConversation)
    // macOS delivers the side buttons to the page instead of BrowserWindow's app-command.
    const onAuxClick = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      moveConversation(e.button === 3 ? -1 : 1, { x: e.clientX, y: e.clientY })
    }
    if (window.oyakata.platform === 'darwin') window.addEventListener('auxclick', onAuxClick, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      off()
      window.removeEventListener('auxclick', onAuxClick, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])
}
