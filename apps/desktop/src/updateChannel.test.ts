import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

// Each version is published on GitHub as a pre-release first, under its plain version (v0.1.1,
// not v0.1.1-beta.1), and the mark is taken off a day later. The Update channel setting turns
// electron-updater's allowPrerelease on for Latest: these check that it then tells the two apart
// by the mark alone, with GitHub's answers stood in for.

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

async function offered(allowPrerelease: boolean, current = '0.1.0') {
  const asked: string[] = []
  const updater = { allowPrerelease, channel: null, currentVersion: semver.parse(current), fullChangelog: false }
  const provider = new GitHubProvider({ provider: 'github', owner: 'owner', repo: 'app' }, updater, { executor: github(asked), platform: 'win32', isUseMultipleRangeRequest: false })
  const info = await provider.getLatestVersion()
  return { tag: info.tag, version: info.version, asked }
}

test('Stable is offered only the release GitHub names latest, not one still marked pre-release', async () => {
  const { tag, version, asked } = await offered(false)
  assert.equal(tag, 'v0.1.0')
  assert.equal(version, '0.1.0')
  assert.ok(asked.includes('/owner/app/releases/latest'), asked.join(', '))
})

test('Latest is offered the newest version, even while it is marked pre-release', async () => {
  const { tag, version, asked } = await offered(true)
  assert.equal(tag, 'v0.1.1')
  assert.equal(version, '0.1.1')
  assert.ok(asked.includes('/owner/app/releases/download/v0.1.1/latest.yml'), asked.join(', '))
})

test('the setting turns allowPrerelease on only for Latest from GitHub, and never allows going back', () => {
  const source = readFileSync(join(import.meta.dirname, 'main', 'updater.ts'), 'utf8')
  assert.ok(source.includes("autoUpdater.allowPrerelease = !url && !dir && channel === 'latest'"))
  assert.ok(source.includes('autoUpdater.allowDowngrade = false'))
  // A channel name set on the updater would turn going back to an older version on.
  assert.ok(!/autoUpdater\.channel\s*=/.test(source))
})
