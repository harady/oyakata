import { test } from 'node:test'
import assert from 'node:assert/strict'
import { definesSymbol, definesSymbolAt, isSymbolWord, ownNames, parseGrepLines, rankHits, symbolFileEnds, symbolLanguage } from './codeNavigation.ts'

test('the files whose names can be followed', () => {
  for (const name of ['a.ts', 'b.TSX', 'c.mjs', 'd.cjs', 'e.jsx', 'f.mts']) assert.equal(symbolLanguage(name), 'js', name)
  for (const name of ['a.rb', 'README.md', 'Makefile', 'x.json']) assert.equal(symbolLanguage(name), null, name)
  assert.ok(symbolFileEnds('js').includes('.tsx'))
})

test('a name is letters, digits, _ and $', () => {
  assert.equal(isSymbolWord('openFile'), true)
  assert.equal(isSymbolWord('$el'), true)
  assert.equal(isSymbolWord('_x1'), true)
  assert.equal(isSymbolWord('1x'), false)
  assert.equal(isSymbolWord('a-b'), false)
  assert.equal(isSymbolWord(''), false)
})

test('the lines that define a name', () => {
  const defines = [
    'function openFile(path: string) {',
    'export function openFile(path) {',
    'export default async function openFile() {',
    'export function* openFile() {',
    'class openFile {',
    'export abstract class openFile<T> extends Base {',
    'interface openFile {',
    'export type openFile = { a: 1 }',
    'type openFile<T> = T[]',
    'enum openFile { A }',
    'export const openFile = (p: string) => p',
    'let openFile: () => void',
    'var openFile;',
    '  openFile(path: string): void {',
    '  private async openFile(path) {',
    '  static openFile<T>(x: T) {',
    '  get openFile() {',
    '  openFile = async (x) => {',
    '  openFile: (x: number) => x,',
    '  openFile: function (x) {',
    'namespace openFile {',
  ]
  for (const line of defines) assert.equal(definesSymbol(line, 'openFile', 'js'), true, line)
  const uses = [
    'openFile(path)',
    '  openFile(a, () => {',
    'useEffect(() => {',
    'const x = openFile(path)',
    'import { openFile } from "./files"',
    '// function openFile() {',
    ' * class openFile {',
    'if (openFile(x)) {',
    'this.openFile = other',
    'return openFile',
    'const openFileTab = 1',
    'function openFileTab() {',
    'thing.openFile(path) {',
  ]
  for (const line of uses) assert.equal(definesSymbol(line, 'openFile', 'js'), false, line)
  assert.equal(definesSymbol('const $el = document.body', '$el', 'js'), true)
})

test('git grep lines are read back, a NUL in the text kept', () => {
  const out = 'src/a.ts\x0012\x005\x00export function go() {\nsrc/b c.ts\x003\x001\x00go()\r\nbad\n'
  assert.deepEqual(parseGrepLines(out), [
    { path: 'src/a.ts', line: 12, column: 5, text: 'export function go() {' },
    { path: 'src/b c.ts', line: 3, column: 1, text: 'go()' },
  ])
})

test('the file asked from first, then the closest folders, declarations last', () => {
  const at = (path: string, line = 1) => ({ path, line, column: 1, text: '' })
  const ranked = rankHits([at('types/x.d.ts'), at('lib/other/x.ts'), at('src/ui/x.ts'), at('src/ui/here.ts', 9), at('src/x.ts')], 'src/ui/here.ts')
  assert.deepEqual(ranked.map((h) => h.path), ['src/ui/here.ts', 'src/ui/x.ts', 'src/x.ts', 'lib/other/x.ts', 'types/x.d.ts'])
})

