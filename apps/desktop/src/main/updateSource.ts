// Where the GitHub Releases check goes, apart from the updater (updater.ts), so it can be checked on
// its own.

import { newerVersion } from '@oyakata/core'

/** The same place as `publish` in electron-builder.yml. */
export const GITHUB = { owner: 'harady', repo: 'oyakata' }

/**
 * A server on this computer that answers as GitHub does, named by OYAKATA_UPDATE_GITHUB_URL, for
 * the GitHub Releases check (see the top of updater.ts): its host and protocol for electron-updater's
 * GitHub provider. None (GitHub itself) when unset, unreadable, or not on this computer. A host other
 * than github.com is asked as GitHub Enterprise is: its latest release at
 * /api/v3/repos/<owner>/<repo>/releases/latest, the feed and the downloads at the same paths as on
 * github.com.
 */
export function githubStandIn(given: string | undefined): { host: string; protocol: 'http' | 'https' } | null {
  if (!given) return null
  let url: URL
  try {
    url = new URL(given)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase())) return null
  return { host: url.host, protocol: url.protocol === 'http:' ? 'http' : 'https' }
}

/**
 * The update file to read, where it is not the one electron-updater picks by itself. On Windows it
 * reads latest.yml whatever the processor; the release workflow builds the installers for Windows
 * on Arm apart and lists them in latest-arm64.yml, so that an x64 copy is never offered an Arm
 * installer, nor the other way round. Nothing (electron-updater's own) everywhere else: on macOS one
 * latest-mac.yml lists both, and on Linux it adds the processor to the name itself.
 */
export function updateChannelFile(platform: NodeJS.Platform, arch: string): { channel: string } | Record<string, never> {
  return platform === 'win32' && arch === 'arm64' ? { channel: 'latest-arm64' } : {}
}

/** That file's whole name on this computer, as electron-updater makes it. */
export function updateFileName(platform: NodeJS.Platform, arch: string): string {
  const own = updateChannelFile(platform, arch)
  const system = platform === 'darwin' ? '-mac' : platform === 'linux' ? `-linux${arch === 'x64' ? '' : `-${arch}`}` : ''
  return `${'channel' in own ? own.channel : 'latest'}${system}.yml`
}

/**
 * The versions in GitHub's releases feed (releases.atom) that are newer than the app's, the newest
 * first. Null when it names no version at all: it is not the feed it should be.
 */
export function newerReleases(feed: string, current: string): string[] | null {
  const versions = [...feed.matchAll(/<link\b[^>]*\bhref="[^"]*\/releases\/tag\/v(\d+\.\d+\.\d+)"/g)].map((m) => m[1]!)
  if (!versions.length) return null
  return [...new Set(versions)].filter((v) => newerVersion(current, v)).sort((a, b) => (newerVersion(a, b) ? 1 : -1))
}

/** What the Latest channel found on GitHub. */
export interface LatestFound {
  /** The newest version there is an update file for, newer than the app's. */
  version: string | null
  /** A newer one yet, that is in the feed without its files: it is still being built. */
  preparing: string | null
}

/**
 * The newest version that can be installed. The feed also lists a version's tag before its files are
 * there, at the top: that one is passed over for the next, and named as being prepared.
 * `ask` reads an address, giving null when there is nothing there.
 */
export async function findLatest(releases: string, current: string, file: string, ask: (url: string) => Promise<string | null>): Promise<LatestFound> {
  const newer = newerReleases((await ask(`${releases}.atom`)) ?? '', current)
  if (!newer) throw new Error('Cannot find a version in the releases feed')
  let preparing: string | null = null
  for (const version of newer) {
    if (await ask(`${releaseFiles(releases, version)}${file}`)) return { version, preparing }
    preparing ??= version
  }
  return { version: null, preparing }
}

/** Where a version's files are. */
export const releaseFiles = (releases: string, version: string): string => `${releases}/download/v${version}/`

/** The releases' address, on GitHub or on the stand-in for it. */
export function releasesAddress(standIn: ReturnType<typeof githubStandIn>): string {
  return `${standIn?.protocol ?? 'https'}://${standIn?.host ?? 'github.com'}/${GITHUB.owner}/${GITHUB.repo}/releases`
}
