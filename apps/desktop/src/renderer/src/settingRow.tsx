// One row of the settings: its name and what it does on the left, its control at the right end,
// and one line under it all. Every group of the settings is made of these, so they read alike.
// Where there is no room for both, the control goes under the name.

import { useId, type KeyboardEvent, type ReactNode } from 'react'

/** What the search in the settings finds and scrolls to (`name`), and puts the keyboard on. */
export const settingTarget = (name: string) => ({ 'data-setting': name, tabIndex: -1 })

/** Enter confirming a conversion belongs to the input method, even when only key code 229 says so. */
export function confirmsEntry(e: KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229
}

export function blurOnEnter(e: KeyboardEvent<HTMLInputElement>): void {
  if (confirmsEntry(e)) e.currentTarget.blur()
}

interface RowProps {
  name: ReactNode
  /** What the setting does, under its name. */
  note?: ReactNode
  /** How it stands now, under its name: where it is, whether it is signed in. */
  state?: ReactNode
  /** What a row shows over its whole width, under the name and the control: a result, a list. */
  below?: ReactNode
  className?: string
  'data-setting'?: string
  tabIndex?: number
}

export function SettingRow(props: RowProps & {
  /** The control the name belongs to, when it is one field. */
  htmlFor?: string
  /** For a control that names itself by the row's name (`aria-labelledby`). */
  nameId?: string
  title?: string
  children?: ReactNode
}) {
  const { name, note, state, below, className, htmlFor, nameId, title, children, ...target } = props
  return (
    <div className={className ? `setting ${className}` : 'setting'} {...target}>
      <div className="setting-about">
        {htmlFor
          ? <label className="setting-name" htmlFor={htmlFor} title={title}>{name}</label>
          : <span className="setting-name" id={nameId} title={title}>{name}</span>}
        {state}
        {note != null && <p className="hint setting-note">{note}</p>}
      </div>
      {children && <div className="setting-control">{children}</div>}
      {below != null && <div className="setting-below">{below}</div>}
    </div>
  )
}

/** A setting that is on or off. With `says`, the name is what it is about and `says` is what is turned on. */
export function SwitchRow(props: RowProps & {
  says?: ReactNode
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  const { name, says, note, state, below, className, checked, disabled, onChange, ...target } = props
  const id = useId()
  return (
    <div className={className ? `setting ${className}` : 'setting'} {...target}>
      <div className="setting-about">
        {says == null
          ? <label className="setting-name" htmlFor={id}>{name}</label>
          : <><span className="setting-name">{name}</span><label className="setting-says" htmlFor={id}>{says}</label></>}
        {state}
        {note != null && <p className="hint setting-note" id={`${id}-note`}>{note}</p>}
      </div>
      <div className="setting-control">
        <input type="checkbox" className="switch" id={id} aria-describedby={note != null ? `${id}-note` : undefined}
          checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      </div>
      {below != null && <div className="setting-below">{below}</div>}
    </div>
  )
}
