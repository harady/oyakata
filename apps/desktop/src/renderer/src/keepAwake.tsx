// Keep the computer awake: the chip at the right end of the bottom bar and
// the same choice in Settings. The main process does the holding (main/keepAwake.ts).

import { useEffect, useState } from 'react'
import { KEEP_AWAKE_CHOICES, keepAwakeMode, updateSettings, type AppState, type KeepAwakeMode } from '@oyakata/core'
import type { KeepAwakeStatus } from '../../shared/api'
import { ChipMenu, MenuItem, MenuList } from './agents'
import { t } from './i18n'

type Update = (fn: (s: AppState) => AppState) => void

const DETAIL: Record<KeepAwakeMode, string> = {
  on: 'Always, while Oyakata is open',
  agent: 'While an agent is working, not while it waits for your answer',
  off: 'Let the computer sleep as usual',
}

/** What happens to the display (see `keepAwakeBlocker` in @oyakata/core). */
const displayNote = (): string =>
  window.oyakata.platform === 'win32' ? t('The display stays on too while the computer is kept awake.') : t('The display may still turn off.')

function setMode(update: Update, mode: KeepAwakeMode): void {
  update((s) => updateSettings(s, { keepAwake: mode }))
  window.oyakata.setKeepAwake(mode)
}

/** Whether the computer is held awake right now. */
function useKeepAwakeActive(): boolean {
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null)
  useEffect(() => {
    let live = true
    void window.oyakata.keepAwakeStatus().then((s) => live && setStatus(s))
    const off = window.oyakata.onKeepAwakeStatus(setStatus)
    return () => {
      live = false
      off()
    }
  }, [])
  return status?.active ?? false
}

export function KeepAwakeChip(props: { state: AppState; update: Update }) {
  const mode = keepAwakeMode(props.state.settings)
  const active = useKeepAwakeActive()
  const label = t(KEEP_AWAKE_CHOICES.find((c) => c.id === mode)!.label)
  const state = active ? t('Keeping the computer awake') : t('Not keeping the computer awake')
  return (
    <ChipMenu
      className={`keep-awake ${active ? 'active' : ''}`}
      label={`☕ ${label}`}
      title={t('{title}: {mode} · {state}. {note}', { title: t('Keep computer awake'), mode: label, state, note: displayNote() })}
    >
      {(close) => (
        <MenuList>
          {KEEP_AWAKE_CHOICES.map((c) => (
            <MenuItem
              key={c.id}
              label={t(c.label)}
              detail={t(DETAIL[c.id])}
              checked={c.id === mode}
              onPick={() => {
                setMode(props.update, c.id)
                close()
              }}
            />
          ))}
        </MenuList>
      )}
    </ChipMenu>
  )
}

/** The row in Settings > General. */
export function KeepAwakeSetting(props: { settings: AppState['settings']; update: Update }) {
  const mode = keepAwakeMode(props.settings)
  return (
    <div className="setting" data-setting="keep-awake" tabIndex={-1}>
      <span className="setting-name" id="keep-awake-label">
        {t('Keep computer awake')}
      </span>
      <div>
        <div className="segmented" role="radiogroup" aria-labelledby="keep-awake-label">
          {KEEP_AWAKE_CHOICES.map((c) => (
            <button key={c.id} role="radio" aria-checked={c.id === mode} className={c.id === mode ? 'on' : ''} title={t(DETAIL[c.id])} onClick={() => setMode(props.update, c.id)}>
              {t(c.label)}
            </button>
          ))}
        </div>
        <p className="hint">
          {t('Agent keeps the computer from sleeping while an agent is working, but not while it waits for your answer.')} {displayNote()}
        </p>
      </div>
    </div>
  )
}
