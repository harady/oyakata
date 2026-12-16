import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

// Each version is published on GitHub as a pre-release first, under its plain version (v0.1.1,
// not v0.1.1-beta.1), and the mark is taken off a day later. On Stable electron-updater asks GitHub
// itself: this checks that it goes by that mark alone, with GitHub's answers stood in for. What
// Latest takes is checked in updateSource.test.ts.

const require = createRequire(import.meta.url)
const updaterDir = dirname(require.resolve('electron-updater/package.json'))
const { GitHubProvider } = require(join(updaterDir, 'out', 'providers', 'GitHubProvider.js')) as {
  GitHubProvider: new (options: object, updater: object, runtime: object) => { getLatestVersion(): Promise<{ tag: string; version: string }> }
}
const semver = createRequire(join(updaterDir, 'package.json'))('semver') as { parse(v: string): object }

const entry = (tag: string): string =>
  `<entry><id>tag:github.com,2008:Repository/1/${tag}</id><updated>2026-12-12T00:00:00Z</updated>` +
  `<link rel="alternate" type="text/html" href="https://github.com/owner/app/releases/tag/${tag}"/>` +
  `<title>${tag}</title><content type="html">No content.</content></entry>`

/** GitHub with v0.1.1 still marked pre-release and v0.1.0 its latest release. */
function github(asked: string[]) {
  const answers: Record<string, string> = {
    '/owner/app/releases.atom': `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entry('v0.1.1')}${entry('v0.1.0')}</feed>`,
    // The latest release GitHub names is never a pre-release.
    '/owner/app/releases/latest': JSON.stringify({ tag_name: 'v0.1.0' }),
  }
  for (const version of ['0.1.1', '0.1.0']) {
    answers[`/owner/app/releases/download/v${version}/latest.yml`] =
      `version: ${version}\nfiles:\n  - url: Oyakata-Setup-${version}.exe\n    sha512: x\n    size: 1\npath: Oyakata-Setup-${version}.exe\nsha512: x\nreleaseDate: '2026-12-12T00:00:00.000Z'\n`
  }
  return {
    async request(options: { path?: string }): Promise<string> {
      const path = (options.path ?? '').split('?')[0]!
      asked.push(path)
      const answer = answers[path]
      if (answer === undefined) throw new Error(`not stood in for: ${path}`)
      return answer
    },
  }
}

async function offered(current: string) {
  const asked: string[] = []
  const updater = { allowPrerelease: false, channel: null, currentVersion: semver.parse(current), fullChangelog: false }
  const provider = new GitHubProvider({ provider: 'github', owner: 'owner', repo: 'app' }, updater, { executor: github(asked), platform: 'win32', isUseMultipleRangeRequest: false })
  const info = await provider.getLatestVersion()
  return { tag: info.tag, version: info.version, asked }
}

test('Stable is offered only the release GitHub names latest, not one still marked pre-release', async () => {
  const { tag, version, asked } = await offered('0.1.0')
  assert.equal(tag, 'v0.1.0')
  assert.equal(version, '0.1.0')
  assert.ok(asked.includes('/owner/app/releases/latest'), asked.join(', '))
})

test('electron-updater never takes a pre-release by itself, and never goes back', () => {
  const source = readFileSync(join(import.meta.dirname, 'main', 'updater.ts'), 'utf8')
  assert.ok(source.includes('autoUpdater.allowPrerelease = false'))
  assert.ok(source.includes('autoUpdater.allowDowngrade = false'))
  // A channel name set on the updater would turn going back to an older version on.
  assert.ok(!/autoUpdater\.channel\s*=/.test(source))
})