test('a column after letters of more than one byte is counted as the editor counts it', () => {
  // git grep counts bytes: three Japanese letters are 9 of them, and 3 for the editor.
  const text = 'const 日本語 = goToThisVeryLongFunctionNameOfThirtySix()'
  const bytes = Buffer.byteLength(text.slice(0, text.indexOf('goTo'))) + 1
  const [hit] = parseGrepLines(`a.ts\x001\x00${bytes}\x00${text}\n`)
  assert.equal(hit?.column, text.indexOf('goTo') + 1)
  // And a letter outside the basic plane counts two, as in the editor.
  const far = '/* 𝒳 */ go()'
  assert.equal(parseGrepLines(`a.ts\x001\x00${Buffer.byteLength('/* 𝒳 */ ') + 1}\x00${far}\n`)[0]?.column, far.indexOf('go') + 1)
})

test('the lines that define a name in Python', () => {
  assert.equal(symbolLanguage('tool.py'), 'py')
  assert.equal(symbolLanguage('types.pyi'), 'py')
  assert.ok(symbolFileEnds('py').includes('.py'))
  const defines = (line: string, word: string) => definesSymbol(line, word, 'py')
  const lines = (list: [string, string][]) => list
  for (const [line, word] of lines([
    ['def helper(x):', 'helper'],
    ['    async def fetch(self, url: str) -> bytes:', 'fetch'],
    ['def first[T](items: list[T]) -> T:', 'first'],
    ['class Store:', 'Store'],
    ['class Store(Base, metaclass=Meta):', 'Store'],
    ['LIMIT = 10', 'LIMIT'],
    ['handlers: dict[str, int] = {}', 'handlers'],
    ['        self.name = name', 'name'],
    ['    count: int', 'count'],
    ['type Point = tuple[float, float]', 'Point'],
  ])) assert.ok(defines(line, word), line)
  for (const [line, word] of lines([
    ['helper(1)', 'helper'],
    ['from lib.tool import helper', 'helper'],
    ['    result = helper(2)', 'result'],
    ['if LIMIT == 10:', 'LIMIT'],
    ['# def helper(x):', 'helper'],
    ['    return Store()', 'Store'],
    ['    other.name = 1', 'name'],
    ['    key: value,', 'key'],
  ])) assert.ok(!defines(line, word), line)
})

test('the lines that define a name in Go', () => {
  assert.equal(symbolLanguage('main.go'), 'go')
  assert.deepEqual(symbolFileEnds('go'), ['.go'])
  const defines = (line: string, word: string) => definesSymbol(line, word, 'go')
  const lines = (list: [string, string][]) => list
  for (const [line, word] of lines([
    ['func Open(path string) error {', 'Open'],
    ['func (s *Store) Open(path string) error {', 'Open'],
    ['func Map[T any](xs []T) []T {', 'Map'],
    ['type Store struct {', 'Store'],
    ['type ID = string', 'ID'],
    ['var a, Limit int', 'Limit'],
    ['const Limit = 10', 'Limit'],
  ])) assert.ok(defines(line, word), line)
  for (const [line, word] of lines([
    ['\treturn Open(path)', 'Open'],
    ['\tx := Open(p)', 'x'],
    ['\tOpen(p)', 'Open'],
    ['\tClose()', 'Close'],
    ['\ts.Open(p)', 'Open'],
    ['\tName: "x",', 'Name'],
    ['\tName == 1', 'Name'],
    ['// func Open() {', 'Open'],
    // A keyword is never a name defined.
    ['\treturn req', 'return'],
    ['\tif err != nil {', 'if'],
    ['var x int', 'var'],
  ])) assert.ok(!defines(line, word), line)
})

test('an indented line of Go defines a name only in a block opened at the top above it', () => {
  const file = [
    'package lib',
    'const (',
    '\tLimit = iota',
    '\tName, Path string',
    ')',
    'type Store struct {',
    '\tCount int',
    '\tNext  *Store',
    '}',
    'type Reader interface {',
    '\tRead(p []byte) (n int, err error)',
    '\tClose() error',
    '}',
    'type rows []struct {',
    '\tpath string',
    '}',
    'func run(req *Request) error {',
    '\terr = check(req)',
    '\tw io.Writer',
    '\tsleep(n * time.Second)',
    '\treturn req',
    '}',
  ]
  const at = (word: string) => file.flatMap((line, i) => definesSymbolAt(file, i, word, 'go') ? [i + 1] : [])
  for (const [word, lines] of [['Limit', [3]], ['Path', [4]], ['Count', [7]], ['Next', [8]], ['Read', [11]], ['Close', [12]], ['path', [15]], ['run', [17]]] as const) assert.deepEqual(at(word), lines, word)
  // In a function: an assignment, a declaration that looks like a field, a product in a call, a keyword.
  for (const word of ['err', 'w', 'sleep', 'return', 'req']) assert.deepEqual(at(word), [], word)
})

