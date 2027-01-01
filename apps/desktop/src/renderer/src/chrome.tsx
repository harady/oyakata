// The window's frame around the panes: the top bar (also the title bar), the sidebar's resizer and
// the borders between split panes.
import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { AppState, VendorAccount, VendorId } from '@oyakata/core'
import type { AppInfo, UpdateStatus } from '../../shared/api'
import { AppMenu } from './appMenu'
import { t } from './i18n'
import { SideToggle } from './rightSidebar'
import { roomText } from './roomText'
import { SettingsDialog } from './settings'
import * as terminals from './terminalPool'
import { loadItem, saveItem } from './storage'

// The sidebar's width, a view preference of this window, like the folded projects.
const SIDEBAR_WIDTH_KEY = 'oyakata.sidebarWidth'
const SIDEBAR_DEFAULT = 240
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 520

/** Keeps the sidebar between its minimum and the smaller of its maximum and half the window. */
function clampSidebar(width: number): number {
  const max = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(window.innerWidth / 2)))
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), max))
}

export function loadSidebarWidth(): number {
  const n = Number(loadItem(SIDEBAR_WIDTH_KEY))
  return Number.isFinite(n) && n > 0 ? clampSidebar(n) : SIDEBAR_DEFAULT
}

function saveSidebarWidth(width: number): void {
  saveItem(SIDEBAR_WIDTH_KEY, String(width))
}

/** The sidebar's right edge: drag to resize, double-click for the default width. */
export function SidebarResizer(props: { width: number; onChange: (width: number) => void }) {
  const start = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = props.width
    let last = startWidth
    document.body.classList.add('resizing-col')
    terminals.holdTerminalSizes(true)
    const move = (ev: MouseEvent) => {
      last = clampSidebar(startWidth + ev.clientX - startX)
      props.onChange(last)
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-col')
      terminals.holdTerminalSizes(false)
      saveSidebarWidth(last)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Sidebar width')}
      aria-valuenow={props.width}
      title={t('Drag to resize the sidebar. Double-click for the default width.')}
      style={{ left: props.width - 3 }}
      onMouseDown={start}
      onDoubleClick={() => {
        props.onChange(SIDEBAR_DEFAULT)
        saveSidebarWidth(SIDEBAR_DEFAULT)
      }}
    />
  )
}

/** The border before a split child. Dragging it moves the border; the change is a fraction of the split. */
/**
 * A border between panes. It is placed from where it was grabbed, so it stays under the pointer
 * and follows it back from where it stopped; a double click gives the panes along it the same size.
 */
export function Divider(props: { direction: 'row' | 'column'; onGrab: () => (movedPx: number, totalPx: number) => void; onEven: () => void }) {
  const horizontal = props.direction === 'row'
  const start = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    const container = e.currentTarget.parentElement?.parentElement
    if (!container) return
    const rect = container.getBoundingClientRect()
    const total = horizontal ? rect.width : rect.height
    if (total <= 0) return
    const grabbed = horizontal ? e.clientX : e.clientY
    let last = grabbed
    const place = props.onGrab()
    document.body.classList.add(horizontal ? 'resizing-col' : 'resizing-row')
    terminals.holdTerminalSizes(true)
    const move = (ev: MouseEvent) => {
      const pos = horizontal ? ev.clientX : ev.clientY
      if (pos === last) return
      place(pos - grabbed, total)
      last = pos
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      document.body.classList.remove('resizing-col', 'resizing-row')
      terminals.holdTerminalSizes(false)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  return (
    <div
      className={`divider divider-${props.direction}`}
      role="separator"
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      title={t('Drag to resize')}
      onDoubleClick={props.onEven}
      onMouseDown={start}
    />
  )
}

/** The app name, a mark on development builds, and a prompt when an update is ready. */
function Brand() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [update, setUpdate] = useState<UpdateStatus>({ kind: 'none' })
  useEffect(() => {
    void window.oyakata.appInfo().then(setInfo)
    void window.oyakata.updateStatus().then(setUpdate)
    return window.oyakata.onUpdateStatus(setUpdate)
  }, [])
  return (
    <>
      <span className="brand">Oyakata</span>
      {info && (
        <span className="app-version" title={`Oyakata ${info.version}`}>
          {info.version}
        </span>
      )}
      {info?.isDevBuild && (
        <span className="dev-mark" title={t('Running from source. Its data is kept apart from the installed app.')}>
          {t('Dev')}
        </span>
      )}
      {update.kind === 'available' && (
        <button className="update-ready" onClick={() => window.oyakata.downloadUpdate()}>
          {t('Update {version} available · Download', { version: update.version })}
        </button>
      )}
      {update.kind === 'downloading' && update.again && (
        <span className="update-ready" role="status" title={t('Oyakata did not restart: the downloaded update was missing or damaged.')}>
          {t('Downloading update {version} again…', { version: update.version })}
        </span>
      )}
      {update.kind === 'ready' && (
        <button
          className="update-ready"
          title={update.missingRoom
            ? t('Oyakata did not restart: there is not enough disk space to install the update.')
            : update.notBegun
            ? t('The update could not be installed, so Oyakata started again in the same version. Press to try again.')
            : t('Sessions resume after the restart. Otherwise the update is installed when you quit.')}
          onClick={() => void terminals.agreeToRestartForUpdate().then((ok) => ok && window.oyakata.restartToUpdate())}
        >
          {update.missingRoom
            ? update.missingOn
              ? t('Free up {size} on {drive} to update · Restart', { size: roomText(update.missingRoom), drive: update.missingOn })
              : t('Free up {size} to update · Restart', { size: roomText(update.missingRoom) })
            : update.notBegun
            ? t('Update not installed · Restart')
            : t('Update {version} ready · Restart', { version: update.version })}
        </button>
      )}
    </>
  )
}

