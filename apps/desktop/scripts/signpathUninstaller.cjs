// electron-builder's signing hook for a release signed through SignPath (release.yml). It signs
// nothing itself: the signing is done outside the build, by SignPath, on files uploaded to it.
//
// The NSIS uninstaller is the one file that is on disk only for a moment, while the installer is
// built: written, handed to this hook, then packed into the installer. So in the first build this
// hook keeps a copy of it to be signed with the app's other files
// (OYAKATA_WIN_UNINSTALLER_EXPORT), and in the second build, made from the signed app with
// --prepackaged, it puts the signed copy in its place before it is packed
// (OYAKATA_WIN_UNINSTALLER_SIGNED). Every other file it is handed is left as it is.
//
// Given only for a signed release (`-c.win.signtoolOptions.sign=./scripts/signpathUninstaller.cjs`):
// other builds have no hook and are not signed.
const { copyFileSync, existsSync, mkdirSync } = require('node:fs')
const { basename, dirname } = require('node:path')

/** electron-builder names it `<installer name>__uninstaller.exe`. */
const isUninstaller = (file) => typeof file === 'string' && basename(file).endsWith('__uninstaller.exe')

function relay(file, env = process.env) {
  if (!isUninstaller(file)) return 'left'
  const signed = env.OYAKATA_WIN_UNINSTALLER_SIGNED
  const exportTo = env.OYAKATA_WIN_UNINSTALLER_EXPORT
  if (signed) {
    // Refused rather than packed unsigned: a release is either signed through or not built.
    if (!existsSync(signed)) throw new Error(`No signed uninstaller at ${signed}`)
    copyFileSync(signed, file)
    return 'signed'
  }
  if (exportTo) {
    mkdirSync(dirname(exportTo), { recursive: true })
    copyFileSync(file, exportTo)
    return 'exported'
  }
  return 'left'
}

// Called once for each file and each hash (sha1, sha256): copying again is harmless.
module.exports = async function sign(configuration) {
  const done = relay(configuration && configuration.path)
  if (done !== 'left') console.log(`[signpath] uninstaller ${done}: ${configuration.path}`)
}
module.exports.relay = relay
module.exports.isUninstaller = isUninstaller
