// Going to a name's definition, and finding where it is used, with no language server: the lines
// that hold the name as a whole word are found by a text search (git grep, see
// apps/desktop/src/main/codeNavigation.ts), and the shape of each line says whether it defines
// the name. Nothing runs before the person asks, and nothing is kept after.

/** The languages read so far, by the end of a file's name. */
const LANGUAGES: Record<string, SymbolLanguage> = {
  '.ts': 'js', '.tsx': 'js', '.mts': 'js', '.cts': 'js',
  '.js': 'js', '.jsx': 'js', '.mjs': 'js', '.cjs': 'js',
  '.py': 'py', '.pyi': 'py',
  '.go': 'go',
  '.rs': 'rs',
  '.cs': 'cs',
  '.java': 'java',
}

export type SymbolLanguage = 'js' | 'py' | 'go' | 'rs' | 'cs' | 'java'

/** The language of a file, when its names can be followed; null for any other. */
export function symbolLanguage(path: string): SymbolLanguage | null {
  const name = path.toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot < 0 ? null : (LANGUAGES[name.slice(dot)] ?? null)
}

/** The ends of file names searched for a language (for git grep's pathspec). */
export function symbolFileEnds(language: SymbolLanguage): string[] {
  return Object.keys(LANGUAGES).filter((end) => LANGUAGES[end] === language)
}

/** Whether a word is a name that can be looked for: letters, digits, _ and $, not starting with a digit. */
export function isSymbolWord(word: string): boolean {
  return word.length <= 200 && /^[A-Za-z_$][\w$]*$/.test(word)
}

const escape = (word: string) => word.replace(/[$]/g, '\\$&')

/** The shapes of a line that defines `word` in JavaScript or TypeScript. */
function jsDefinitions(word: string): RegExp[] {
  const w = escape(word)
  const end = '(?![\\w$])'
  const modifiers = '(?:(?:export|default|declare|public|private|protected|static|async|override|readonly|abstract|accessor|get|set)\\s+)*'
  return [
    // function f, class C, interface I, enum E, namespace N (also after export, default, declare, abstract).
    new RegExp(`(?:^|[^\\w$.])(?:function\\s*\\*?|class|interface|enum|namespace|module)\\s+${w}${end}`),
    // type T = …, type T<…
    new RegExp(`(?:^|[^\\w$.])type\\s+${w}\\s*[=<]`),
    // const x = …, let x: T, var x;
    new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${w}\\s*[=:;,]`),
    // A method: name(…) { at the start of a line, after any modifiers.
    new RegExp(`^\\s*${modifiers}\\*?\\s*${w}\\s*(?:<[^>]*>)?\\s*\\([^)]*\\)\\s*(?::\\s*[^={};]+)?\\{\\s*$`),
    // A field or property holding a function: name = (…) =>, name: async x =>, name: function
    new RegExp(`^\\s*${modifiers}${w}\\s*[:=]\\s*(?:async\\s+)?(?:function${end}|\\([^)]*\\)\\s*(?::[^=]+)?=>|[\\w$]+\\s*=>)`),
  ]
}

/** The shapes of a line that defines `word` in Python. */
function pyDefinitions(word: string): RegExp[] {
  const w = escape(word)
  return [
    // def f(…), async def f(…), def f[T](…), class C: and class C(…): at any depth.
    new RegExp(`^\\s*(?:async\\s+)?def\\s+${w}\\s*[(\\[]`),
    new RegExp(`^\\s*class\\s+${w}(?!\\w)`),
    // A name given a value at the top of a module (not a function's own, which are indented): NAME = …, name: T = …
    new RegExp(`^${w}\\s*(?::[^=]+)?=(?!=)`),
    // An attribute given its value: self.name = …
    new RegExp(`^\\s*self\\.${w}\\s*(?::[^=]+)?=(?!=)`),
    // A field declared with its type, as in a class or a dataclass: name: T
    new RegExp(`^\\s*${w}\\s*:\\s*[\\w.[\\]|, ]*[\\w\\]]\\s*$`),
    // type T = … (Python 3.12).
    new RegExp(`^\\s*type\\s+${w}\\s*[=[]`),
  ]
}

/** The shapes of a line that defines `word` in Go. */
/** Go's keywords: never a name that is defined. */
const GO_KEYWORDS = new Set('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'.split(' '))

/** The shapes of a line that defines `word` in Go, at the top of a file (not indented). */
function goDefinitions(word: string): RegExp[] {
  const w = escape(word)
  return [
    // func F(…), func F[T any](…), and a method: func (r *T) F(…).
    new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${w}\\s*[(\\[]`),
    // type T …, var v …, const c … (also var a, v = …).
    new RegExp(`^\\s*(?:type|var|const)\\s+(?:[\\w]+\\s*,\\s*)*${w}(?!\\w)`),
  ]
}