/** The top bar is also the window's title bar on Windows: it drags the window, and the window buttons sit over its right end. */
export function TopBar(props: {
  state: AppState
  update: (fn: (s: AppState) => AppState) => void
  showSettings: boolean
  setShowSettings: (show: boolean) => void
  /** Settings opened from a project's menu: that project's folder. */
  settingsFolder?: string
  /** Settings opened for an agent that was not found: that agent. */
  settingsAgent?: VendorId
  onSignInAccount: (vendor: VendorId, account: VendorAccount) => void
  onNewSession: () => void
  onJump: () => void
  onAgentActivity: () => void
  /** Unset while the pane in use shows no session's folder. */
  onQuickOpen?: () => void
  onFindFileContents?: () => void
  onSwitchBrowser: () => void
  onOtherComputer: () => void
  onShortcuts: () => void
  onSessionResources: () => void
  /** The workbench this window shows, named by the bar so windows can be told apart. */
  workbench: { name: string; color?: string }
}) {
  const { state, update, showSettings, setShowSettings } = props

  return (
    <header className="topbar">
      <AppMenu
        onNewSession={props.onNewSession}
        onJump={props.onJump}
        onAgentActivity={props.onAgentActivity}
        onQuickOpen={props.onQuickOpen}
        onFindFileContents={props.onFindFileContents}
        onSwitchBrowser={props.onSwitchBrowser}
        onOtherComputer={props.onOtherComputer}
        onShortcuts={props.onShortcuts}
        onSessionResources={props.onSessionResources}
        onSettings={() => setShowSettings(true)}
        onCheckForUpdates={() => {
          window.oyakata.checkForUpdates()
          setShowSettings(true)
        }}
      />
      <Brand />
      <span className="window-workbench" title={props.workbench.name}>
        <span className="wb-dot" data-color={props.workbench.color} aria-hidden="true" />
        <span className="window-workbench-name">{props.workbench.name}</span>
      </span>
      <span className="topbar-spacer" />
      <SideToggle />
      {showSettings && <SettingsDialog state={state} update={update} folder={props.settingsFolder} agent={props.settingsAgent} onClose={() => setShowSettings(false)} onSignInAccount={(vendor, account) => { setShowSettings(false); props.onSignInAccount(vendor, account) }} />}
      {window.oyakata.platform === 'linux' && <WindowButtons />}
    </header>
  )
}

/**
 * Linux, where the window has no frame: its buttons at the top bar's right end, where and as
 * Windows draws them over it.
 */
function WindowButtons() {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    void window.oyakata.windowMaximized().then(setMaximized)
    return window.oyakata.onWindowMaximized(setMaximized)
  }, [])
  return (
    <div className="window-buttons">
      <button aria-label={t('Minimize')} title={t('Minimize')} onClick={() => window.oyakata.menuAction('minimize')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <rect x="0" y="4.5" width="10" height="1" fill="currentColor" />
        </svg>
      </button>
      <button aria-label={maximized ? t('Restore') : t('Maximize')} title={maximized ? t('Restore') : t('Maximize')} onClick={() => window.oyakata.menuAction('maximize')}>
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="2.5" width="7" height="7" />
            <path d="M2.5 2.5V0.5h7v7h-2" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button className="close" aria-label={t('Close')} title={t('Close')} onClick={() => window.oyakata.menuAction('close')}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" stroke="currentColor">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  )
}
