import { useMemo, useState } from 'react'
import Markdown from 'react-markdown'
import { breakTags, githubMarkdown } from '../../shared/markdownFlavor'
import { t } from './i18n'

type RecordValue = Record<string, unknown>
const record = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value)
const lines = (value: unknown) => typeof value === 'string' ? value : Array.isArray(value) && value.every(s => typeof s === 'string') ? value.join('') : ''

function cellsIn(text: string): unknown[] | null {
  try {
    const notebook: unknown = JSON.parse(text)
    return record(notebook) && notebook.nbformat === 4 && Array.isArray(notebook.cells) ? notebook.cells : null
  } catch { return null }
}

function Output({ output }: { output: unknown }) {
  if (!record(output)) return null
  if (output.output_type === 'stream') return <pre>{lines(output.text)}</pre>
  if (output.output_type === 'error') {
    const trace = Array.isArray(output.traceback) ? output.traceback.filter(s => typeof s === 'string').join('\n') : ''
    return <pre>{(trace || [output.ename, output.evalue].filter(s => typeof s === 'string').join(': ')).replace(/\x1b\[[0-9;]*m/g, '')}</pre>
  }
  if (record(output.data)) {
    for (const mime of ['image/png', 'image/jpeg']) {
      const data = lines(output.data[mime]).replace(/\s/g, '')
      if (data && /^[A-Za-z0-9+/]+=*$/.test(data)) return <img src={'data:' + mime + ';base64,' + data} alt={t('Cell output')} />
    }
    if ('text/plain' in output.data) return <pre>{lines(output.data['text/plain'])}</pre>
  }
  return <p>{t('Open the source to inspect this output.')}</p>
}

function Cell({ cell }: { cell: unknown }) {
  if (!record(cell)) return <p>{t('This cell could not be read.')}</p>
  const source = lines(cell.source)
  const outputs = Array.isArray(cell.outputs) ? cell.outputs : []
  return <section className="notebook-cell">
    {cell.cell_type === 'markdown'
      ? <div className="md"><Markdown remarkPlugins={[githubMarkdown, breakTags]} skipHtml components={{ a: ({ children }) => <>{children}</>, img: ({ alt }) => <>{alt}</> }}>{source}</Markdown></div>
      : <pre>{source}</pre>}
    {cell.cell_type === 'code' && outputs.length > 0 && <div className="notebook-output" aria-label={t('Cell output')}>
      {outputs.slice(0, 100).map((output: unknown, index: number) => <Output key={index} output={output} />)}
      {outputs.length > 100 && <p>{t('Open the source to read the remaining outputs.')}</p>}
    </div>}
  </section>
}

export function NotebookPreview({ text }: { text: string }) {
  const cells = useMemo(() => cellsIn(text), [text])
  const [limit, setLimit] = useState(20)
  if (!cells) return <p>{t('This notebook could not be read. Open the source to inspect it.')}</p>
  if (!cells.length) return <p>{t('This notebook has no cells.')}</p>
  return <>{cells.slice(0, limit).map((cell, index) => <Cell key={index} cell={cell} />)}
    {cells.length > limit && <button className="mini" onClick={() => setLimit(limit + 20)}>{t('Show more cells')}</button>}
  </>
}