test('the lines that define a name in Rust', () => {
  assert.equal(symbolLanguage('main.rs'), 'rs')
  const defines = (line: string, word: string) => definesSymbol(line, word, 'rs')
  const lines = (list: [string, string][]) => list
  for (const [line, word] of lines([
    ['fn open(path: &str) -> Result<()> {', 'open'],
    ['    pub async fn fetch<T>(&self) -> T {', 'fetch'],
    ['pub(crate) const unsafe fn raw() {}', 'raw'],
    ['pub extern "C" fn call() {}', 'call'],
    ['pub struct Store {', 'Store'],
    ['enum Kind { A, B }', 'Kind'],
    ['pub trait Reader {', 'Reader'],
    ['type Id = u64;', 'Id'],
    ['mod tools;', 'tools'],
    ['const LIMIT: usize = 10;', 'LIMIT'],
    ['static mut COUNT: u32 = 0;', 'COUNT'],
    ['macro_rules! say {', 'say'],
  ])) assert.ok(defines(line, word), line)
  for (const [line, word] of lines([
    ['    open("x")?;', 'open'],
    ['    let store = Store::new();', 'store'],
    ['    store.open(path)', 'open'],
    ['impl Reader for Store {', 'Store'],
    ['use crate::tools::open;', 'open'],
    ['// fn open() {}', 'open'],
    ['    Kind::A => 1,', 'Kind'],
  ])) assert.ok(!defines(line, word), line)
  // A field is one only in a struct (or an enum's variant): not in a struct written out in a function.
  const file = [
    'pub struct Store {',
    '    pub name: String,',
    '    count: u32,',
    '}',
    'fn make() -> Store {',
    '    Store {',
    '        name: "a".to_string(),',
    '        count: 0,',
    '    }',
    '}',
    // And in an enum's variant with named fields.
    'enum Kind {',
    '    Unknown {',
    '        label: Vec<u8>,',
    '    },',
    '}',
  ]
  const at = (word: string) => file.flatMap((line, i) => definesSymbolAt(file, i, word, 'rs') ? [i + 1] : [])
  assert.deepEqual(at('name'), [2])
  assert.deepEqual(at('count'), [3])
  assert.deepEqual(at('label'), [13])
  // A type with a comma in it, a comment after the field, and a struct with a where clause, its { alone.
  const more = [
    'pub struct Index<T>',
    'where',
    '    T: Clone,',
    '{',
    '    map: HashMap<String, u32>,',
    '    pair: (u32, u32),',
    '    plain: String, // note',
    '    item: T,',
    '}',
    'fn make() {',
    '    let index = Index {',
    '        map: HashMap::new(),',
    '    };',
    '}',
  ]
  const atMore = (word: string) => more.flatMap((line, i) => definesSymbolAt(more, i, word, 'rs') ? [i + 1] : [])
  for (const [word, line] of [['map', 5], ['pair', 6], ['plain', 7], ['item', 8]] as const) assert.deepEqual(atMore(word), [line], word)
  assert.deepEqual(atMore('T'), [], 'a bound in the where clause')
})