/** The shapes of a line that defines `word` in Rust. */
function rsDefinitions(word: string): RegExp[] {
  const w = escape(word)
  const visible = '(?:pub(?:\\s*\\([^)]*\\))?\\s+)?'
  return [
    // fn f(…), fn f<T>(…), after pub, pub(crate), async, const, unsafe, extern "C".
    new RegExp(`^\\s*${visible}(?:(?:default|async|const|unsafe|extern\\s*(?:"[^"]*")?)\\s+)*fn\\s+${w}\\s*[<(]`),
    // struct S, enum E, trait T, type T, union U, mod m (also unsafe trait).
    new RegExp(`^\\s*${visible}(?:unsafe\\s+)?(?:struct|enum|trait|type|union|mod)\\s+${w}(?!\\w)`),
    // const C: T = …, static S: T, static mut S: T.
    new RegExp(`^\\s*${visible}(?:const|static(?:\\s+mut)?)\\s+${w}\\s*:`),
    // macro_rules! m
    new RegExp(`^\\s*macro_rules!\\s*${w}(?!\\w)`),
  ]
}

/** C#'s keywords that may stand where a name does (x switch { … }): never a name that is defined. */
const CS_KEYWORDS = new Set('switch when with and or not is as in out ref return new await throw yield case default var'.split(' '))

/** The modifiers (after attributes on the same line: [Fact] public), a type and the words that start a statement, for C#'s shapes. */
const CS_MODIFIERS = '(?:\\[[^\\]]*\\]\\s*)*(?:(?:public|private|protected|internal|static|readonly|const|volatile|virtual|override|abstract|sealed|async|extern|unsafe|new|partial|required|file|event|fixed)\\s+)*'
/** A type, as a result or a field's: int, List<T>, string[], int?, (int, string), List<(string Name, int N)>, Outer.Inner. */
const CS_TYPE = '(?:\\([^)]*\\)|[\\w.]+(?:<(?:[^;=()]|\\([^()]*\\))*>)?)(?:\\[[,\\s]*\\])*\\??'
/** Words that start a statement or a clause, not a type: return x; await F(…); new F(…); select F(x); or Point(1). */
const CS_STATEMENT = '(?!(?:return|await|new|throw|else|yield|case|goto|using|in|is|as|out|ref|await|typeof|nameof|default|from|select|where|orderby|group|by|join|on|equals|let|into|ascending|descending|when|and|or|not|var\\s+\\w+\\s*\\()\\b)'

/** The shapes of a line that defines `word` in C#. */
function csDefinitions(word: string): RegExp[] {
  const w = escape(word)
  const [modifiers, type, statement] = [CS_MODIFIERS, CS_TYPE, CS_STATEMENT]
  return [
    // class C, struct S, interface I, enum E, record R, record struct R, namespace N (and A.B.N).
    new RegExp(`^\\s*${modifiers}(?:class|struct|interface|enum|record(?:\\s+(?:class|struct))?)\\s+${w}(?![\\w])`),
    new RegExp(`^\\s*namespace\\s+(?:[\\w.]+\\.)?${w}(?![\\w.])`),
    // delegate T D(…)
    new RegExp(`^\\s*${modifiers}delegate\\s+${type}\\s+${w}\\s*[<(]`),
    // A method: T M(…), T M<U>(…), after any modifiers.
    new RegExp(`^\\s*${modifiers}${statement}${type}\\s+${w}\\s*(?:<[^>]*>)?\\s*\\(`),
    // A constructor: a modifier, then its name and (.
    new RegExp(`^\\s*(?:(?:public|private|protected|internal|static)\\s+)+${w}\\s*\\(`),
  ]
}

/** Java's words that may stand where a name does: never a name that is defined. */
const JAVA_KEYWORDS = new Set('return new throw case default yield instanceof var when'.split(' '))

