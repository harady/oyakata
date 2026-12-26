import { test } from 'node:test'
import assert from 'node:assert/strict'
import { macWords } from './shared/macWords.ts'

test('on a Mac the app speaks of this Mac', () => {
  assert.equal(macWords('A program on this computer'), 'A program on this Mac')
  assert.equal(macWords('This computer’s name'), 'This Mac’s name')
  assert.equal(macWords('このコンピューターのプログラム'), 'この Mac のプログラム')
  assert.equal(macWords('このPC のプログラム'), 'この Mac のプログラム')
  assert.equal(macWords('この PC に入れて'), 'この Mac に入れて')
  assert.equal(macWords('作業している間だけコンピューターをスリープさせません'), '作業している間だけ Mac をスリープさせません')
  assert.equal(macWords('作業している間だけ PC をスリープさせません'), '作業している間だけ Mac をスリープさせません')
})

test('another computer, and a laptop’s screen size, stay as they are', () => {
  assert.equal(macWords('この PC の名前は、中継で別の PC が使っています。'), 'この Mac の名前は、中継で別の PC が使っています。')
  assert.equal(macWords('このコンピューターの名前は、中継で別のコンピューターが使っています。'), 'この Mac の名前は、中継で別のコンピューターが使っています。')
  assert.equal(macWords('ノート PC L'), 'ノート PC L')
  assert.equal(macWords('鍵がリポジトリのあるコンピューターに見つかりませんでした'), '鍵がリポジトリのあるコンピューターに見つかりませんでした')
  assert.equal(macWords('セッションはそのコンピューターで動き続けます。'), 'セッションはそのコンピューターで動き続けます。')
  assert.equal(macWords('自分のコンピューターで、自分でコピーしたリンクのときだけ'), '自分のコンピューターで、自分でコピーしたリンクのときだけ')
  assert.equal(macWords('いまのコンピューターのまま使う'), 'いまのコンピューターのまま使う')
  assert.equal(macWords('接続中のコンピューター'), '接続中のコンピューター')
  assert.equal(macWords('それ以外のコンピューターや Web で使った分は入らず'), 'それ以外のコンピューターや Web で使った分は入らず')
  assert.equal(macWords('Another computer holds this name at the relay.'), 'Another computer holds this name at the relay.')
})

test('the real sentences keep their punctuation, and the other computers stay', () => {
  assert.equal(macWords('スキップ済み：Oyakata が止まっていたか、コンピューターがスリープしていました'), 'スキップ済み：Oyakata が止まっていたか、Mac がスリープしていました')
  assert.equal(macWords('エージェントが起こすビルドや試験は、コンピューターの操作に先を譲ります。'), 'エージェントが起こすビルドや試験は、Mac の操作に先を譲ります。')
  assert.equal(macWords('「コンピューター」を（コンピューター）で'), '「Mac」を（Mac）で')
  assert.equal(macWords('ほかのコンピューターや Web で使った分は入らず'), 'ほかのコンピューターや Web で使った分は入らず')
  assert.equal(macWords('コンピューターのメモリ：{total} GiB 中'), 'Mac のメモリ：{total} GiB 中')
})