test("a function's own names, seen from where a name is used", () => {
  /** ownNames at the n-th use of the name (from 0) in the text, its places as line:column from 1. */
  const own = (text: string, word: string, language: 'js' | 'py', n = 0) => {
    const lines = text.split('\n')
    const uses = lines.flatMap((line, i) => [...line.matchAll(new RegExp(`(?<![\\w$.])${word}(?![\\w$])`, 'g'))].map((m) => ({ line: i, column: m.index + 1 })))
    const got = ownNames(lines, uses[n]!, word, language)
    return { own: got.own.map((p) => `${p.line + 1}:${p.column}`), elsewhere: got.elsewhere.map((l) => l + 1) }
  }
  // A parameter of the function the name is used in, and not one of another function.
  const load = "import { load } from './load'\nfunction run(load: () => void) { load() }\nexport const x = load('a')"
  assert.deepEqual(own(load, 'load', 'js', 3), { own: ['2:14'], elsewhere: [] })
  assert.deepEqual(own(load, 'load', 'js', 4), { own: [], elsewhere: [] })
  const path = 'function a({ path }: P) {\n  return path\n}\nfunction b(path: string) {\n  return path\n}'
  assert.deepEqual(own(path, 'path', 'js', 1), { own: ['1:14'], elsewhere: [] }, 'a destructured parameter')
  assert.deepEqual(own(path, 'path', 'js', 3), { own: ['4:12'], elsewhere: [] })
  // An arrow function's return type, brackets and an arrow in it.
  const arrow = 'const f = (store: Store): Promise<(x: number) => void> => {\n  return store.open()\n}\nfunction g(store) {}'
  assert.deepEqual(own(arrow, 'store', 'js', 1), { own: ['1:12'], elsewhere: [] })
  // Parameters written over several lines, and one given its value.
  const lines = 'function f(\n  first,\n  second = 2,\n) {\n  return second\n}\nconst second = 3'
  assert.deepEqual(own(lines, 'second', 'js', 1), { own: ['3:3'], elsewhere: [] })
  // A parameter of the function around the one the name is used in.
  assert.deepEqual(own('function outer(cb) {\n  return items.map((x) => {\n    return cb(x)\n  })\n}', 'cb', 'js', 1), { own: ['1:16'], elsewhere: [] })
  // A const holds in its block: one in another block is not it; one in another function is not either.
  const blocks = 'function f(text) {\n  if (a) {\n    return command\n  }\n  if (b) {\n    const command = 1\n  }\n}'
  assert.deepEqual(own(blocks, 'command', 'js'), { own: [], elsewhere: [] })
  assert.deepEqual(own('const x = 1\nfunction f() {\n  const x = 2\n}\nconsole.log(x)', 'x', 'js', 2), { own: [], elsewhere: [3] })
  // .catch(name) is a call, not a catch clause.
  assert.deepEqual(own("import { failed } from './f'\nfunction f() {\n  return start().catch(failed)\n}", 'failed', 'js', 1), { own: [], elsewhere: [] })
  // Python: a variable made in another function is not this name, nor a parameter of another function.
  const helper = 'from tools import helper\ndef a():\n    helper = 1\n    return helper\ndef b():\n    return helper(2)'
  assert.deepEqual(own(helper, 'helper', 'py', 2), { own: ['3:5'], elsewhere: [] })
  assert.deepEqual(own(helper, 'helper', 'py', 3), { own: [], elsewhere: [3] })
  const name = 'def a(\n    name,\n):\n    return name\ndef b(name):\n    return name'
  assert.deepEqual(own(name, 'name', 'py', 1), { own: ['2:5'], elsewhere: [] })
  assert.deepEqual(own(name, 'name', 'py', 3), { own: ['5:7'], elsewhere: [] })
  // An argument given by name on a line of a call is not a variable; global is followed out.
  assert.deepEqual(own("from m import Error\ndef f():\n    raise make(\n        Error=Error,\n    )", 'Error', 'py', 2), { own: [], elsewhere: [] })
  assert.deepEqual(own('def f():\n    global count\n    count = 1\n    return count', 'count', 'py', 2), { own: [], elsewhere: [] })
})

