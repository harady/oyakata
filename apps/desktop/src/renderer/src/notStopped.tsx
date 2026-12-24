// Sessions that were stopped, removed or restarted and whose program has not ended (see
// notStopped.ts in main): a strip at the corner of the window says so, and the Resource manager
// lists them, so that one put away there can still be ended. Neither shows while all end as asked.

import { useEffect, useState } from 'react'
import type { NotStopped } from '../../shared/api'
import { t } from './i18n'

export function useNotStopped(): readonly NotStopped[] {
  const [list, setList] = useState<readonly NotStopped[]>([])
  useEffect(() => {
    let told = false
    const off = window.oyakata.onNotStopped((now) => {
      told = true
      setList(now)
    })
    void window.oyakata.notStopped().then((now) => { if (!told) setList(now) }, () => {})
    return off
  }, [])
  return list
}

function sayOne({ title: given, machine, state }: NotStopped): string {
  const title = given || t('Session')
  if (state === 'apart') return t('Oyakata is not connected to {machine}, so it cannot tell whether "{title}" has stopped.', { machine: machine ?? '', title })
  const said = machine
    ? t('"{title}" on {machine} has not stopped yet. It may still be running.', { title, machine })
    : t('"{title}" has not stopped yet. It may still be running.', { title })
  return state === 'quit' ? `${said} ${t('Quit Oyakata to end it.')}` : said
}

function StopAgain(props: { list: readonly NotStopped[]; title?: string }) {
  const [asking, setAsking] = useState(false)
  const keys = props.list.filter((one) => one.state === 'again').map((one) => one.key)
  if (!keys.length) return null
  return (
    <button type="button" className="mini" disabled={asking} aria-label={props.title === undefined ? undefined : t('Stop {title} again', { title: props.title })} onClick={() => {
      setAsking(true)
      void window.oyakata.stopAgain(keys).catch(() => false).then(() => setAsking(false))
    }}>{t(asking ? 'Stopping…' : 'Stop again')}</button>
  )
}

/** `onOpen`: opens the Resource manager, which lists each when there are several. */
export function NotStoppedNotice(props: { onOpen: () => void }) {
  const list = useNotStopped()
  const [away, setAway] = useState<ReadonlySet<string>>(new Set())
  const shown = list.filter((one) => !away.has(one.key))
  if (!shown.length) return null
  return (
    <div className="archive-undo not-stopped">
      <span role="status">{shown.length === 1 ? sayOne(shown[0]!) : t('{count} sessions have not stopped yet, or it cannot be told. They may still be running.', { count: shown.length })}</span>
      {shown.length > 1 && <button type="button" className="mini" onClick={props.onOpen}>{t('Resource manager')}</button>}
      <StopAgain list={shown} />
      <button type="button" className="mini" aria-label={t('Close')} title={t('Close')} onClick={() => setAway(new Set([...away, ...shown.map((one) => one.key)]))}>×</button>
    </div>
  )
}

/** For the Resource manager: each of them, also one whose strip was closed. */
export function NotStoppedList({ list }: { list: readonly NotStopped[] }) {
  if (!list.length) return null
  return (
    <ul className="not-stopped-list" aria-label={t('Sessions that have not stopped')}>
      {list.map((one) => <li key={one.key}><span>{sayOne(one)}</span><StopAgain list={[one]} title={one.title} /></li>)}
    </ul>
  )
}
