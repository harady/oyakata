// A Windows path in a chat keeps its backslashes. Markdown takes one before a sign for an escape, so
// C:\Users\me\.claude was shown, and opened, as C:\Users\me.claude. Only a path that begins with a
// drive's letter is read this way; anywhere else \* is still a plain star. One written with its
// backslashes doubled, as Markdown asks, is left to Markdown.

type Code = number | null
type State = (code: Code) => State | undefined
interface Effects {
  enter: (type: string) => void
  exit: (type: string) => void
  consume: (code: Code) => void
  check: (construct: { partial: true; tokenize: Tokenize }, ok: State, nok: State) => State
}
type Tokenize = (effects: Effects, ok: State, nok: State) => State

const BACKSLASH = 92
const SPACE = 32
const TILDE = 126
const isLetter = (code: Code) => code !== null && ((code >= 65 && code <= 90) || (code >= 97 && code <= 122))
const isAnyOf = (signs: string) => (code: Code) => code !== null && code > 0 && signs.includes(String.fromCharCode(code))
/** What no name holds: the end of the text or line, a space, and the signs Windows refuses. */
const endsName = (code: Code) => code === null || code <= SPACE || isAnyOf('<>"|`')(code)
/** Signs a name may hold that more often end the path: a bold one, one in brackets, a link's words. */
const endsWords = isAnyOf('*()[]')

/** What a name goes on with. Words in another script may follow a struck-out path with no space between. */
const goesOn = (code: Code) => isLetter(code) || (code !== null && ((code >= 48 && code <= 57) || code === BACKSLASH || code === 95 || code === TILDE))

/** After a space: another word of the same name, as in C:\Users\Ann Lee\.claude. */
const moreOfName: { partial: true; tokenize: Tokenize } = {
  partial: true,
  tokenize(effects, ok, nok) {
    const word: State = (code) => {
      if (code === BACKSLASH) return ok(code)
      if (endsName(code) || endsWords(code) || code === 58) return nok(code)
      effects.consume(code)
      return word
    }
    return (code) => {
      effects.enter('data')
      effects.consume(code)
      return word
    }
  },
}

/** Two tildes end a path that is struck out, unless its name goes on after them. One is part of a name, as in C:\PROGRA~1. */
const struckOut: { partial: true; tokenize: Tokenize } = {
  partial: true,
  tokenize(effects, ok, nok) {
    return (code) => {
      effects.enter('data')
      effects.consume(code)
      return (second) => {
        if (second !== TILDE) return nok(second)
        effects.consume(second)
        return (after) => (goesOn(after) ? nok(after) : ok(after))
      }
    }
  },
}

const drivePath = {
  name: 'drivePath',
  add: 'before',
  // Not within a word, nor right after an underscore, which may open emphasis.
  previous: (code: Code) => !isLetter(code) && !(code !== null && ((code >= 48 && code <= 57) || code === 95)),
  tokenize(effects: Effects, ok: State, nok: State): State {
    const end: State = (code) => {
      effects.exit('data')
      return ok(code)
    }
    const separator: State = (code) => {
      if (code === BACKSLASH) return nok(code)
      if (endsName(code)) return end(code)
      effects.consume(code)
      return name
    }
    const inName: State = (code) => {
      effects.consume(code)
      return name
    }
    const name: State = (code) => {
      if (code === TILDE) return effects.check(struckOut, end, inName)(code)
      if (code === BACKSLASH) {
        effects.consume(code)
        return separator
      }
      if (code === SPACE) return effects.check(moreOfName, inName, end)(code)
      if (endsName(code) || endsWords(code)) return end(code)
      return inName(code)
    }
    const root: State = (code) => {
      if (code !== BACKSLASH) return nok(code)
      return name(code)
    }
    const colon: State = (code) => {
      if (code !== 58) return nok(code)
      effects.consume(code)
      return root
    }
    return (code) => {
      effects.enter('data')
      effects.consume(code)
      return colon
    }
  },
}

const LETTERS = [...Array(26).keys()].flatMap((i) => [65 + i, 97 + i])

/** A Markdown tree node, as far as this pass reads it. */
interface MdNode {
  type: string
  url?: string
  children?: MdNode[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

/**
 * Whether a text may name such a path. For one that does not, remarkWindowsPaths changes nothing but
 * still looks at each of its letters, which took about a tenth of the time to read it.
 */
export const mayNameWindowsPath = (text: string): boolean => /[A-Za-z]:\\/.test(text)

export function remarkWindowsPaths(this: { data: () => object }) {
  const data = this.data() as { micromarkExtensions?: object[] }
  ;(data.micromarkExtensions ??= []).push({ text: Object.fromEntries(LETTERS.map((code) => [code, drivePath])) })
  // Where a link leads, or an image (a video) is, is read apart from the words: it is taken as it was written.
  return (tree: MdNode, file: unknown) => {
    const text = String(file)
    const visit = (node: MdNode): void => {
      if ((node.type === 'link' || node.type === 'image') && node.url && /^[A-Za-z]:\\/.test(node.url)) {
        const written = /\]\(<?([A-Za-z]:\\[^<>\n]*?)>?\)$/.exec(text.slice(node.position?.start.offset, node.position?.end.offset))?.[1]
        if (written && !written.includes('\\\\') && !/\s["']/.test(written)) node.url = written
      }
      node.children?.forEach(visit)
    }
    visit(tree)
  }
}