test('the lines that define a name in C#', () => {
  assert.equal(symbolLanguage('Store.cs'), 'cs')
  const defines = (line: string, word: string) => definesSymbol(line, word, 'cs')
  const lines = (list: [string, string][]) => list
  for (const [line, word] of lines([
    ['public class Store {', 'Store'],
    ['internal sealed partial class Store<T> : Base', 'Store'],
    ['public record Point(int X, int Y);', 'Point'],
    ['public readonly record struct P(int X);', 'P'],
    ['namespace App.Data;', 'Data'],
    ['public interface IStore', 'IStore'],
    ['enum Color { Red }', 'Color'],
    ['    public bool Open(string path)', 'Open'],
    ['    public async Task<List<int>> LoadAsync<T>(int n) where T : class', 'LoadAsync'],
    ['    private static int[] Counts() => new int[0];', 'Counts'],
    ['    public Store(string name) : base(name)', 'Store'],
    ['    public delegate void Handler(object sender);', 'Handler'],
    ['    (int, string) Pair() { return (1, "a"); }', 'Pair'],
  ])) assert.ok(defines(line, word), line)
  for (const [line, word] of lines([
    ['        return Open(path);', 'Open'],
    ['        await LoadAsync(1);', 'LoadAsync'],
    ['        var s = new Store("a");', 'Store'],
    ['        store.Open("x");', 'Open'],
    ['        Open("x");', 'Open'],
    ['        // public bool Open(string path)', 'Open'],
    ['        if (Open(x)) {', 'Open'],
    ['        x = count;', 'count'],
    ['        throw new Error(Name);', 'Name'],
    ['using App.Data;', 'Data'],
    // A query's clauses and a pattern's words before a call.
    ['            select Open(x);', 'Open'],
    ['            where IsOk(x)', 'IsOk'],
    ['            orderby Rank(x)', 'Rank'],
    ['            join b in all on Key(a) equals Key(b)', 'Key'],
    ['            case Shape s when Check(s):', 'Check'],
    ['        return p is Point(0) or Point(1);', 'Point'],
    ['        if (p is not Point(1) and not Point(2)) { }', 'Point'],
  ])) assert.ok(!defines(line, word), line)
  // A field or a property is one only in a type: not a variable in a method.
  const file = [
    'namespace App;',
    'public class Store',
    '{',
    '    private readonly int count;',
    '    public string Name { get; set; }',
    '    public int Total => count * 2;',
    '    public event EventHandler Changed;',
    '    public int Run(string path)',
    '    {',
    '        var result = Open(path);',
    '        int? maybe = null;',
    '        return count;',
    '    }',
    '}',
    'interface IStore { string Name { get; } }',
  ]
  const at = (word: string) => file.flatMap((line, i) => definesSymbolAt(file, i, word, 'cs') ? [i + 1] : [])
  for (const [word, lines] of [['count', [4]], ['Name', [5]], ['Total', [6]], ['Changed', [7]], ['result', []], ['maybe', []]] as const) assert.deepEqual(at(word), lines, word)
  // A type with a comma or a named tuple in it, a comment after a field, and a class whose { stands alone under a where clause.
  const more = [
    'public class Index<T>',
    '    where T : class',
    '{',
    '    private Dictionary<string, int> map;',
    '    public (int, int) Pair { get; set; }',
    '    private string plain; // note',
    '    private readonly List<(string Name, int Count)> rows = new();',
    '    void Make()',
    '    {',
    '        Dictionary<string, int> local = new();',
    '    }',
    '}',
  ]
  const atMore = (word: string) => more.flatMap((line, i) => definesSymbolAt(more, i, word, 'cs') ? [i + 1] : [])
  for (const [word, lines] of [['map', [4]], ['Pair', [5]], ['plain', [6]], ['rows', [7]], ['local', []], ['T', []]] as const) assert.deepEqual(atMore(word), lines, word)
  // Attributes, constraints on a record and a method, auto-properties, an event and a property in a block.
  const shapes = [
    '[Serializable]',
    'public sealed record Entry<TKey, TValue>(TKey Key, TValue Value)',
    '    where TKey : notnull',
    '    where TValue : class, new()',
    '{',
    '    [JsonPropertyName("name")] public string Name { get; init; } = "";',
    '    [Obsolete("x, y")]',
    '    public required int Count { get; set; }',
    '    public IReadOnlyDictionary<string, List<int>> Index { get; private set; } = new Dictionary<string, List<int>>();',
    '    public event EventHandler<(int A, int B)>? Changed;',
    '    private static readonly int[,] grid = new int[2, 2]; // cells',
    '    public T Find<T>(string key) where T : class, IDisposable',
    '    {',
    '        int[,] local = new int[1, 1];',
    '        return default!;',
    '    }',
    '    public string Label',
    '    {',
    '        get => Name;',
    '    }',
    '}',
  ]
  const atShapes = (word: string) => shapes.flatMap((line, i) => definesSymbolAt(shapes, i, word, 'cs') ? [i + 1] : [])
  for (const [word, lines] of [['Entry', [2]], ['Name', [6]], ['Count', [8]], ['Index', [9]], ['Changed', [10]], ['grid', [11]], ['Find', [12]], ['Label', [17]], ['local', []], ['TKey', []], ['IDisposable', []], ['Serializable', []]] as const) assert.deepEqual(atShapes(word), lines, word)
})

