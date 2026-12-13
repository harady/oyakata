// Where the GitHub Releases check goes, apart from the updater (updater.ts), so it can be checked on
// its own.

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
