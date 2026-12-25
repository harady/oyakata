// What a session started from the phone runs with, folded under Options: the model, effort and
// permission mode, and the branch its new worktree starts from. The computer says what there is and
// what applies when nothing is chosen (see mobileStart.ts in the core).

import { useEffect, useId, useState } from 'react'
import { effortLabel, type MobileModel, type MobileStart, type MobileStartOptions } from '@oyakata/core'
import { t } from '../i18n'
import { readFromComputer } from './bridge'

/** What was chosen; '' is what the computer does by default. */
export interface StartChosen {
  model: string
  effort: string
  permission: string
  from: string
}
export const NOTHING_CHOSEN: StartChosen = { model: '', effort: '', permission: '', from: '' }

/** What is sent of it: nothing for what was left as it is, and a branch only with a new worktree. */
export function chosenToSend(chosen: StartChosen, worktree: boolean): Pick<MobileStart, 'launch' | 'from'> {
  const { model, effort, permission, from } = chosen
  const launch = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(permission ? { permission } : {}) }
  return { ...(Object.keys(launch).length ? { launch } : {}), ...(worktree && from ? { from } : {}) }
}

/** The branches listed at most: more are found by searching, as on the computer. */
const LISTED_BRANCHES = 30

export function PhoneStartOptions(props: { vendor: string; folder: string; account: string; worktree: boolean; chosen: StartChosen; onChange: (chosen: StartChosen) => void }) {
  const { vendor, folder, account, worktree, chosen, onChange } = props
  const [open, setOpen] = useState(false)
  const [round, setRound] = useState(0)
  const asked = `${vendor}\n${folder}\n${account}`
  // `options` undefined: the computer did not answer.
  const [read, setRead] = useState<{ asked: string; options: MobileStartOptions | undefined } | null>(null)
  // Read only once opened: a start with nothing chosen asks the computer for none of it.
  useEffect(() => {
    if (!open) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const options = (await readFromComputer(`/api/start-options?vendor=${encodeURIComponent(vendor)}&folder=${encodeURIComponent(folder)}${account ? `&account=${encodeURIComponent(account)}` : ''}`)) as MobileStartOptions | undefined
      if (!live) return
      setRead({ asked, options })
      if (options?.renewing) timer = setTimeout(() => void ask(), 2_000)
    }
    void ask()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, vendor, folder, account, asked, round])
  const answered = read?.asked === asked
  const options = answered ? read.options : undefined
  const model = options?.models.find((m) => m.id === chosen.model)
  const permission = options?.permissions.find((p) => p.id === chosen.permission)
  // Said beside the heading, so what was chosen is seen with the options folded too.
  const said = [
    chosen.model && t(model?.label ?? chosen.model),
    chosen.effort && effortLabel(chosen.effort),
    chosen.permission && t(permission?.label ?? chosen.permission),
    worktree && chosen.from,
  ].filter(Boolean).join(' · ')
  return (
    <details className="phone-start-options" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('Options')}{said && <span className="so-said">{said}</span>}</summary>
      {!open ? null : !answered ? <p className="so-note" role="status">{t('Checking…')}</p> : !options ? (
        <p className="so-note" role="status">
          {t('They could not be read from the computer.')}{' '}
          <button type="button" className="mini" onClick={() => { setRead(null); setRound((n) => n + 1) }}>{t('Try again')}</button>
        </p>
      ) : <OptionFields options={options} model={model} permission={permission} worktree={worktree} chosen={chosen} onChange={onChange} />}
    </details>
  )
}

function OptionFields(props: {
  options: MobileStartOptions
  model: MobileModel | undefined
  permission: MobileStartOptions['permissions'][number] | undefined
  worktree: boolean
  chosen: StartChosen
  onChange: (chosen: StartChosen) => void
}) {
  const { options, chosen, onChange } = props
  const { models, permissions, standard, branches } = options
  const detailId = useId()
  const efforts = props.model ?? standard
  const more = models.filter((m) => m.more)
  const modelOption = (m: MobileModel) => <option key={m.id} value={m.id}>{t(m.label)}</option>
  const pickModel = (id: string) => {
    // Another model may not take the same effort: kept only when it does.
    const next = models.find((m) => m.id === id) ?? standard
    onChange({ ...chosen, model: id, effort: next.efforts.includes(chosen.effort) ? chosen.effort : '' })
  }
  return (
    <>
      {models.length > 0 && (
        <label>{t('Model')}
          <select value={chosen.model} onChange={(e) => pickModel(e.currentTarget.value)}>
            <option value="">{standard.model ? t('Default ({model})', { model: t(standard.model) }) : t('Default')}</option>
            {models.filter((m) => !m.more).map(modelOption)}
            {more.length > 0 && <optgroup label={t('Other model')}>{more.map(modelOption)}</optgroup>}
          </select>
        </label>
      )}
      {efforts.efforts.length > 0 && (
        <label>{t('Effort')}
          <select value={chosen.effort} onChange={(e) => onChange({ ...chosen, effort: e.currentTarget.value })}>
            <option value="">{efforts.effort ? t('Default ({effort})', { effort: effortLabel(efforts.effort) }) : t('Default')}</option>
            {efforts.efforts.map((effort) => <option key={effort} value={effort}>{effortLabel(effort)}</option>)}
          </select>
        </label>
      )}
      {permissions.length > 0 && (
        <label>{t('Permissions')}
          <select value={chosen.permission} aria-describedby={props.permission ? detailId : undefined} onChange={(e) => onChange({ ...chosen, permission: e.currentTarget.value })}>
            <option value="">{standard.permission ? t('Default ({mode})', { mode: t(standard.permission) }) : t('Default')}</option>
            {permissions.map((p) => <option key={p.id} value={p.id}>{t(p.label)}</option>)}
          </select>
          {props.permission && <span id={detailId} className="so-note">{t(props.permission.detail)}</span>}
        </label>
      )}
      {props.worktree && branches && <BranchField branches={branches} from={chosen.from} onPick={(from) => onChange({ ...chosen, from })} />}
    </>
  )
}

function BranchField({ branches, from, onPick }: { branches: NonNullable<MobileStartOptions['branches']>; from: string; onPick: (from: string) => void }) {
  const id = useId()
  const [query, setQuery] = useState('')
  const others = branches.list.filter((b) => b !== branches.standard)
  const search = query.trim().toLowerCase()
  const found = others.filter((b) => b.toLowerCase().includes(search)).slice(0, LISTED_BRANCHES)
  return (
    <div className="so-branch">
      <label htmlFor={id}>{t('Create from')}</label>
      {others.length > LISTED_BRANCHES && (
        <input type="search" value={query} placeholder={t('Search branches…')} aria-label={t('Search branches')} autoCapitalize="off" autoCorrect="off" spellCheck={false}
          onChange={(e) => setQuery(e.currentTarget.value)}
          // Enter ends the search, and does not start the session.
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} />
      )}
      <select id={id} value={from} onChange={(e) => onPick(e.currentTarget.value)}>
        <option value="">{branches.standard ? t('{ref} (default)', { ref: branches.standard }) : t('Default')}</option>
        {from && !found.includes(from) && <option value={from}>{from}</option>}
        {found.map((b) => <option key={b} value={b}>{b}</option>)}
      </select>
      {search && found.length === 0 && <span className="so-note" role="status">{t('No branches found.')}</span>}
    </div>
  )
}