/** Annotations (@Override, @Test(timeout = 1)) and modifiers before Java's shapes. */
const JAVA_MODIFIERS = '(?:@[\\w.]+(?:\\([^)]*\\))?\\s*)*(?:(?:public|private|protected|static|final|abstract|sealed|non-sealed|strictfp|default|synchronized|native|transient|volatile)\\s+)*'
/** A type: int, List<String>, Map<K, List<V>>, String[], a.b.C. */
const JAVA_TYPE = '[\\w.]+(?:<[^;=()]*>)?(?:\\s*\\[\\s*\\])*'
/** Words that start a statement, not a type: return f(x); new F(…); throw new E(…). */
const JAVA_STATEMENT = '(?!(?:return|new|throw|else|yield|case|assert|instanceof|import|package|var\\s+\\w+\\s*\\()\\b)'

/** The shapes of a line that defines `word` in Java. */
function javaDefinitions(word: string): RegExp[] {
  const w = escape(word)
  const [modifiers, type, statement] = [JAVA_MODIFIERS, JAVA_TYPE, JAVA_STATEMENT]
  return [
    // class C, interface I, enum E, record R(…), @interface A.
    new RegExp(`^\\s*${modifiers}(?:class|interface|enum|record|@interface)\\s+${w}(?![\\w])`),
    // A method: T m(…), <T> T m(…), after any annotations and modifiers.
    new RegExp(`^\\s*${modifiers}${statement}(?:<[^>]*>\\s+)?${type}\\s+${w}\\s*\\(`),
    // A constructor: a modifier, then its name and (.
    new RegExp(`^\\s*(?:@[\\w.]+(?:\\([^)]*\\))?\\s*)*(?:(?:public|private|protected)\\s+)+(?:<[^>]*>\\s+)?${w}\\s*\\(`),
  ]
}

/** A Java field: T name; T name = …; T a, name; which it is only in a type (see definesSymbolAt). */
function javaBlockDefinitions(word: string): RegExp[] {
  return [new RegExp(`^\\s*${JAVA_MODIFIERS}${JAVA_STATEMENT}${JAVA_TYPE}\\s+(?:\\w+\\s*(?:=[^,;]*)?,\\s*)*${escape(word)}\\s*(?:[;=,]|$)`)]
}

/** A C# field or property: T name; T name = …; T Name { get; } T Name => …, which it is only in a type (see definesSymbolAt). */
function csBlockDefinitions(word: string): RegExp[] {
  return [new RegExp(`^\\s*${CS_MODIFIERS}${CS_STATEMENT}${CS_TYPE}\\s+${escape(word)}\\s*(?:[;={]|=>|$)`)]
}

/** A Rust struct's field: name: Type, (pub name: Type,), which it is only in a struct (see definesSymbolAt). */
function rsBlockDefinitions(word: string): RegExp[] {
  const visible = '(?:pub(?:\\s*\\([^)]*\\))?\\s+)?'
  return [new RegExp(`^\\s+${visible}${escape(word)}\\s*:(?!:)\\s*[^\\s,]`)]
}

/**
 * The shapes of an indented line that defines `word` in Go, which it does only in a block that the
 * line above it at the top opens (see definesSymbolAt): in a type ( … ), var ( … ) or const ( … )
 * group, or in a struct or an interface.
 */
function goIndentedDefinitions(word: string): RegExp[] {
  const w = escape(word)
  // A type: a name, a pointer (*T, not a product n * t), a slice, a map, a func.
  const type = '(?:[\\w.\\[\\]{]|\\*(?=[\\w(\\[.]))'
  return [
    // A name and its type or value: Name string, A, B int, Limit = iota.
    new RegExp(`^\\s+(?:\\w+\\s*,\\s*)*${w}(?:\\s*,\\s*\\w+)*\\s*(?:=(?!=)|\\s+${type})`),
    // An interface's method: Read(p []byte) (int, error), Close() error.
    new RegExp(`^\\s+${w}\\s*\\((?:\\s*\\w+\\s+${type}|\\)\\s*(?:[\\w(\\[]|\\*(?=\\w)))`),
  ]
}

