import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { findLatest, githubStandIn, newerReleases, releasesAddress, updateChannelFile, updateFileName } from './main/updateSource.ts'

test('a stand-in for GitHub on this computer is asked instead', () => {
  assert.deepEqual(githubStandIn('http://127.0.0.1:8123'), { host: '127.0.0.1:8123', protocol: 'http' })
  assert.deepEqual(githubStandIn('http://localhost:8123/'), { host: 'localhost:8123', protocol: 'http' })
  assert.deepEqual(githubStandIn('https://[::1]:9443'), { host: '[::1]:9443', protocol: 'https' })
})

test('unset, unreadable or elsewhere, GitHub itself is asked', () => {
  assert.equal(githubStandIn(undefined), null)
  assert.equal(githubStandIn(''), null)
  assert.equal(githubStandIn('127.0.0.1:8123'), null)
  assert.equal(githubStandIn('http://example.com:8123'), null)
  assert.equal(githubStandIn('http://127.0.0.1.example.com'), null)
  assert.equal(githubStandIn('file:///C:/releases'), null)
})

test('Windows on Arm reads its own update file; every other build reads the one electron-updater picks', () => {
  assert.deepEqual(updateChannelFile('win32', 'arm64'), { channel: 'latest-arm64' })
  assert.deepEqual(updateChannelFile('win32', 'x64'), {})
  assert.deepEqual(updateChannelFile('darwin', 'arm64'), {})
  assert.deepEqual(updateChannelFile('linux', 'arm64'), {})
})

test('the update file asked for is the one electron-updater reads on each system', () => {
  const require = createRequire(import.meta.url)
  const { Provider } = require(join(dirname(require.resolve('electron-updater/package.json')), 'out', 'providers', 'Provider.js')) as {
    Provider: new (runtime: object) => { getDefaultChannelName(): string }
  }
  const before = process.env.TEST_UPDATER_ARCH
  try {
    for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'arm64'], ['linux', 'x64'], ['linux', 'arm64']] as const) {
      process.env.TEST_UPDATER_ARCH = arch
      assert.equal(updateFileName(platform, arch), `${new Provider({ platform }).getDefaultChannelName()}.yml`)
    }
  } finally {
    if (before === undefined) delete process.env.TEST_UPDATER_ARCH
    else process.env.TEST_UPDATER_ARCH = before
  }
  assert.equal(updateFileName('win32', 'arm64'), 'latest-arm64.yml')
})

/** GitHub's releases feed, naming these tags in this order. */
const feed = (...tags: string[]): string => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">
  <link type="text/html" rel="alternate" href="https://github.com/harady/oyakata/releases"/>
${tags.map((tag) => `  <entry><id>tag:github.com,2008:Repository/1/${tag}</id>
    <link rel="alternate" type="text/html" href="https://github.com/harady/oyakata/releases/tag/${tag}"/>
    <title>${tag}</title><content type="html">&lt;a href=&quot;https://github.com/harady/oyakata/releases/tag/v9.9.9&quot;&gt;x&lt;/a&gt;</content></entry>`).join('\n')}
</feed>`

test('the newer versions are read from the feed, the newest first whatever its order', () => {
  assert.deepEqual(newerReleases(feed('v0.1.9', 'v0.1.10', 'v0.1.8', 'v0.1.7'), '0.1.8'), ['0.1.10', '0.1.9'])
  assert.deepEqual(newerReleases(feed('v0.1.8', 'v0.1.7'), '0.1.8'), [])
  assert.deepEqual(newerReleases(feed('nightly', 'v0.2.0-beta.1', 'v0.1.9'), '0.1.8'), ['0.1.9'])
  // An address named in a version's notes is no version; a feed that names none is no answer.
  assert.equal(newerReleases(feed('nightly'), '0.1.8'), null)
  assert.equal(newerReleases('', '0.1.8'), null)
})

const RELEASES = releasesAddress(null)
/** GitHub with these tags in its feed, and an update file for the versions built. */
function github(tags: string[], built: string[]) {
  const asked: string[] = []
  return {
    asked,
    ask: async (url: string): Promise<string | null> => {
      asked.push(url)
      if (url === `${RELEASES}.atom`) return feed(...tags)
      const version = /\/download\/v([^/]+)\/latest\.yml$/.exec(url)?.[1]
      return version && built.includes(version) ? `version: ${version}\n` : null
    },
  }
}

test('a version whose files are not there yet is passed over for the next newer one', async () => {
  const { ask, asked } = github(['v0.1.9', 'v0.1.8', 'v0.1.7'], ['0.1.8', '0.1.7'])
  assert.deepEqual(await findLatest(RELEASES, '0.1.7', 'latest.yml', ask), { version: '0.1.8', preparing: '0.1.9' })
  assert.equal(asked.at(-1), 'https://github.com/harady/oyakata/releases/download/v0.1.8/latest.yml')
})

test('when only that one is newer, it is said to be prepared, and no older one is offered', async () => {
  const { ask, asked } = github(['v0.1.9', 'v0.1.8', 'v0.1.7'], ['0.1.8', '0.1.7'])
  assert.deepEqual(await findLatest(RELEASES, '0.1.8', 'latest.yml', ask), { version: null, preparing: '0.1.9' })
  assert.equal(asked.length, 2, 'the version it has is not asked for')
})

test('with nothing newer only the feed is read', async () => {
  const { ask, asked } = github(['v0.1.8', 'v0.1.7'], ['0.1.8', '0.1.7'])
  assert.deepEqual(await findLatest(RELEASES, '0.1.8', 'latest.yml', ask), { version: null, preparing: null })
  assert.deepEqual(asked, ['https://github.com/harady/oyakata/releases.atom'])
})

test('a feed that is not there is a failed check, not "up to date"', async () => {
  await assert.rejects(findLatest(RELEASES, '0.1.8', 'latest.yml', async () => null), /Cannot find/)
})
