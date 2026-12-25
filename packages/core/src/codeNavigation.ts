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
}

export type SymbolLanguage = 'js' | 'py' | 'go' | 'rs' | 'cs'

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
function goDefinitions(word: string): RegExp[] {
  const w = escape(word)
  return [
    // func F(…), func F[T any](…), and a method: func (r *T) F(…).
    new RegExp(`^\\s*func\\s+(?:\\([^)]*\\)\\s*)?${w}\\s*[(\\[]`),
    // type T …, var v …, const c … (also var a, v = …).
    new RegExp(`^\\s*(?:type|var|const)\\s+(?:[\\w]+\\s*,\\s*)*${w}(?!\\w)`),
    // In a type ( … ), var ( … ) or const ( … ) group, and a struct's field: an indented name and its
    // type or value (Name string, A, Name int, Name = 1).
    new RegExp(`^\\s+(?:\\w+\\s*,\\s*)*${w}(?:\\s*,\\s*\\w+)*\\s*(?:=(?!=)|\\s[\\w*\\[\\]{.]+)`),
    // An interface's method, told from a call by its parameters' types or its result: Read(p []byte) (int, error), Close() error.
    new RegExp(`^\\s+${w}\\s*\\((?:\\s*\\w+\\s+[\\w*\\[.]|\\)\\s*[\\w*\\[(])`),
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
    // A struct's field: name: Type, (pub name: Type,). A struct written out (name: value,) looks the same: both are candidates.
    new RegExp(`^\\s+${visible}${w}\\s*:(?!:)\\s*[^,]+,?\\s*$`),
  ]
}

/** The shapes of a line that defines `word` in C#. */
function csDefinitions(word: string): RegExp[] {
  const w = escape(word)
  const modifiers = '(?:(?:public|private|protected|internal|static|readonly|const|volatile|virtual|override|abstract|sealed|async|extern|unsafe|new|partial|required|file|event|fixed)\\s+)*'
  // A type, as a result or a field's: int, List<T>, string[], int?, (int, string), Outer.Inner.
  const type = '(?:\\([^)]*\\)|[\\w.]+(?:<[^;=()]*>)?)(?:\\[[,\\s]*\\])*\\??'
  // Words that start a statement, not a type: return x; await F(…); new F(…).
  const statement = '(?!(?:return|await|new|throw|else|yield|case|goto|using|in|is|as|out|ref|await|typeof|nameof|default|var\\s+\\w+\\s*\\()\\b)'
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
    // A field or a property: T name; T name = …; T Name { get; } T Name => …
    new RegExp(`^\\s*${modifiers}${statement}${type}\\s+${w}\\s*(?:[;={]|=>|$)`),
  ]
}

/** Whether a line defines `word`. */
export function definesSymbol(line: string, word: string, language: SymbolLanguage): boolean {
  // A comment is not a definition.
  const code = language === 'py' ? line.replace(/^\s*#.*$/, '') : line.replace(/^\s*(?:\/\/|\*|\/\*).*$/, '')
  const shapes = language === 'py' ? pyDefinitions(word) : language === 'go' ? goDefinitions(word) : language === 'rs' ? rsDefinitions(word) : language === 'cs' ? csDefinitions(word) : jsDefinitions(word)
  return code !== '' && shapes.some((shape) => shape.test(code))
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