/** Whether a line at the top of a Go file opens a block whose lines may define names. */
const opensGoBlock = (line: string) => /^(?:var|const|type)\s*\(/.test(line) || /^(?:type|var)\s+\w+[^=]*?(?:=\s*[^=]*?)?\b(?:struct|interface)\s*\{/.test(line)

/** The shapes that define a name only in a block of the right kind (see definesSymbolAt). */
function blockDefinitions(word: string, language: SymbolLanguage): RegExp[] {
  return language === 'go' ? goIndentedDefinitions(word) : language === 'rs' ? rsBlockDefinitions(word) : language === 'cs' ? csBlockDefinitions(word) : language === 'java' ? javaBlockDefinitions(word) : []
}

/** A line's code without its strings and its comment at the end, for counting braces. */
const codeOnly = (line: string) => line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '')

/** How many lines above a { that stands alone are its head at most (see blockHead). */
const HEAD_LINES = 12

/**
 * The head of the block a line is in (or a place in it, before `column`), by its braces: the code before
 * the { not closed above it. A { that stands alone has the lines above it as its head, up to the one it is
 * indented as, past a where clause (struct S<T>\n where T: Clone,\n {). Null at the top of the file.
 */
function blockHead(lines: readonly string[], index: number, column = Infinity): { head: string; line: number; column: number } | null {
  let depth = 0
  for (let l = index; l >= 0; l--) {
    // The line itself only before `column` (none of it when no column is given).
    const code = l === index ? codeOnly(lines[l] ?? '').slice(0, column === Infinity ? 0 : column) : codeOnly(lines[l] ?? '')
    for (let c = code.length - 1; c >= 0; c--) {
      if (code[c] === '}') depth++
      else if (code[c] === '{' && depth-- === 0) {
        let head = code.slice(0, c)
        if (head.trim() === '') {
          const above: string[] = []
          for (let k = l - 1; k >= 0 && k >= l - HEAD_LINES; k--) {
            const text = codeOnly(lines[k] ?? '')
            if (text.trim() === '') continue
            above.unshift(text)
            if (indentOf(text) <= indentOf(code) && !/^\s*where\b/.test(text)) break
          }
          head = above.join(' ')
        }
        return { head, line: l, column: c }
      }
    }
  }
  return null
}

/** Whether the head of a block opens a type whose lines may define names (a struct, a class). */
const opensTypeBlock = (head: string, language: SymbolLanguage) => language === 'rs' ? /\b(?:struct|union)\s+\w+/.test(head)
  : language === 'cs' ? /\b(?:class|struct|record|interface)\s+\w+/.test(head)
  : language === 'java' ? /\b(?:class|record|interface|enum)\s+\w+/.test(head) : false

/** Whether a line might define `word` once the block it is in is known: a field, in Go a group's name. */
export function mayDefineInBlock(line: string, word: string, language: SymbolLanguage): boolean {
  return !keywordOf(word, language) && !/^\s*\/[/*]/.test(line) && blockDefinitions(word, language).some((shape) => shape.test(line))
}

/**
 * Whether line `index` of a file's lines defines `word`: as definesSymbol, or as a field or a name of
 * a group, which a line is only in a block that holds them: in Go one opened by the nearest line above
 * at the top (var ( … ), a struct; in a function, x = 1 is not), in Rust a struct (not a struct
 * written out in a function, name: value,).
 */
export function definesSymbolAt(lines: readonly string[], index: number, word: string, language: SymbolLanguage): boolean {
  const line = lines[index] ?? ''
  if (definesSymbol(line, word, language)) return true
  if (!mayDefineInBlock(line, word, language)) return false
  if (language === 'go') {
    for (let l = index - 1; l >= 0; l--) {
      const above = lines[l] ?? ''
      if (above === '' || /^\s/.test(above)) continue
      return opensGoBlock(above)
    }
    return false
  }
  const block = blockHead(lines, index)
  if (!block) return false
  if (opensTypeBlock(block.head, language)) return true
  // A Rust enum's variant with named fields: Variant { name: T }, in an enum.
  if (language !== 'rs' || !/^\s*\w+\s*$/.test(block.head)) return false
  const outer = blockHead(lines, block.line, block.column)
  return !!outer && /\benum\s+\w+/.test(outer.head)
}

/** Whether a line defines `word`. */
export function definesSymbol(line: string, word: string, language: SymbolLanguage): boolean {
  // A comment is not a definition.
  const code = language === 'py' ? line.replace(/^\s*#.*$/, '') : line.replace(/^\s*(?:\/\/|\*|\/\*).*$/, '')
  const shapes = language === 'py' ? pyDefinitions(word) : language === 'go' ? goDefinitions(word) : language === 'rs' ? rsDefinitions(word) : language === 'cs' ? csDefinitions(word) : language === 'java' ? javaDefinitions(word) : jsDefinitions(word)
  if (keywordOf(word, language)) return false
  return code !== '' && shapes.some((shape) => shape.test(code))
}

/** Whether a word is a keyword of the language that can stand where a name does. */
const keywordOf = (word: string, language: SymbolLanguage) => (language === 'go' && GO_KEYWORDS.has(word)) || (language === 'cs' && CS_KEYWORDS.has(word)) || (language === 'java' && JAVA_KEYWORDS.has(word))

const indentOf = (line: string) => /^\s*/.exec(line)?.[0].length ?? 0
/** A line's code without its strings and its comment at the end (for braces and heads). */
const bare = (line: string, language: SymbolLanguage = 'js') => line
  .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, (s) => '"' + ' '.repeat(Math.max(0, s.length - 2)) + '"')
  .replace(language === 'py' ? /#.*$/ : /\/\/.*$/, '')
/** The lines without their strings and comments, worked out once for the lines of a lookup. */
const bareLines = new WeakMap<readonly string[], { js: (string | undefined)[]; py: (string | undefined)[] }>()
function bareAt(lines: readonly string[], line: number, language: SymbolLanguage = 'js'): string {
  let kept = bareLines.get(lines)
  if (!kept) bareLines.set(lines, kept = { js: [], py: [] })
  const of = language === 'py' ? kept.py : kept.js
  return of[line] ??= bare(lines[line] ?? '', language)
}
/** Whether the code before a { opens a function: function …(…), (…) =>, or a method's head. */
const opensFunction = (head: string) => /\bfunction\b|=>\s*$/.test(head)
  || (/^\s*(?:(?:public|private|protected|static|async|override|get|set)\s+)*\*?\s*[\w$]+\s*(?:<[^>]*>)?\([^]*\)\s*(?::[^{]*)?$/.test(head)
    && !/^\s*(?:}\s*)?(?:if|for|while|switch|catch|else|do|try|return|with)\b/.test(head))

/** A function in a file's lines (from 0): from its head to its end, and where its body opens. */
export interface FunctionLines {
  start: number
  end: number
  /** The { that opens its body, or the : that ends a Python head. */
  body: { line: number; column: number }
}

/**
 * The functions a place is in (line from 0, column from 1), the innermost first, a place on a head
 * being in that function. Empty when it is in none, or that cannot be told. By indentation in Python,
 * by braces in the others (strings and comments at a line's end left out, which is near enough for a
 * head and its end; an arrow function with no braces is not one).
 */
export function functionsAround(lines: readonly string[], line: number, column: number, language: SymbolLanguage): FunctionLines[] {
  const out: FunctionLines[] = []
  if (language === 'py') {
    const at = lines[line] ?? ''
    let under = at.trim() === '' ? Infinity : indentOf(at) + 1
    for (let l = line; l >= 0; l--) {
      const text = lines[l] ?? ''
      // A line that closes brackets (the ): of a head over lines) goes on from above.
      if (text.trim() === '' || /^\s*[)\]}]/.test(text) || indentOf(text) >= under) continue
      under = indentOf(text)
      if (/^\s*(?:async\s+)?def\s/.test(text)) {
        // Its head may go on over lines, to the : out of its brackets.
        let body = { line: l, column: text.length }
        for (let k = l, open = 0; k < Math.min(lines.length, l + 30); k++) {
          const code = bareAt(lines, k, 'py')
          let found = -1
          for (let i = 0; i < code.length; i++) {
            if ('([{'.includes(code[i]!)) open++
            else if (')]}'.includes(code[i]!)) open--
            else if (code[i] === ':' && open === 0) found = i
          }
          if (found >= 0 && open === 0) { body = { line: k, column: found + 1 }; break }
        }
        let end = lines.length - 1
        for (let k = body.line + 1; k < lines.length; k++) {
          const next = lines[k] ?? ''
          if (next.trim() !== '' && indentOf(next) <= under) { end = k - 1; break }
        }
        while (end > body.line && (lines[end] ?? '').trim() === '') end--
        out.push({ start: l, end, body })
      }
      if (under === 0) break
    }
    return out
  }
  // Back from the place to each { not closed before it, keeping those that open a function.
  let depth = 0
  for (let l = line; l >= 0; l--) {
    const code = l === line ? bareAt(lines, l).slice(0, Math.max(0, column - 1)) : bareAt(lines, l)
    for (let c = code.length - 1; c >= 0; c--) {
      if (code[c] === '}') depth++
      else if (code[c] === '{') {
        if (depth > 0) { depth--; continue }
        // Its head: this line before it, and the lines above it for a head written over several.
        let head = code.slice(0, c)
        let start = l
        while (start > 0 && start > l - 12 && (head.split('(').length !== head.split(')').length || head.trim() === '' || /^\s*[)}\]]/.test(head))) head = `${bareAt(lines, --start)}\n${head}`
        if (opensFunction(head.replace(/\n/g, ' '))) out.push({ start, end: closing(lines, l, c), body: { line: l, column: c + 1 } })
      }
    }
  }
  return out
}

