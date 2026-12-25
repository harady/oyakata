const cellOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

// A decimal, optionally grouped in thousands. Leave padded identifiers such as 007 as text.
const decimal = /^[+-]?(?:(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function numericCell(value: string): number {
  const text = value.trim()
  return decimal.test(text) ? Number(text.replaceAll(',', '')) : NaN
}

/** Keep the original row numbers for editing. The header never takes part in the sort. */
export function tableRows(rows: string[][], order?: { column: number; direction: 'ascending' | 'descending' }) {
  const data = rows.slice(1).map((cells, i) => ({ cells, row: i + 1 }))
  if (!order) return data

  const { column, direction } = order
  const scale = direction === 'ascending' ? 1 : -1
  // Decide once for the whole column. Choosing per pair would give mixed columns inconsistent orders.
  const values = data.map(({ cells }) => {
    const value = cells[column] ?? ''
    return value === '' ? null : numericCell(value)
  })
  const numeric = values.every((value) => value === null || Number.isFinite(value))
  return data.sort((a, b) => {
    const left = values[a.row - 1]
    const right = values[b.row - 1]
    if (numeric && left != null && right != null) return scale * (left - right)
    return scale * cellOrder.compare(a.cells[column] ?? '', b.cells[column] ?? '')
  })
}
