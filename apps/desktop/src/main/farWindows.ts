// What farParts.ts does otherwise on a Windows machine, reached over its OpenSSH server.
//
// The person may have set that server's shell to cmd or to PowerShell, which agree on no way to quote a
// word. So nothing sent there needs quoting: a script of ours goes to PowerShell packed in letters, what
// is to be written there comes as an archive for the `tar` that Windows has, and our programs are named
// from the home folder, where a command starts, as that may have a space in its name.

import { gzipSync } from 'node:zlib'

/** Windows PowerShell, given a script. Its profile, which may print words of its own, is left out. */
export function powershell(script: string): string[] {
  // Its progress would come as XML on the error output.
  const text = `$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);${script}`
  return ['powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(text, 'utf16le').toString('base64')]
}

/** A string of PowerShell's, whatever is in it. */
export const psString = (text: string): string => `'${text.replace(/['‘’‚‛]/g, '$&$&')}'`

const HOST = "$h=Join-Path $env:USERPROFILE '.oyakata\\host';"

/** What LOOK says of a Linux, for the folders named. */
export function lookWindows(names: readonly string[]): string {
  return (
    `${HOST}$p=$env:PROCESSOR_ARCHITEW6432;if(!$p){$p=$env:PROCESSOR_ARCHITECTURE};` +
    '"oyakata system: Windows $p";"oyakata home: $env:USERPROFILE";' +
    // The one of Windows itself: another before it on PATH may not open a zip.
    "$t=Join-Path $env:SystemRoot 'System32\\tar.exe';if(Test-Path $t){\"oyakata tar: $t\"};" +
    'if(Test-Path $h){"oyakata was here"};' +
    `foreach($f in ${names.map(psString).join(',')}){if(Test-Path (Join-Path $h $f)){"oyakata has: $f"}}`
  )
}

/** Makes the folder an archive is opened in, under a name of its own until it is whole. */
export const makePart = (part: string): string => `${HOST}$null=New-Item -ItemType Directory -Force (Join-Path $h ${psString(part)}) -ErrorAction Stop;"oyakata done"`

/** Gives the folder its name, once `node` in it runs when it is Node's (else ends with `doesNotRun`). */
export function keepPart(part: string, name: string, node: boolean, doesNotRun: number): string {
  const run = `$v=$null;try{$v=& (Join-Path $p 'node.exe') --version}catch{[Console]::Error.WriteLine("$_")};if(!$v){Remove-Item -Recurse -Force $p;exit ${doesNotRun}};`
  return (
    `${HOST}$ErrorActionPreference='Stop';$p=Join-Path $h ${psString(part)};$n=Join-Path $h ${psString(name)};${node ? run : ''}` +
    'if(Test-Path $n){Remove-Item -Recurse -Force $p}else{Rename-Item $p (Split-Path -Leaf $n)};"oyakata done"'
  )
}

export const dropPart = (part: string): string => `${HOST}Remove-Item -Recurse -Force (Join-Path $h ${psString(part)}) -ErrorAction SilentlyContinue`

/** A folder of ours there, as a command names it. */
export const ourPath = (...names: string[]): string => ['.oyakata', 'host', ...names].join('\\')

/** A path of ours there, or that of Windows's own `tar`: means the same to cmd and PowerShell as it stands. */
export const isWindowsProgram = (word: string): boolean => /^\.oyakata(\\[\w.-]+)+$/.test(word) || /^[A-Za-z]:(\\[\w.-]+)*\\tar\.exe$/.test(word)

/** What a helper there is given: a word either shell would read otherwise goes packed (see jobWords in src/host/far.ts). */
export const windowsWord = (word: string): string => (/^[\w.-]+$/.test(word) ? word : `b64:${Buffer.from(word).toString('base64url')}`)

/** An archive of files, by their paths in it, as `tar` opens it. */
export function tarOf(files: ReadonlyMap<string, Buffer>): Buffer {
  const pieces: Buffer[] = []
  for (const [path, data] of files) {
    if (Buffer.byteLength(path) > 100) throw new Error(`Too long a path for the archive: ${path}`)
    const head = Buffer.alloc(512)
    const number = (n: number, at: number, length: number): void => void head.write(n.toString(8).padStart(length - 1, '0'), at)
    head.write(path)
    number(0o600, 100, 8)
    number(0, 108, 8)
    number(0, 116, 8)
    number(data.length, 124, 12)
    number(0, 136, 12)
    head.write('        0', 148)
    head.write('ustar\x0000', 257)
    number(head.reduce((sum, byte) => sum + byte, 0), 148, 7)
    pieces.push(head, data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...pieces, Buffer.alloc(1024)]))
}