/** The line of the } that closes the { at this line and column (from 0; the last line when none does). */
const closings = new WeakMap<readonly string[], Map<string, number>>()
function closing(lines: readonly string[], line: number, column: number): number {
  let kept = closings.get(lines)
  if (!kept) closings.set(lines, kept = new Map())
  const key = `${line}:${column}`
  const known = kept.get(key)
  if (known !== undefined) return known
  const end = closingOf(lines, line, column)
  kept.set(key, end)
  return end
}
function closingOf(lines: readonly string[], line: number, column: number): number {
  let open = 0
  for (let k = line; k < lines.length; k++) {
    const rest = bareAt(lines, k)
    for (let i = k === line ? column : 0; i < rest.length; i++) {
      if (rest[i] === '{') open++
      else if (rest[i] === '}' && --open === 0) return k
    }
  }
  return lines.length - 1
}

/** Splits a list at its commas out of brackets. */
function topLevel(list: string, at: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!
    if ('([{<'.includes(c)) depth++
    else if (')]}>'.includes(c) && !(c === '>' && list[i - 1] === '=')) depth--
    else if (c === at && depth === 0) { out.push(list.slice(from, i)); from = i + 1 }
  }
  out.push(list.slice(from))
  return out
}
/** The part of a parameter before its type or its default value, out of brackets. */
const beforeOf = (part: string, marks: string) => {
  let depth = 0
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (marks.includes(c) && depth === 0 && !(c === '=' && part[i + 1] === '>')) return part.slice(0, i)
  }
  return part
}

