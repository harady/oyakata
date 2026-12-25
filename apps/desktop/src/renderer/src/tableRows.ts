const cellOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

// A decimal, optionally grouped in thousands. Leave padded identifiers such as 007 as text.
const decimal = /^([+-]?)((?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?$/

// Compare the significant digits as text, so adjacent large integers do not round to the same value.
// For example, -0.0120 and -12e-3 both have sign -1, position -1 and digits "12".
function numericCell(value: string) {
  const match = decimal.exec(value.trim())
  if (!match) return null
  const exponent = Number(match[3] ?? 0)
  if (!Number.isSafeInteger(exponent)) return null
  const [whole = '', fraction = ''] = match[2]!.replaceAll(',', '').split('.')
  const digits = (whole + fraction).replace(/^0+/, '')
  const position = digits.length - fraction.length + exponent
  if (!Number.isSafeInteger(position)) return null
  let end = digits.length
  while (end && digits[end - 1] === '0') end--
  return { sign: !digits ? 0 : match[1] === '-' ? -1 : 1, position, digits: digits.slice(0, end) }
}

/** Keep the original row numbers for editing. The header never takes part in the sort. */
export function tableRows(rows: string[][], order?: { column: number; direction: 'ascending' | 'descending' }) {
  const data = rows.slice(1).map((cells, i) => ({ cells, row: i + 1 }))
  if (!order) return data

  const { column, direction } = order
  const scale = direction === 'ascending' ? 1 : -1
  // Decide once for the whole column. Choosing per pair would give mixed columns inconsistent orders.
  const values = data.map(({ cells }) => numericCell(cells[column] ?? ''))
  const numeric = values.every((value, i) => value || !data[i]!.cells[column])
  return data.sort((a, b) => {
    const left = values[a.row - 1]
    const right = values[b.row - 1]
    if (!numeric || !left || !right) return scale * cellOrder.compare(a.cells[column] ?? '', b.cells[column] ?? '')
    if (left.sign !== right.sign) return scale * (left.sign - right.sign)
    const byDigits = left.digits < right.digits ? -1 : left.digits > right.digits ? 1 : 0
    return scale * left.sign * (left.position - right.position || byDigits)
  })
}
