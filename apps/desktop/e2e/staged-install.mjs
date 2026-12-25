// Only on the disposable test runner. No installer built here is published.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

if (process.platform !== 'win32' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.env.GITHUB_REF !== 'refs/heads/try/stage-windows-update') throw Error('Runner only')
const require = createRequire(import.meta.url)
const builder = createRequire(require.resolve('electron-builder'))
const templates = join(builder.resolve('app-builder-lib/package.json'), '..', 'templates', 'nsis')
const dir = 'dist/win-unpacked'
const files = readdirSync(dir, { recursive: true }).filter(name => statSync(join(dir, name)).isFile())
if (files.length < 100 || files.some(name => /[$"\r\n]/.test(name))) throw Error('Unexpected package')
const hashes = files.map(name => {
  const digest = createHash('sha512').update(readFileSync(join(dir, name))).digest('hex')
  return 'ClearErrors\n' + '${StdUtils.HashFile} $R0 "SHA2-512" "$INSTDIR.next\\' + name + '"\nIfErrors failedStage\nStrCmp $R0 "' + digest + '" +2\n  Goto failedStage'
})
const cut = (phase) => [
  'StrCmp $R8 "' + phase + '" 0 skip' + phase,
  'FileOpen $R1 "$R9\\staged.ready" w',
  'FileWrite $R1 "' + phase + '"',
  'FileClose $R1',
  'Sleep 90000',
  'SetErrorLevel 14',
  'Quit',
  'skip' + phase + ':',
].join('\n')
const swap = readFileSync(new URL('./staged-install.nsh', import.meta.url), 'utf8')
  .replace('__VERIFY__', () => hashes.join('\n')).replace('__UNINSTALL__', '${UNINSTALL_FILENAME}')
  .replace('__MARK1__', cut('expanded')).replace('__MARK2__', cut('between')).replace('__MARK3__', cut('swapped'))
function patch(name, pattern, value) {
  const path = join(templates, name)
  const source = readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
  if (!pattern.test(source)) throw Error('Unknown template: ' + name)
  writeFileSync(path, source.replace(pattern, original => {
    if (name === 'installSection.nsh' && value === swap) {
      return [
        'ReadEnvStr $R8 "RUNNER_ENVIRONMENT"', 'StrCmp $R8 "github-hosted" +2', '  Abort',
        'ReadEnvStr $R8 "TRIAL_POINT"', 'StrCmp $R8 "control" 0 stagedRun',
        original.replace('!insertmacro installApplicationFiles', 'Goto installPayload'), 'stagedRun:', swap, 'registration:',
      ].join('\n')
    }
    if (name === 'include/extractAppPackage.nsh') {
      return original.replace('  Push $OUTDIR', [
        '  ReadEnvStr $R8 "TRIAL_POINT"', '  StrCmp $R8 "control" 0 extractBeside', '  Push $OUTDIR',
      ].join('\n')).replace('  DoneExtract7za:', [
        '  Goto DoneExtract7za', '  extractBeside:', '  Nsis7z::Extract "${FILE}"', '  DoneExtract7za:',
      ].join('\n'))
    }
    return value
  }))
}
patch('installSection.nsh', /!insertmacro uninstallOldVersion SHELL_CONTEXT[\s\S]*?!insertmacro installApplicationFiles/, swap)
patch('installSection.nsh', /!macro doStartApp/, 'RMDir /r "$INSTDIR.previous"\n!macro doStartApp')
patch('include/extractAppPackage.nsh', /!macro extractUsing7za FILE[\s\S]*?!macroend/, null)
console.log('Files checked before switching:', files.length)
