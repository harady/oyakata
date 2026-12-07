// Which names the app's own web servers answer to. They listen on 127.0.0.1 only, but a web page
// elsewhere can point its own name at that address (DNS rebinding) and then talk to them as its
// own site. Such a request still carries the page's name in its Host header, so it is refused by
// that. The port is not looked at: a tunnel may bring a request in from another one.

/** A Host header that names this computer itself. */
export function isLocalHost(host: string | undefined): boolean {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(host ?? '')
}

/**
 * A Host header the phone's page answers to: this computer itself, or the name it has in the
 * tailnet, which `tailscale serve` passes on as the phone asked for it. Names under ts.net are
 * given out by Tailscale alone; `ownName` is for a tailnet that uses a domain of its own.
 */
export function phoneHostAllowed(host: string | undefined, ownName: string | null): boolean {
  if (isLocalHost(host)) return true
  const name = (host ?? '').replace(/(:\d{1,5})?$/, '').replace(/\.$/, '').toLowerCase()
  return /^([a-z0-9-]+\.)+ts\.net$/.test(name) || (!!ownName && name === ownName.toLowerCase())
}
