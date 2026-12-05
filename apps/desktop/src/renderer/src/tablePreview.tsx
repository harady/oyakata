import { useMemo, useState } from 'react'
import { csvParseRows, tsvParseRows } from 'd3-dsv'
import { t } from './i18n'

const cellOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function TablePreview({ text, tabs }: { text: string; tabs: boolean }) {
  const rows = useMemo(() => (tabs ? tsvParseRows : csvParseRows)(text), [text, tabs])
  const [page, setPage] = useState(0)
  const [order, setOrder] = useState<{ column: number; direction: 'ascending' | 'descending' }>()
  const body = useMemo(() => {
    const data = rows.slice(1)
    if (!order) return data
    const scale = order.direction === 'ascending' ? 1 : -1
    return data.sort((a, b) => scale * cellOrder.compare(a[order.column] ?? '', b[order.column] ?? ''))
  }, [rows, order])
  const sort = (column: number) => {
    if (order?.column !== column) setOrder({ column, direction: 'ascending' })
    else if (order.direction === 'ascending') setOrder({ column, direction: 'descending' })
    else setOrder(undefined)
    setPage(0)
  }
  if (!rows.length) return <p>{t('This table is empty.')}</p>
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (width > 256) return <p>{t('This table is too wide to preview. Open the source to read it.')}</p>
  const perPage = Math.max(1, Math.min(100, Math.floor(2000 / width)))
  const lastPage = Math.max(0, Math.ceil((rows.length - 1) / perPage) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * perPage
  return <>
    {lastPage > 0 && <nav className="document-pages" aria-label={t('Table pages')}>
      <button className="mini" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{t('Previous page')}</button>
      <span>{t('Page {page} of {count}', { page: currentPage + 1, count: lastPage + 1 })}</span>
      <button className="mini" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('Next page')}</button>
    </nav>}
    <table className="document-table">
      <thead><tr>{Array.from({ length: width }, (_, i) => {
        const direction = order?.column === i ? order.direction : undefined
        return <th scope="col" key={i} aria-sort={direction}>
          <button type="button" onClick={() => sort(i)}>{rows[0]![i] || t('Column {number}', { number: i + 1 })}
            {direction && <span aria-hidden="true"> {direction === 'ascending' ? '↑' : '↓'}</span>}
          </button>
        </th>
      })}</tr></thead>
      <tbody>{body.slice(start, start + perPage).map((row, i) => <tr key={start + i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </>
}
