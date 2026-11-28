// The app's menu: a ☰ at the left of the top bar instead of a menu bar, as in
// the Claude desktop app and VS Code's compact menu (Orca has the same under
// a ⋯). Each group opens to the side when pointed at, as there.

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { MenuAction } from '../../shared/api'

type Item = { label: string; keys?: string; run: () => void } | 'separator'

/** The window's own commands, sent to the main process. */
const win = (action: MenuAction) => () => window.oyakata.menuAction(action)

export function AppMenu(props: { onNewSession: () => void; onSettings: () => void; onCheckForUpdates: () => void }) {
  const [open, setOpen] = useState(false)
  const [group, setGroup] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const groups: { name: string; items: Item[] }[] = [
    {
      name: 'File',
      items: [
        { label: 'New session', run: props.onNewSession },
        'separator',
        { label: 'Settings…', keys: 'Ctrl+,', run: props.onSettings },
        'separator',
        { label: 'Quit', run: win('quit') },
      ],
    },
    {
      name: 'Edit',
      items: [
        { label: 'Undo', keys: 'Ctrl+Z', run: win('undo') },
        { label: 'Redo', keys: 'Ctrl+Y', run: win('redo') },
        'separator',
        { label: 'Cut', keys: 'Ctrl+X', run: win('cut') },
        { label: 'Copy', keys: 'Ctrl+C', run: win('copy') },
        { label: 'Paste', keys: 'Ctrl+V', run: win('paste') },
        { label: 'Select all', keys: 'Ctrl+A', run: win('selectAll') },
      ],
    },
    {
      name: 'View',
      items: [
        { label: 'Zoom in', keys: 'Ctrl+=', run: win('zoomIn') },
        { label: 'Zoom out', keys: 'Ctrl+-', run: win('zoomOut') },
        { label: 'Actual size', keys: 'Ctrl+0', run: win('resetZoom') },
        'separator',
        { label: 'Full screen', keys: 'F11', run: win('fullScreen') },
        'separator',
        { label: 'Reload', run: win('reload') },
        { label: 'Developer tools', keys: 'Ctrl+Shift+I', run: win('devTools') },
      ],
    },
    {
      name: 'Window',
      items: [
        { label: 'Minimize', run: win('minimize') },
        { label: 'Maximize', run: win('maximize') },
        'separator',
        { label: 'Close window', run: win('close') },
      ],
    },
    {
      name: 'Help',
      items: [
        { label: 'Check for updates…', run: props.onCheckForUpdates },
        { label: 'About Oyakata', run: win('about') },
      ],
    },
  ]

  const close = () => {
    setOpen(false)
    setGroup(null)
  }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close()
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [open])

  // Pressing a menu item must not take the focus from the field it acts on (Copy, Paste…).
  const keepFocus = (e: ReactMouseEvent) => e.preventDefault()
  const current = groups.find((g) => g.name === group)

  return (
    <div className="app-menu" ref={ref}>
      <button
        className="app-menu-button"
        aria-label="Menu"
        title="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={keepFocus}
        onClick={() => (open ? close() : setOpen(true))}
      >
        ☰
      </button>
      {open && (
        <div className="app-menu-pop" role="menu" aria-label="Menu">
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
                    {item.keys && <span className="mi-hint">{item.keys}</span>}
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

/**
 * Shortcuts the menu shows, handled here because the window has no menu bar
 * to carry them. Ctrl+R, Ctrl+W and Ctrl+N are left to the terminals, where
 * shells and agents use them.
 */
export function useAppShortcuts(onSettings: () => void): void {
  const settingsRef = useRef(onSettings)
  settingsRef.current = onSettings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey && !e.altKey && !e.metaKey
      let action: MenuAction | 'settings' | null = null
      if (ctrl && !e.shiftKey && e.key === ',') action = 'settings'
      else if (ctrl && (e.key === '=' || e.key === '+')) action = 'zoomIn'
      else if (ctrl && !e.shiftKey && e.key === '-') action = 'zoomOut'
      else if (ctrl && !e.shiftKey && e.key === '0') action = 'resetZoom'
      else if (ctrl && e.shiftKey && (e.key === 'I' || e.key === 'i')) action = 'devTools'
      else if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'F11') action = 'fullScreen'
      if (!action) return
      e.preventDefault()
      e.stopPropagation()
      if (action === 'settings') settingsRef.current()
      else window.oyakata.menuAction(action)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
