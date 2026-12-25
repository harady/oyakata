// The workbenches put away whole, in the archive at the end of the sidebar: a row for each, with its
// name, its color and when it was put away, that opens to show its sessions. Its menu (right-click)
// brings it back as it was, or removes it.

import { Fragment, useCallback, useState, type ReactNode } from 'react'
import type { ArchivedJob, Session } from '@oyakata/core'
import { dateLocale, t } from './i18n'
import { PaneActionsMenu } from './menus'
import { isMenuKey } from './popup'

/** A day, by this computer's clock: the year too once it is not this one. */
export function dayOf(at: number): string {
  const day = new Date(at)
  const year = day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }
  return day.toLocaleDateString(dateLocale(), { ...year, month: 'numeric', day: 'numeric' })
}

export function ArchivedWorkbenches(props: {
  jobs: readonly ArchivedJob[]
  isOpen: (id: string) => boolean
  onToggle: (id: string) => void
  row: (session: Session) => ReactNode
  onRestore: (id: string) => void
  onRemove: (id: string) => void
  /** What was picked with the keyboard may take this row away. */
  onKeysLeave: (row: HTMLElement) => void
}) {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; from: HTMLElement; keys?: true } | null>(null)
  const close = useCallback(() => setMenu(null), [])
  const pick = (fn: (id: string) => void) => () => {
    if (!menu) return
    if (menu.keys) {
      menu.from.focus()
      props.onKeysLeave(menu.from)
    }
    fn(menu.id)
  }
  const chosen = menu && props.jobs.find((j) => j.workbench.id === menu.id)?.workbench
  return (
    <>
      <ul className="workbench-list archived-workbenches" aria-label={t('Archived workbenches')}>
        {props.jobs.map(({ workbench: w, sessions }) => {
          const open = sessions.length > 0 && props.isOpen(w.id)
          return (
            <Fragment key={w.id}>
              <li>
                <button
                  className="workbench"
                  aria-expanded={sessions.length ? open : undefined}
                  title={sessions.length ? t('Click to see its sessions. Right-click to restore it.') : t('Right-click to restore it.')}
                  onClick={() => props.onToggle(w.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({ id: w.id, x: e.clientX, y: e.clientY, from: e.currentTarget })
                  }}
                  aria-keyshortcuts="Shift+F10 ContextMenu"
                  onKeyDown={(e) => {
                    if (!isMenuKey(e)) return
                    e.preventDefault()
                    const { left, bottom } = e.currentTarget.getBoundingClientRect()
                    setMenu({ id: w.id, x: left, y: bottom, from: e.currentTarget, keys: true })
                  }}
                >
                  <span className="chevron" aria-hidden="true">{sessions.length ? (open ? '⌄' : '›') : ''}</span>
                  <span className="wb-dot" data-color={w.color} aria-hidden="true" />
                  <span className="wb-name">{w.name}</span>
                  <time className="wb-archived-at" dateTime={new Date(w.archivedAt).toISOString()}>{dayOf(w.archivedAt)}</time>
                </button>
              </li>
              {open && (
                <li className="wb-sessions">
                  <ul className="sessions">{sessions.map(props.row)}</ul>
                </li>
              )}
            </Fragment>
          )
        })}
      </ul>
      {menu && chosen && (
        <PaneActionsMenu
          target={{ tab: null, x: menu.x, y: menu.y, from: menu.from }}
          label={chosen.name}
          actions={[
            { label: t('Restore workbench'), run: pick(props.onRestore) },
            { label: t('Remove…'), run: pick(props.onRemove) },
          ]}
          onClose={close}
        />
      )}
    </>
  )
}
