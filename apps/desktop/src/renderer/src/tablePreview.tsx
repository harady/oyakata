import { useMemo, useState } from 'react'
import { csvParseRows, tsvParseRows } from 'd3-dsv'
import { t } from './i18n'

export function TablePreview({ text, tabs }: { text: string; tabs: boolean }) {
  const rows = useMemo(() => (tabs ? tsvParseRows : csvParseRows)(text), [text, tabs])
  const [page, setPage] = useState(0)
  if (!rows.length) return <p>{t('This table is empty.')}</p>
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (width > 256) return <p>{t('This table is too wide to preview. Open the source to read it.')}</p>
  const perPage = Math.max(1, Math.min(100, Math.floor(2000 / width)))
  const lastPage = Math.max(0, Math.ceil((rows.length - 1) / perPage) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = 1 + currentPage * perPage
  return <>
    {lastPage > 0 && <nav className="document-pages" aria-label={t('Table pages')}>
      <button className="mini" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{t('Previous page')}</button>
      <span>{t('Page {page} of {count}', { page: currentPage + 1, count: lastPage + 1 })}</span>
      <button className="mini" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('Next page')}</button>
    </nav>}
    <table className="document-table">
      <thead><tr>{Array.from({ length: width }, (_, i) => <th scope="col" key={i}>{rows[0]![i]}</th>)}</tr></thead>
      <tbody>{rows.slice(start, start + perPage).map((row, i) => <tr key={start + i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </>
}
