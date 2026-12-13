// Formulas in the chat: `$x^2$` and `$$ … $$` in a reply are drawn as typeset maths. The maths
// library and its fonts are large, so they are loaded the first time a reply has a formula. A
// formula that cannot be typeset (unfinished while the reply streams in, or wrong) shows as the
// text that was written.

import { useEffect, useState } from 'react'

type Katex = (typeof import('katex'))['default']

let library: Promise<Katex> | null = null

function loadLibrary(): Promise<Katex> {
  library ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default)
  return library
}

/** The formula as markup, or null when it cannot be typeset. The library does not run what a formula says (no `trust`). */
export async function typeset(tex: string, display: boolean): Promise<string | null> {
  const katex = await loadLibrary()
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: 'ignore', output: 'htmlAndMathml' })
  } catch {
    return null
  }
}

/**
 * `$ price and $` is not maths: an opening mark is followed, and a closing one preceded, by
 * something other than a space. A formula between marks that break this stays as written.
 */
export function looksLikeMath(tex: string): boolean {
  return tex.trim() !== '' && !/^\s/.test(tex) && !/\s$/.test(tex)
}

export function Formula(props: { tex: string; display: boolean; source: string }) {
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    setHtml(null)
    void typeset(props.tex, props.display).then((out) => {
      if (current) setHtml(out)
    }, () => {})
    return () => {
      current = false
    }
  }, [props.tex, props.display])
  const className = props.display ? 'math math-display' : 'math math-inline'
  if (html === null) return props.display ? <pre className={className}>{props.source}</pre> : <code className={className}>{props.source}</code>
  return props.display ? <div className={className} dangerouslySetInnerHTML={{ __html: html }} /> : <span className={className} dangerouslySetInnerHTML={{ __html: html }} />
}
