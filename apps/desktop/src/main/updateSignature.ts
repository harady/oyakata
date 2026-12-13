// The check of a downloaded Windows update's signature, before it is installed.
//
// The updater checks it only when the build names the update's signer (publisherName, set by the
// release workflow when the installer is signed). Its own check starts PowerShell through a shell
// and not hidden, so a console window would show for a moment as each update is downloaded; and
// when PowerShell cannot be run or answers nothing it can read, it lets the update through. This
// one starts PowerShell hidden (shared/hiddenChild.ts), and refuses the update in every case but
// one: a valid signature, by a signer the build names.
import { join, normalize } from 'node:path'
import { execFileHidden } from '../shared/hiddenChild.ts'

/** The parts of a distinguished name ("CN=Name, O=Org, C=US"), their keys in capitals. */
export function nameParts(dn: string): Map<string, string> {
  const parts = new Map<string, string>()
  let i = 0
  while (i < dn.length) {
    while (dn[i] === ' ' || dn[i] === ',' || dn[i] === '+') i++
    const eq = dn.indexOf('=', i)
    if (eq < 0) break
    const key = dn.slice(i, eq).trim().toUpperCase()
    let value = ''
    i = eq + 1
    if (dn[i] === '"') {
      i++
      while (i < dn.length && dn[i] !== '"') {
        if (dn[i] === '\\' && i + 1 < dn.length) i++
        value += dn[i]
        i++
      }
      i++
    } else {
      while (i < dn.length && dn[i] !== ',' && dn[i] !== '+') {
        if (dn[i] === '\\' && i + 1 < dn.length) i++
        value += dn[i]
        i++
      }
      value = value.trim()
    }
    if (key && !parts.has(key)) parts.set(key, value)
  }
  return parts
}

/**
 * Whether the certificate's subject is one of the signers named: a full name ("CN=..., O=...")
 * matches when each of its parts is the subject's; a bare name, when it is the subject's CN.
 */
export function signerMatches(subject: string, names: readonly string[]): boolean {
  const of = nameParts(subject)
  return names.some((name) => {
    if (!name.includes('=')) return of.get('CN') === name
    const wanted = nameParts(name)
    return wanted.size > 0 && [...wanted].every(([key, value]) => of.get(key) === value)
  })
}

/** What PowerShell says of the file, read: null when the update may be installed, else why not. */
export function signatureVerdict(output: string, file: string, names: readonly string[]): string | null {
  let said: { status?: unknown; subject?: unknown; path?: unknown }
  try {
    said = JSON.parse(output.trim())
  } catch {
    return `The update's signature could not be read: ${output.trim().slice(0, 200) || 'no answer'}`
  }
  if (said.status !== 'Valid') return `The update is not validly signed (${String(said.status)})`
  if (typeof said.path === 'string' && normalize(said.path).toLowerCase() !== normalize(file).toLowerCase()) {
    return `The signature checked was another file's (${said.path})`
  }
  const subject = typeof said.subject === 'string' ? said.subject : ''
  if (!signerMatches(subject, names)) return `The update is signed by ${subject || 'no one'}, not by ${names.join(' | ')}`
  return null
}

// The file's path is passed in the environment, never written into the command, so no name can
// break out of it. The answer is written as UTF-8, for a signer's name in any language.
const CHECK = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$s = Get-AuthenticodeSignature -LiteralPath $env:OYAKATA_SIGNED_FILE',
  '@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject; path = [string]$s.Path } | ConvertTo-Json -Compress',
].join('; ')

/** electron-updater's verifyUpdateCodeSignature: resolves null when the update may be installed. */
export function verifyUpdateSignature(names: string[], file: string): Promise<string | null> {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve) => {
    execFileHidden(
      powershell,
      ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', CHECK],
      // An empty module path: one left by PowerShell 7, when the app is started from it, keeps
      // Windows PowerShell from loading its own modules.
      { timeout: 20_000, env: { ...process.env, PSModulePath: '', OYAKATA_SIGNED_FILE: file } },
      (error, stdout) => {
        if (error) resolve(`The update's signature could not be checked: ${error.message}`)
        else resolve(signatureVerdict(stdout, file, names))
      },
    )
  })
}
