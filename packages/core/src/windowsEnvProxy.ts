/**
 * Windows PowerShell 5.1 ignores HTTPS_PROXY: its web cmdlets (and so `irm … | iex`, the way most
 * agents install on Windows) go only the way the system's proxy settings say. On a network whose
 * proxy is named only in the environment, the vendor's own install command then cannot reach the
 * internet. This script, run as such a shell starts, makes that one shell follow the proxy the
 * environment names, as curl, git and Node in it already do. It changes nothing when no proxy is
 * named, or when the system's settings already send the request through one; nothing outside that
 * shell is changed, and the proxy's address and password are read from the environment there, never
 * written on its command line.
 */
export const POWERSHELL_ENV_PROXY = [
  // In a script block of its own, so none of its variables stay in the shell; anything it cannot
  // read leaves the shell as it is, with nothing printed.
  "& { try {",
  "  $ErrorActionPreference = 'Stop'",
  "  $p = $env:HTTPS_PROXY; if (-not $p) { $p = $env:HTTP_PROXY }",
  "  if (-not $p) { return }",
  "  if ($p -notmatch '://') { $p = 'http://' + $p }",
  "  $a = [uri]$p",
  // .NET Framework takes only http proxies: with any other, requests go as before.
  "  if ($a.Scheme -ne 'http') { return }",
  "  $u = 'https://example.com/'; $d = [System.Net.WebRequest]::DefaultWebProxy",
  "  if ($d -and $d.GetProxy($u).AbsoluteUri -ne $u) { return }",
  "  $x = New-Object System.Net.WebProxy(($a.Scheme + '://' + $a.Host + ':' + $a.Port), $true)",
  // .NET matches each entry against "scheme://host[:port]".
  "  $b = @(($env:NO_PROXY -split '[,\\s]+') | Where-Object { $_ } | ForEach-Object { if ($_ -eq '*') { '.*' } else { '://(.*\\.)?' + [regex]::Escape($_.TrimStart('*').TrimStart('.')) + '(:\\d+)?$' } })",
  "  if ($b.Count) { $x.BypassList = $b }",
  "  if ($a.UserInfo) { $n, $w = $a.UserInfo -split ':', 2; $x.Credentials = New-Object System.Net.NetworkCredential([uri]::UnescapeDataString($n), [uri]::UnescapeDataString([string]$w)) }",
  "  [System.Net.WebRequest]::DefaultWebProxy = $x",
  "} catch { } }",
].join('\n')

/** A script for PowerShell's -EncodedCommand: base64 of its UTF-16LE text. */
export function powershellEncoded(script: string): string {
  let bytes = ''
  for (let i = 0; i < script.length; i++) {
    const c = script.charCodeAt(i)
    bytes += String.fromCharCode(c & 0xff, c >> 8)
  }
  return btoa(bytes)
}
