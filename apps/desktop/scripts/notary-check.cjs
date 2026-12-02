// Run before `pnpm dist:mac:signed`: a signed build is notarized too, or not built. Without
// notarization credentials electron-builder only warns and leaves the app un-notarized, which
// macOS still refuses to open; with only part of a set, it fails after building and signing.
// The credentials themselves stay in the keychain (or the environment of the build); this only
// checks that the build was told a whole set, and never prints a value.

/**
 * The ways electron-builder notarizes, in the order it picks them: the first one any of whose
 * `picked` variables is set is used, and then needs every one of its `vars`.
 */
const SETS = [
  { name: 'an Apple ID', picked: ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD'], vars: ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'] },
  { name: 'an App Store Connect API key', picked: ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'], vars: ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'] },
  { name: 'a keychain profile', picked: ['APPLE_KEYCHAIN_PROFILE'], vars: ['APPLE_KEYCHAIN_PROFILE'] },
]

/** What is wrong with the environment for a notarized build, or null when nothing is. */
function problem(env, platform) {
  if (platform !== 'darwin') return 'A signed macOS build is made on a Mac.'
  // electron-builder takes any value as given, even blank: so does this.
  const given = (name) => typeof env[name] === 'string' && env[name] !== ''
  const used = SETS.find((set) => set.picked.some(given))
  if (used) {
    const missing = used.vars.filter((name) => !given(name))
    return missing.length ? `Notarizing with ${used.name} also needs ${missing.join(', ')}.` : null
  }
  return (
    'Not notarized without credentials. Save them once with\n' +
    '  xcrun notarytool store-credentials <profile> --apple-id <Apple ID> --team-id <team ID>\n' +
    'and build with APPLE_KEYCHAIN_PROFILE=<profile> pnpm dist:mac:signed'
  )
}

if (require.main === module) {
  const found = problem(process.env, process.platform)
  if (found) {
    console.error(found)
    process.exit(1)
  }
}

module.exports = { problem }
