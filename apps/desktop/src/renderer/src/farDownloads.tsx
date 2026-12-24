// The files on other machines being saved on this computer, and those that were: below the Files panel
// while there are any.

import { useEffect, useState } from 'react'
import type { FarDownload } from '../../shared/api'
import { DownloadRows } from './browserDownloads'
import { whyNotDownloaded } from './farDownload'

export function FarDownloads() {
  const [rows, setRows] = useState<FarDownload[]>([])
  useEffect(() => {
    let current = true
    let changed = false
    const off = window.oyakata.onFarDownloads((newest) => {
      changed = true
      setRows(newest)
    })
    void window.oyakata.farDownloads().then((initial) => {
      if (current && !changed) setRows(initial)
    }).catch(() => {})
    return () => {
      current = false
      off()
    }
  }, [])
  return <DownloadRows rows={rows} act={window.oyakata.actOnFarDownload} why={(row) => whyNotDownloaded(row.why, row.machine)} />
}
