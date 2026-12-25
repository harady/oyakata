import { test } from 'node:test'
import assert from 'node:assert/strict'
import { definesSymbol, definesSymbolAt, isSymbolWord, parseGrepLines, rankHits, symbolFileEnds, symbolLanguage } from './codeNavigation.ts'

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
})