/** The names a pattern gives: a name, { a, b: c, ...d }, [a, , b], each with a default or not. */
function patternNames(part: string): string[] {
  const p = beforeOf(part, '=').trim().replace(/^\.\.\./, '').trim()
  if (p.startsWith('{') && p.endsWith('}')) {
    return topLevel(p.slice(1, -1), ',').flatMap((element) => {
      const e = beforeOf(element, '=').trim()
      if (!e) return []
      if (e.startsWith('...')) return patternNames(e)
      const key = topLevel(e, ':')
      return key.length > 1 ? patternNames(key.slice(1).join(':')) : patternNames(e)
    })
  }
  if (p.startsWith('[') && p.endsWith(']')) return topLevel(p.slice(1, -1), ',').flatMap(patternNames)
  const name = /^(?:(?:public|private|protected|readonly|override)\s+)*([\w$]+)\??$/.exec(p)?.[1]
  return name && name !== 'this' ? [name] : []
}

/** A function's parameters, from its head (lines from its start to its body). */
export function parametersOf(lines: readonly string[], fn: FunctionLines, language: SymbolLanguage): string[] {
  const head = lines.slice(fn.start, fn.body.line + 1).map((text, i) => {
    const code = bare(text, language)
    return i === fn.body.line - fn.start ? code.slice(0, fn.body.column - 1) : code
  }).join('\n')
  // The brackets of the parameters: the first ( after the name, or for an arrow function the last before =>.
  let open: number
  if (language !== 'py' && /=>\s*$/.test(head)) {
    // The first ( whose ) is followed only by a return type and the =>: (a): Promise<(b) => void> =>.
    for (let i = head.indexOf('('); i >= 0; i = head.indexOf('(', i + 1)) {
      for (let depth = 0, k = i; k < head.length; k++) {
        if (head[k] === '(') depth++
        else if (head[k] === ')' && --depth === 0) {
          if (/^\s*(?::[^]*)?=>\s*$/.test(head.slice(k + 1))) return list(head.slice(i + 1, k))
          break
        }
      }
    }
    // A single parameter with no brackets: x =>
    const lone = /([\w$]+)\s*=>\s*$/.exec(head)
    return lone ? [lone[1]!] : []
  }
  open = head.indexOf('(')
  if (open < 0) return []
  for (let depth = 0, i = open; i < head.length; i++) {
    if (head[i] === '(') depth++
    else if (head[i] === ')' && --depth === 0) return list(head.slice(open + 1, i))
  }
  return []

  function list(inside: string): string[] {
    if (language === 'py') {
      return topLevel(inside, ',').map((part) => /^\s*\**\s*(\w+)/.exec(beforeOf(part, ':='))?.[1]).filter((name): name is string => !!name)
    }
    return topLevel(inside, ',').flatMap((part) => patternNames(beforeOf(part.replace(/\?(?=\s*:)/, ''), ':').trim() ? beforeTypeOf(part) : ''))
  }
  /** A parameter without its type: name: T, { a }: T — a : out of brackets after a pattern or a name. */
  function beforeTypeOf(part: string): string {
    return beforeOf(part, ':').replace(/\?\s*$/, '')
  }
}

