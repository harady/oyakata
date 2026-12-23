import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { dsvFormat } from 'd3-dsv'
import { t } from './i18n'
import { cellAfterKey } from './tableMoves'

const cellOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * A cell being changed: its row in the file (0 is the header) and column, what it held, the new
 * value so far, and the whole text as it was when the change began.
 */
interface Draft { row: number; column: number; before: string; value: string; shown: string }

/**
 * `onEditCell`: gives a cell a new value in the file, if the text is still `shown`; false when it
 * could not (the file changed meanwhile). Without it, cells cannot be changed.
 */
export function TablePreview({ text, delimiter, onEditCell }: {
  text: string
  /** What separates its cells. */
  delimiter: string
  onEditCell?: (row: number, column: number, shown: string, value: string) => boolean
}) {
  const rows = useMemo(() => dsvFormat(delimiter).parseRows(text), [text, delimiter])
  const [page, setPage] = useState(0)
  const [order, setOrder] = useState<{ column: number; direction: 'ascending' | 'descending' }>()
  // Kept with each row: where it is in the file, so a change made while sorted goes to that row.
  const body = useMemo(() => {
    const data = rows.slice(1).map((cells, i) => ({ cells, row: i + 1 }))
    if (!order) return data
    const scale = order.direction === 'ascending' ? 1 : -1
    return data.sort((a, b) => scale * cellOrder.compare(a.cells[order.column] ?? '', b.cells[order.column] ?? ''))
  }, [rows, order])
  const draft = useRef<Draft | null>(null)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [missed, setMissed] = useState(false)
  // The file changed under a cell being changed (another program wrote it): the change can no
  // longer be written, so it ends at once, rather than stay open over what is now another row.
  useEffect(() => {
    if (!draft.current || draft.current.shown === text) return
    draft.current = null
    setEditing(null)
    setMissed(true)
  }, [text])
  const begin = (row: number, column: number, before: string) => {
    draft.current = { row, column, before, value: before, shown: text }
    setEditing(draft.current)
    setMissed(false)
  }
  // Read from the ref: Enter and the blur that follows end the same change only once.
  const finish = (keep: boolean) => {
    const done = draft.current
    draft.current = null
    setEditing(null)
    if (!done || !keep || done.value === done.before || !onEditCell) return
    setMissed(!onEditCell(done.row, done.column, done.shown, done.value))
  }
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const perPage = Math.max(1, Math.min(100, Math.floor(2000 / Math.max(1, width))))
  const lastPage = Math.max(0, Math.ceil((rows.length - 1) / perPage) - 1)
  const currentPage = Math.min(page, lastPage)
  // The cell the keys work from, by its row in the file and its column (so it is the same cell
  // after the rows are sorted again): the one Tab comes to in the table, and where the arrows start.
  const [active, setActive] = useState<{ row: number; column: number } | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const focusActive = useRef(false)
  // After a key moved it: to the cell where it is shown now, turning the page first if need be.
  useLayoutEffect(() => {
    if (!focusActive.current || !active) return
    const index = body.findIndex((r) => r.row === active.row)
    if (index < 0) {
      focusActive.current = false
      return
    }
    const want = Math.floor(index / perPage)
    if (want !== currentPage) return setPage(want)
    focusActive.current = false
    const column = Math.min(active.column, body[index]!.cells.length - 1)
    table.current?.querySelector<HTMLElement>(`td[data-at="${active.row}:${column}"]`)?.focus()
  })
  const sort = (column: number) => {
    if (order?.column !== column) setOrder({ column, direction: 'ascending' })
    else if (order.direction === 'ascending') setOrder({ column, direction: 'descending' })
    else setOrder(undefined)
    setPage(0)
  }
  if (!rows.length) return <p>{t('This table is empty.')}</p>
  if (width > 256) return <p>{t('This table is too wide to preview. Open the source to read it.')}</p>
  const start = currentPage * perPage
  const shownRows = body.slice(start, start + perPage)
  // The cell Tab comes to: the active one if it is on this page, or else the first.
  const activeIndex = active ? body.findIndex((r) => r.row === active.row) : -1
  const stop = active && activeIndex >= start && activeIndex < start + shownRows.length
    ? { row: active.row, column: Math.min(active.column, body[activeIndex]!.cells.length - 1) }
    : { row: shownRows[0]?.row, column: 0 }
  const go = (to: { row: number; column: number }) => {
    setActive(to)
    focusActive.current = true
  }
  // Where a key goes from a cell shown at `index`, as the rows are shown now: by its row in the file.
  const moveFrom = (index: number, column: number, key: string, shift: boolean) => {
    const to = cellAfterKey((i) => body[i]!.cells.length, body.length, { index, column }, key, shift)
    return to && to !== 'leave' ? { row: body[to.index]!.row, column: to.column } : to
  }
  const cell = (index: number, row: number, value: string, column: number) => {
    const place = {
      'data-at': `${row}:${column}`,
      tabIndex: stop.row === row && stop.column === column ? 0 : -1,
      onFocus: () => setActive((now) => (now?.row === row && now.column === column ? now : { row, column })),
    }
    if (editing?.shown === text && editing.row === row && editing.column === column) {
      return <td key={column} className="document-table-editing" {...place}>
        <textarea
          autoFocus
          rows={Math.min(10, editing.value.split('\n').length)}
          aria-label={t('Edit row {row}, column {column}', { row, column: column + 1 })}
          value={editing.value}
          onChange={(e) => {
            draft.current = { ...editing, value: e.target.value }
            setEditing(draft.current)
          }}
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            const save = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's'
            const keep = e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
            // Tab keeps the change and goes on to the next cell (Shift+Tab, the one before), as in a
            // spreadsheet: the one next to it as the rows were shown, wherever sorting puts it now.
            if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
              e.stopPropagation()
              const to = moveFrom(index, column, 'Tab', e.shiftKey)
              if (to && to !== 'leave') {
                e.preventDefault()
                finish(true)
                go(to)
                return
              }
              // Past either end: the change is kept and the field goes at once. Past the last cell,
              // the cell takes the focus and this Tab goes on out of the table from there, as it does
              // when no cell is being changed. Before the first, the focus goes to what comes just
              // before it, the last column's heading.
              const td = e.currentTarget.closest('td')
              flushSync(() => finish(true))
              if (!e.shiftKey) return void td?.focus()
              e.preventDefault()
              table.current?.querySelector<HTMLElement>('thead th:last-child button')?.focus()
              return
            }
            if (!save && !keep && e.key !== 'Escape') return
            // Ctrl+S goes on to the editor around the preview, which saves once the change is in.
            if (!save) {
              e.preventDefault()
              e.stopPropagation()
            }
            finish(e.key !== 'Escape')
            // Back to the cell, wherever sorting puts it now, so the keys go on to work in the file
            // (and F2 or Enter changes it again).
            go({ row, column })
          }}
        />
      </td>
    }
    return <td key={column} {...place} onDoubleClick={onEditCell ? () => begin(row, column, value) : undefined} onKeyDown={(e) => {
      if (e.target !== e.currentTarget || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter' || e.key === 'F2') {
        if (!onEditCell || e.shiftKey) return
        e.preventDefault()
        begin(row, column, value)
        return
      }
      const to = moveFrom(index, column, e.key, e.shiftKey)
      // Past either end, Tab goes on out of the table as usual.
      if (!to || to === 'leave') return
      e.preventDefault()
      go(to)
    }}>{value}</td>
  }
  return <>
    {missed && <p className="document-table-missed" role="status">{t('The file changed while you were editing a cell, so your edit was not made.')}</p>}
    {lastPage > 0 && <nav className="document-pages" aria-label={t('Table pages')}>
      <button className="mini" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>{t('Previous page')}</button>
      <span>{t('Page {page} of {count}', { page: currentPage + 1, count: lastPage + 1 })}</span>
      <button className="mini" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('Next page')}</button>
    </nav>}
    <table className="document-table" ref={table} role="grid" aria-readonly={onEditCell ? undefined : true}>
      <thead><tr>{Array.from({ length: width }, (_, i) => {
        const direction = order?.column === i ? order.direction : undefined
        return <th scope="col" key={i} aria-sort={direction}>
          <button type="button" onClick={() => sort(i)}>{rows[0]![i] || t('Column {number}', { number: i + 1 })}
            {direction && <span aria-hidden="true"> {direction === 'ascending' ? '↑' : '↓'}</span>}
          </button>
        </th>
      })}</tr></thead>
      <tbody>{shownRows.map(({ cells, row }, i) => <tr key={row}>{cells.map((value, j) => cell(start + i, row, value, j))}</tr>)}</tbody>
    </table>
  </>
}