test('the lines that define a name in Java', () => {
  assert.equal(symbolLanguage('Store.java'), 'java')
  const defines = (line: string, word: string) => definesSymbol(line, word, 'java')
  for (const [line, word] of [
    ['public class Store {', 'Store'],
    ['public final class Store<T extends Item> extends Base implements Closeable {', 'Store'],
    ['abstract sealed class Shape permits Circle {', 'Shape'],
    ['public record Point(int x, int y) {}', 'Point'],
    ['interface Repository<T> {', 'Repository'],
    ['enum Color { RED, GREEN }', 'Color'],
    ['public @interface Audit {', 'Audit'],
    ['    public boolean open(String path) {', 'open'],
    ['    @Override public String toString() {', 'toString'],
    ['    public static <T> List<T> listOf(T... items) {', 'listOf'],
    ['    private Map<String, List<Integer>> counts() {', 'counts'],
    ['    int[] values() { return new int[0]; }', 'values'],
    ['    void run();', 'run'],
    ['    public Store(String name) {', 'Store'],
    ['    @Test(timeout = 100) void opensFiles() throws IOException {', 'opensFiles'],
    ['    default void close() {}', 'close'],
  ] as [string, string][]) assert.ok(defines(line, word), line)
  for (const [line, word] of [
    ['        return open(path);', 'open'],
    ['        Store s = new Store("a");', 'Store'],
    ['        store.open("x");', 'open'],
    ['        open("x");', 'open'],
    ['        // public boolean open(String path) {', 'open'],
    ['        if (open(x)) {', 'open'],
    ['        throw new IllegalStateException(name);', 'IllegalStateException'],
    ['        yield compute(x);', 'compute'],
    ['        assert check(x);', 'check'],
    ['import java.util.List;', 'List'],
    ['        x = count;', 'count'],
    ['        } else if (ready(x)) {', 'ready'],
  ] as [string, string][]) assert.ok(!defines(line, word), line)
  // A field is one only in a type: not a variable in a method.
  const file = [
    'package app;',
    'public class Store {',
    '    private final int count;',
    '    private String name = "a", label;',
    '    static final List<String> NAMES = List.of();',
    '    public int total() {',
    '        int count = 0;',
    '        String label = name;',
    '        return count;',
    '    }',
    '}',
  ]
  const at = (index: number, word: string) => definesSymbolAt(file, index, word, 'java')
  assert.ok(at(2, 'count'))
  assert.ok(at(3, 'name'))
  assert.ok(at(3, 'label'))
  assert.ok(at(4, 'NAMES'))
  assert.ok(!at(6, 'count'))
  assert.ok(!at(7, 'label'))
  assert.ok(!at(8, 'count'))
})