/** A place in a file's lines: line from 0, column from 1. */
export interface LinePlace {
  line: number
  column: number
}

/** The columns (from 1) of a name in a line's code, not after a dot (a member). */
function namesAt(text: string, word: string, language: SymbolLanguage, from = 0): number[] {
  const code = bare(text, language)
  const out: number[] = []
  for (const match of code.slice(from).matchAll(new RegExp(`(?<![\\w$.])${escape(word)}(?![\\w$])`, 'g'))) out.push(from + match.index + 1)
  return out
}

/** Whether a Python line is inside brackets opened on the lines above it, from a line on. */
function insideBrackets(lines: readonly string[], from: number, line: number): boolean {
  let open = 0
  for (let l = from; l < line; l++) for (const c of bareAt(lines, l, 'py')) {
    if ('([{'.includes(c)) open++
    else if (')]}'.includes(c)) open = Math.max(0, open - 1)
  }
  return open > 0
}

/** Whether a place is in the innermost block ({ … }) a name is given in. */
function inBlockOf(lines: readonly string[], given: LinePlace, place: LinePlace): boolean {
  let depth = 0
  for (let l = given.line; l >= 0; l--) {
    const code = l === given.line ? bareAt(lines, l).slice(0, Math.max(0, given.column - 1)) : bareAt(lines, l)
    for (let c = code.length - 1; c >= 0; c--) {
      if (code[c] === '}') depth++
      else if (code[c] === '{' && depth-- === 0) return (place.line > l || (place.line === l && place.column > c)) && place.line <= closing(lines, l, c)
    }
  }
  return true
}

/** The innermost function a place is in, but for one whose head it is on (a definition's own). */
function holder(lines: readonly string[], place: LinePlace, language: SymbolLanguage): FunctionLines | null {
  return functionsAround(lines, place.line, place.column, language)
    .find((fn) => !(fn.start <= place.line && (place.line < fn.body.line || (place.line === fn.body.line && place.column <= fn.body.column)))) ?? null
}

/**
 * Whether a line gives a name as a function gives its own: a variable (const, let, var; in Python an
 * indented assignment, for, with … as), a function or class made inside one, a catch clause.
 */
export function givesName(text: string, word: string, language: SymbolLanguage): boolean {
  const w = escape(word)
  const variable: RegExp[] = language === 'py'
    ? [
        new RegExp(`^\\s+(?:[\\w.]+\\s*,\\s*)*\\(?${w}(?:\\s*,\\s*[\\w.]+)*\\)?\\s*(?::[^=]+)?=(?!=)`),
        new RegExp(`\\bfor\\s+\\(?(?:\\w+\\s*,\\s*)*${w}(?:\\s*,\\s*\\w+)*\\)?\\s+in\\b`),
        new RegExp(`\\b(?:with|except|import)\\b.*\\bas\\s+${w}(?!\\w)`),
        new RegExp(`^\\s+(?:async\\s+)?def\\s+${w}\\s*[(\\[]`),
        new RegExp(`^\\s+class\\s+${w}(?!\\w)`),
      ]
    : [
        new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${w}(?![\\w$])`),
        new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s*[{[][^=]*(?<![\\w$.:])${w}\\s*[,}\\]=]`),
        new RegExp(`(?<![\\w$.])catch\\s*\\(\\s*${w}\\s*[):]`),
        new RegExp(`(?:^|[^\\w$.])(?:async\\s+)?function\\s*\\*?\\s*${w}\\s*[(<]`),
      ]
  return variable.some((shape) => shape.test(bare(text, language)))
}

/**
 * A name a function gives of its own, seen from a place in the file asked from (not after a dot):
 * `own`, the parameter or variable of the innermost function around the place that gives it, which is
 * that name and no other; else `elsewhere`, the lines of this file whose definition of it is made in a
 * function the place is not in, which cannot be it. Python's global and nonlocal are followed.
 */
