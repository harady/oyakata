import { useEffect, useState } from 'react'
import type { BrowserDownload, BrowserDownloadAction } from '../../shared/api'
import { t } from './i18n'

const SIZE_UNITS = [
  [1e9, 'GB'],
  [1e6, 'MB'],
  [1e3, 'KB'],
] as const

function sizeOf(bytes: number): string {
  for (const [size, unit] of SIZE_UNITS) {
    // A value within half a decimal step would display as 1000.0 in the previous unit.
    if (bytes >= size - size / 20_000) return `${(bytes / size).toFixed(1)} ${unit}`
  }
  return `${bytes} B`
}

function downloadStatus(row: BrowserDownload): string {
  if (row.status === 'completed') return t('Completed')
  if (row.status === 'cancelled') return t('Cancelled')
  if (row.status === 'interrupted') return t('Interrupted')
  if (row.total <= 0) return sizeOf(row.received)
  return t('{received} of {total}', { received: sizeOf(row.received), total: sizeOf(row.total) })
}

export function BrowserDownloads(props: { guestId: number }) {
  const [rows, setRows] = useState<BrowserDownload[]>([])
  const { guestId } = props
  useEffect(() => {
    let current = true
    let changed = false
    const off = window.oyakata.onBrowserDownloads((id, newest) => {
      if (id !== guestId) return
      changed = true
      setRows(newest)
    })
    void window.oyakata.browserDownloads(guestId).then((initial) => {
      if (current && !changed) setRows(initial)
    }).catch(() => {})
    return () => {
      current = false
      off()
    }
  }, [guestId])
  return <DownloadRows rows={rows} act={(id, action) => window.oyakata.actOnBrowserDownload(guestId, id, action)} />
}

/** The downloads of a page of the browser, or of files on other machines (see farDownloads.tsx). `why`: why one stopped, when that is known. */
export function DownloadRows<Row extends BrowserDownload>({ rows, act: ask, why }: { rows: readonly Row[]; act: (id: string, action: BrowserDownloadAction) => Promise<boolean>; why?: (row: Row) => string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  const act = async (id: string, action: BrowserDownloadAction) => {
    setFailed(null)
    if (!await ask(id, action).catch(() => false)) setFailed(id)
  }

  if (!rows.length) return null
  return (
    <ul className="web-downloads" aria-label={t('Downloads')}>
      {rows.map((row) => (
        <li className="web-download" key={row.id}>
          <div className="web-download-detail">
            <div className="web-download-name" title={row.name}>{row.name}</div>
            <div className="web-download-status">
              <span>{downloadStatus(row)}</span>
              {row.path && <span className="web-download-path" title={row.path}>{row.path}</span>}
            </div>
            {row.status === 'progressing' && (
              <progress aria-label={t('Download progress for {file}', { file: row.name })} max={row.total > 0 ? row.total : undefined} value={row.total > 0 ? row.received : undefined} />
            )}
            {why?.(row) && <div className="web-download-error" role="status">{why(row)}</div>}
            {failed === row.id && <div className="web-download-error" role="status">{t('The download action could not be completed.')}</div>}
          </div>
          <div className="web-download-actions">
            {row.status === 'progressing' ? (
              <button type="button" onClick={() => void act(row.id, 'cancel')}>{t('Cancel')}</button>
            ) : (
              <>
                {row.status === 'completed' && row.path && (
                  <>
                    {row.mayOpen && <button type="button" onClick={() => void act(row.id, 'open')}>{t('Open')}</button>}
                    <button type="button" onClick={() => void act(row.id, 'reveal')}>{t('Show in folder')}</button>
                  </>
                )}
                <button type="button" title={t('Dismiss download')} aria-label={t('Dismiss download')} onClick={() => void act(row.id, 'dismiss')}>×</button>
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
