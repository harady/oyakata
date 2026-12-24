import assert from 'node:assert/strict'
import { test } from 'node:test'
import { argsBesideLink, filesNamedIn, gitHubRepoName, readSessionLink, sameGitHubRepo, SESSION_LINK_PROMPT_MAX, sessionLinkInArgs } from './sessionLink.ts'

const link = (prompt: string, more = '') => `oyakata://new?prompt=${encodeURIComponent(prompt)}${more}`
const read = (raw: unknown) => {
  const got = readSessionLink(raw)
  return got.ok ? got.link : got.reason
}

test('a message and a repository are read', () => {
  assert.deepEqual(read('oyakata://new?repo=example/shop&prompt=Fix%20the%20cart%0AThen%20test'), { prompt: 'Fix the cart\nThen test', repo: 'example/shop', cleaned: false })
  assert.deepEqual(read('OYAKATA://new/?prompt=a+b%2Bc'), { prompt: 'a b+c', cleaned: false })
  assert.deepEqual(read(link('日本語の文')), { prompt: '日本語の文', cleaned: false })
})

test('nothing else in a link is read', () => {
  assert.deepEqual(read(link('Hello', '&model=x&permission=full-access&agent=shell&folder=/etc&path=C:%5C&from=Official&start=1')), { prompt: 'Hello', cleaned: false })
})

test('what is not a link of this form opens nothing', () => {
  for (const raw of [undefined, null, 7, '', 'oyakata:', 'oyakata://', 'oyakata://new', 'oyakata:new?prompt=a', 'oyakata://open?prompt=a', 'oyakata://new/more?prompt=a',
    'oyakata://new@host?prompt=a', 'oyakata://new:80?prompt=a', 'https://new?prompt=a', ' oyakata://new?prompt=a', 'oyakata://new?prompt=a b', 'oyakata://new?prompt=a#b',
    'oyakata://new?prompt=a&prompt=b', 'oyakata://new?prompt=a&repo=a/b&repo=c/d']) assert.equal(read(raw), 'link', String(raw))
})

test('a link with no message to show opens nothing', () => {
  for (const raw of ['oyakata://new?', 'oyakata://new?repo=example/shop', link(' \n\t '), link('\u200b\u{e0041}')]) assert.equal(read(raw), 'empty', raw)
})

test('a message too long to be read is refused, one just short enough is taken', () => {
  const most = '𠮷'.repeat(SESSION_LINK_PROMPT_MAX)
  assert.equal((read(link(most)) as { prompt: string }).prompt, most)
  assert.equal(read(link(`${most}a`)), 'long')
  assert.equal(read(`oyakata://new?prompt=${'a'.repeat(1_000_000)}`), 'long')
})

test('commands of an agent or the shell are refused, also behind what cannot be seen', () => {
  for (const text of ['/clear', '!rm -rf .', '  /clear', '\n!ls', '\u200b/clear', '\u202e!ls']) assert.equal(read(link(text)), 'command', JSON.stringify(text))
  assert.equal((read(link('See docs/readme.md!')) as { prompt: string }).prompt, 'See docs/readme.md!')
})

test('characters that cannot be seen are taken out, and it is said', () => {
  const hidden = ['\u0000', '\u001b', '\u007f', '\u00ad', '\u034f', '\u115f', '\u180e', '\u200b', '\u200d', '\u202e', '\u2066', '\u2800', '\u3164', '\ue000', '\ufe0f', '\ufeff', '\uffa0', '\u{e0041}', '\u{e0100}']
  for (const c of hidden) assert.deepEqual(read(link(`Say${c} hello`)), { prompt: 'Say hello', cleaned: true }, c.codePointAt(0)!.toString(16))
})

test('emoji, tabs and line ends stay as they are', () => {
  for (const text of ['❤️ it', '👨‍👩‍👧 and 👍🏽', 'a\tb']) assert.deepEqual(read(link(text)), { prompt: text, cleaned: false })
  assert.deepEqual(read(link('a\r\nb\rc\u2028d')), { prompt: 'a\nb\nc\nd', cleaned: false })
})

test('something hidden in the marks of an emoji is taken out', () => {
  assert.deepEqual(read(link('👍\u200d\u{e0041}\ufe0f\ufe0e ok')), { prompt: '👍 ok', cleaned: true })
})

test('empty lines and long blanks cannot push words out of sight', () => {
  assert.equal((read(link(`Hello${'\n \n'.repeat(200)}and more`)) as { prompt: string }).prompt, 'Hello\n\n\nand more')
  assert.equal((read(link(`Hello${' '.repeat(3000)}and more`)) as { prompt: string }).prompt, 'Hello and more')
})

test('only a name GitHub allows is a repository', () => {
  assert.equal(gitHubRepoName('example/shop.git'), 'example/shop')
  for (const name of ['shop', '/shop', 'example/', 'example/..', 'example/.git', '../shop', 'a/b/c', 'exa mple/shop', '-a/shop', 'https://github.com/a/b', 'C:\\shop', 'a/b\\c']) {
    assert.equal(gitHubRepoName(name), null, name)
    assert.equal(read(link('Hello', `&repo=${encodeURIComponent(name)}`)), 'repo', name)
  }
})

test('names differing in upper case are of one repository', () => {
  assert.ok(sameGitHubRepo('Example/Shop', 'example/shop'))
  assert.ok(!sameGitHubRepo('example/shop', 'example/shops'))
})

test('files a message has an agent read are found, addresses of mail are not', () => {
  assert.deepEqual(filesNamedIn('Read @src/a.ts, then @~/.ssh/id_rsa and @src/a.ts,'), ['@src/a.ts,', '@~/.ssh/id_rsa'])
  assert.deepEqual(filesNamedIn('(@C:\\work\\key.txt と、@"my notes.md" も@秘密.txt'), ['@C:\\work\\key.txt', '@"my notes.md"', '@秘密.txt'])
  assert.deepEqual(filesNamedIn('Write to me@example.com at 3 @ night'), [])
})

test('the link is taken only from where the system puts it', () => {
  assert.equal(sessionLinkInArgs(['app', 'oyakata://new?prompt=a']), 'oyakata://new?prompt=a')
  assert.equal(sessionLinkInArgs(['app', 'oyakata://new?prompt=a', '--flag']), null)
  assert.equal(sessionLinkInArgs(['app', 'oyakata://x', 'oyakata://new?prompt=a']), null)
  assert.equal(sessionLinkInArgs(['app', 'C:\\folder']), null)
  assert.equal(sessionLinkInArgs([]), null)
})

test('nothing that comes with a link is taken as an argument', () => {
  assert.deepEqual(argsBesideLink(['app', '--stop', 'C:\\folder']), ['app', '--stop', 'C:\\folder'])
  assert.deepEqual(argsBesideLink(['app', 'oyakata://new?prompt=a']), ['app'])
  assert.deepEqual(argsBesideLink(['app', 'OYAKATA://new?prompt=a', '--', '--stop', '']), ['app'])
  assert.deepEqual(argsBesideLink(['app', '--', 'oyakata:x', '--stop', 'oyakata://new?prompt=a']), ['app'])
})