export function ownNames(lines: readonly string[], place: LinePlace, word: string, language: SymbolLanguage): { own: LinePlace[]; elsewhere: number[] } {
  const scopes = functionsAround(lines, place.line, place.column, language)
  const w = escape(word)
  const gives = (text: string) => givesName(text, word, language)
  for (const fn of scopes) {
    const own: LinePlace[] = []
    if (parametersOf(lines, fn, language).includes(word)) {
      // At the parameter: in its head, after the ( (or, for x =>, where it is).
      for (let l = fn.start; l <= fn.body.line && !own.length; l++) {
        const text = lines[l] ?? ''
        const open = l === fn.start ? Math.max(0, bare(text, language).indexOf('(')) : 0
        const at = namesAt(text, word, language, open)[0] ?? namesAt(text, word, language)[0]
        if (at !== undefined) own.push({ line: l, column: at })
      }
    }
    let global = false
    let nonlocal = false
    for (let l = fn.body.line; l <= fn.end && !own.length; l++) {
      const text = lines[l] ?? ''
      if (!text.includes(word)) continue
      for (const column of namesAt(text, word, language, l === fn.body.line ? fn.body.column : 0)) {
        const of = holder(lines, { line: l, column }, language)
        if (of?.start !== fn.start) continue
        if (language === 'py' && new RegExp(`^\\s*global\\s+(?:\\w+\\s*,\\s*)*${w}\\b`).test(text)) global = true
        if (language === 'py' && new RegExp(`^\\s*nonlocal\\s+(?:\\w+\\s*,\\s*)*${w}\\b`).test(text)) nonlocal = true
        // In JavaScript a const or let holds in its block only: one the place is in.
        // In Python not a line that goes on a call or a list from above (name=value there is an argument).
        if (gives(text) && (language === 'py' ? !insideBrackets(lines, fn.body.line + 1, l) : inBlockOf(lines, { line: l, column }, place))) { own.push({ line: l, column }); break }
      }
    }
    if (global) break
    if (nonlocal) continue
    if (own.length) return { own: language === 'py' ? own.slice(0, 1) : own, elsewhere: [] }
  }
  // No function around it gives it: a definition made in another function is not this name.
  const elsewhere: number[] = []
  const inScope = new Set(scopes.map((fn) => fn.start))
  for (let l = 0; l < lines.length; l++) {
    const text = lines[l] ?? ''
    if (!text.includes(word) || !gives(text)) continue
    const column = namesAt(text, word, language)[0]
    if (column === undefined) continue
    const of = holder(lines, { line: l, column }, language)
    if (of && !inScope.has(of.start)) elsewhere.push(l)
  }
  return { own: [], elsewhere }
}

/** A line that holds the name. `path` is relative to the folder searched, with forward slashes. */
export interface SymbolHit {
  path: string
  line: number
  column: number
  text: string
}

/** git grep's column counts the line's UTF-8 bytes: the editor's counts its UTF-16 units. */
function textColumn(text: string, byteColumn: number): number {
  if (/^[\x00-\x7f]*$/.test(text)) return byteColumn
  return new TextDecoder().decode(new TextEncoder().encode(text).subarray(0, byteColumn - 1)).length + 1
}

/**
 * git grep's lines, as `-z -n --column` writes them: the file, the line, the column and the text,
 * each ended by NUL but the text, which ends with the line.
 */
export function parseGrepLines(out: string): SymbolHit[] {
  const hits: SymbolHit[] = []
  for (const row of out.split('\n')) {
    const parts = row.split('\0')
    if (parts.length < 4) continue
    const [path, line, column] = parts
    const text = parts.slice(3).join('\0')
    const n = Number(line), c = Number(column)
    if (path && Number.isInteger(n) && n > 0 && Number.isInteger(c) && c > 0) hits.push({ path, line: n, column: textColumn(text, c), text: text.replace(/\r$/, '') })
  }
  return hits
}

/** How many parts of two paths' folders are the same from the start. */
function sharedFolders(a: string, b: string): number {
  const x = a.split('/').slice(0, -1), y = b.split('/').slice(0, -1)
  let n = 0
  while (n < x.length && n < y.length && x[n] === y[n]) n++
  return n
}

/**
 * The definitions first by where they are: in the file asked from, then in folders closest to it,
 * declarations (.d.ts) after code. The rest in the order of their files and lines.
 */
export function rankHits(hits: readonly SymbolHit[], from: string): SymbolHit[] {
  const declaration = (h: SymbolHit) => /\.d\.[cm]?ts$/i.test(h.path)
  return [...hits].sort((a, b) =>
    Number(b.path === from) - Number(a.path === from) ||
    Number(declaration(a)) - Number(declaration(b)) ||
    sharedFolders(b.path, from) - sharedFolders(a.path, from) ||
    a.path.localeCompare(b.path) || a.line - b.line)
}
