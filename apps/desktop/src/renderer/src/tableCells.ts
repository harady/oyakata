// Where each cell of a CSV or TSV file is in its text, so a cell changed in the table preview
// replaces that cell's text alone: the rest of the file (other cells, their quotes, line endings,
// a byte order mark, the final newline) stays as it was.
//
// The text is read exactly as the preview reads it, with d3-dsv's parseRows: the reading below
// follows that function's steps (d3-dsv, ISC license, Copyright 2013-2026 Mike Bostock; see
// THIRD-PARTY-NOTICES.md), and adds where each cell starts and ends. tableCells.test.ts checks
// that the two agree.

/** A cell: its value, and where its text is in the file, quotes and all. */
export interface TableCell {
  value: string
  start: number
  end: number
  /** Whether its text is in quotes. */
  quoted: boolean
}

const QUOTE = 34
const NEWLINE = 10
const RETURN = 13

/** What may separate the cells of a .csv file. Where a comma is the decimal mark, spreadsheets write ";". */
const SEPARATORS = [',', ';', '\t']
/** Lines with something in them looked at to tell which it is. */
const LINES_LOOKED_AT = 10

/**
 * What separates the cells of a .csv file: the one that gives its first lines the same number of
 * cells, more than one. `usual` when it does, or when none does. Those inside quotes are not counted.
 */
export function csvSeparator(text: string, usual = ','): string {
  const lines: number[][] = []
  let counts = SEPARATORS.map(() => 0)
  let empty = true
  let quoted = false
  // Where a cell may start, and so a quote opens one.
  let starts = true
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i <= text.length && lines.length < LINES_LOOKED_AT; i++) {
    const c = text[i]
    if (quoted && c !== undefined) {
      if (c === '"') quoted = false
      continue
    }
    if (c === undefined || c === '\n' || c === '\r') {
      if (!empty) lines.push(counts)
      counts = SEPARATORS.map(() => 0)
      empty = starts = true
      continue
    }
    empty = false
    const which = SEPARATORS.indexOf(c)
    if (which >= 0) counts[which]!++
    // A doubled quote inside quotes closes them and opens them again.
    else if (c === '"' && (starts || text[i - 1] === '"')) quoted = true
    starts = which >= 0
  }
  const even = SEPARATORS.filter((_, k) => lines.length > 0 && lines[0]![k]! > 0 && lines.every((line) => line[k] === lines[0]![k]))
  return even.includes(usual) ? usual : even[0] ?? usual
}

/** The rows of a text whose cells `delimiter` separates ("," in most CSV files, "\t" in TSV), each cell with where it is. */
export function tableCells(text: string, delimiter: string): TableCell[][] {
  const mark = delimiter.charCodeAt(0)
  const rows: TableCell[][] = []
  let N = text.length
  let I = 0
  let eof = N <= 0
  let eol = false
  // A line ending at the very end starts no row of its own.
  if (text.charCodeAt(N - 1) === NEWLINE) --N
  if (text.charCodeAt(N - 1) === RETURN) --N

  const token = (): TableCell | 'eof' | 'eol' => {
    if (eof) return 'eof'
    if (eol) {
      eol = false
      return 'eol'
    }
    const j = I
    let i: number
    let c: number
    if (text.charCodeAt(j) === QUOTE) {
      // To the quote that is not doubled; the character after it ends the cell, whatever it is.
      while ((I++ < N && text.charCodeAt(I) !== QUOTE) || text.charCodeAt(++I) === QUOTE);
      if ((i = I) >= N) eof = true
      else if ((c = text.charCodeAt(I++)) === NEWLINE) eol = true
      else if (c === RETURN) {
        eol = true
        if (text.charCodeAt(I) === NEWLINE) ++I
      }
      // A quote never closed runs to the end of the text.
      return { value: text.slice(j + 1, i - 1).replace(/""/g, '"'), start: j, end: Math.min(i, N), quoted: true }
    }
    while (I < N) {
      c = text.charCodeAt((i = I++))
      if (c === NEWLINE) eol = true
      else if (c === RETURN) {
        eol = true
        if (text.charCodeAt(I) === NEWLINE) ++I
      } else if (c !== mark) continue
      return { value: text.slice(j, i), start: j, end: i, quoted: false }
    }
    eof = true
    return { value: text.slice(j, N), start: j, end: N, quoted: false }
  }

  let t: TableCell | 'eof' | 'eol'
  while ((t = token()) !== 'eof') {
    const row: TableCell[] = []
    while (t !== 'eol' && t !== 'eof') {
      row.push(t)
      t = token()
    }
    rows.push(row)
  }
  return rows
}

/** A cell's text for a value: in quotes if it was, or if the value needs them to be read back as it is. */
export function cellText(value: string, delimiter: string, quoted: boolean): string {
  return quoted || value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/**
 * The change that gives a cell a new value: the part of the text to replace, and what with. `shown`
 * is the text as it was when the cell began to be changed. Null when the text is no longer that
 * (a row added above would put another row at the same place, and the same value may well be in
 * it), when the cell is not there, or when the text would not read back as the same table with the
 * new value in that cell.
 */
export function cellEdit(text: string, shown: string, delimiter: string, row: number, column: number, value: string): { start: number; end: number; text: string } | null {
  if (text !== shown) return null
  const rows = tableCells(text, delimiter)
  const cell = rows[row]?.[column]
  if (!cell) return null
  // An empty row of one cell in quotes, or as the last line it would be no row at all.
  const edit = { start: cell.start, end: cell.end, text: cellText(value, delimiter, cell.quoted || (rows[row]!.length === 1 && !value)) }
  const after = tableCells(text.slice(0, edit.start) + edit.text + text.slice(edit.end), delimiter)
  const same = after.length === rows.length && after.every((cells, i) => cells.length === rows[i]!.length)
  return same && after[row]![column]!.value === value ? edit : null
}

/**
 * The same change in the file's own text, whose line breaks are of more than one kind (the editor
 * holds one): the whole new text. New lines in the value are of the kind the cell had, or else the
 * first found within a cell, or else `usual`.
 */
export function cellEditOnDisk(text: string, delimiter: string, row: number, column: number, value: string, usual: string): string | null {
  const within = (cell: TableCell | undefined) => cell?.value.match(/\r\n|\r|\n/)?.[0]
  const rows = tableCells(text, delimiter)
  const kind = within(rows[row]?.[column]) ?? within(rows.flat().find(within)) ?? usual
  const edit = cellEdit(text, text, delimiter, row, column, value.replace(/\r\n|\r|\n/g, kind))
  return edit && text.slice(0, edit.start) + edit.text + text.slice(edit.end)
}
