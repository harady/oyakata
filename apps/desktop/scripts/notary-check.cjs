// Run before `pnpm dist:mac:signed`: a signed build is notarized too, or not built. Without
// notarization credentials electron-builder only warns and leaves the app un-notarized, which
// macOS still refuses to open. The credentials themselves stay in the keychain (or the
// environment of the build); this only checks that the build was told where they are.
const given = ['APPLE_KEYCHAIN_PROFILE', 'APPLE_API_KEY', 'APPLE_ID'].filter((name) => process.env[name])
if (process.platform !== 'darwin') {
  console.error('A signed macOS build is made on a Mac.')
  process.exit(1)
}
if (!given.length) {
  console.error(
    'Not notarized without credentials. Save them once with\n' +
      '  xcrun notarytool store-credentials <profile> --apple-id <Apple ID> --team-id <team ID>\n' +
      'and build with APPLE_KEYCHAIN_PROFILE=<profile> pnpm dist:mac:signed',
  )
  process.exit(1)
}
