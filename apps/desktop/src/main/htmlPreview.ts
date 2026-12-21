import { createHash, randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { mkdir, open, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { app, session, type IpcMain, type WebContents } from 'electron'
import { insidePath } from '@oyakata/core'
import { changeSides, folderOk, sessionFolderHolding } from './changes'
import type { ChangePreviews, ChangePreviewSide } from '../shared/api'

export const HTML_SCHEME = 'oyakata-preview'
export const HTML_PARTITION = 'oyakata-html-preview'
const MAX_BYTES = 8 * 1024 * 1024
const assets: Record<string, string> = {
  '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
}
/** `held`: a page served from memory (a side of a change), by the name it has in the folder. */
interface Grant { folder: string; document: string; held?: { name: string; data: Buffer }; url: string; owner: WebContents; stop: () => void }
const RELOAD_DELAY_MS = 300
/** A figure from a chat is kept as a page of its own, in the app's data, so a tab can show it. */
const FIGURE_MAX_CHARS = 1_000_000
const FIGURES_KEPT = 100
const figuresFolder = () => join(app.getPath('userData'), 'figures')
const isFigure = (path: string) => dirname(resolve(path)).toLowerCase() === resolve(figuresFolder()).toLowerCase()
const grants = new Map<string, Grant>()
const watched = new WeakSet<WebContents>()
const resourcePath = (root: string, file: string) => relative(root, file).split(sep).join('/')

export function isPreviewAddress(url: string): boolean {
  try { return grants.get(new URL(url).hostname)?.url === url.split('#')[0] } catch { return false }
}

/** Watches only the open document (through its folder, by name, so editors that replace the file are seen) and tells the page to reload once writes settle. */
function watchDocument(token: string, owner: WebContents, document: string): () => void {
  let timer: NodeJS.Timeout | undefined
  let watcher: ReturnType<typeof watch> | undefined
  const name = basename(document)
  try {
    watcher = watch(dirname(document), { persistent: false }, (_event, changed) => {
      if (changed && changed.toString() !== name) return
      clearTimeout(timer)
      timer = setTimeout(() => { if (!owner.isDestroyed()) owner.send('html-preview:changed', token) }, RELOAD_DELAY_MS)
    })
    watcher.on('error', () => {})
  } catch { /* the preview still works without live reload */ }
  return () => { clearTimeout(timer); watcher?.close() }
}

function dropGrant(token: string): void {
  grants.get(token)?.stop()
  grants.delete(token)
}

/** Keeps a figure's page, and the newest ones before it; older ones go. */
async function saveFigure(document: unknown, title: unknown): Promise<string | null> {
  if (typeof document !== 'string' || !document || document.length > FIGURE_MAX_CHARS) return null
  const folder = figuresFolder()
  await mkdir(folder, { recursive: true })
  // Named for the figure's title, so its tab says what it holds; the hash keeps two figures apart.
  const name = (typeof title === 'string' ? title : '').replace(/[\u0000-\u001f<>:"/\\|?*.]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 40)
  const file = join(folder, (name ? name + '-' : '') + createHash('sha256').update(document).digest('hex').slice(0, 12) + '.html')
  await writeFile(file, document, 'utf8')
  const kept = await Promise.all((await readdir(folder)).filter(name => name.endsWith('.html')).map(async name => ({ name, at: (await stat(join(folder, name))).mtimeMs })))
  for (const old of kept.sort((a, b) => b.at - a.at).slice(FIGURES_KEPT)) await unlink(join(folder, old.name)).catch(() => {})
  return file
}

async function grantPreview(owner: WebContents, path: unknown) {
  if (typeof path !== 'string' || !/\.html?$/i.test(path)) return null
  const folder = isFigure(path) ? figuresFolder() : sessionFolderHolding(path)
  if (!folder) return null
  const [root, document] = await Promise.all([realpath(folder), realpath(path)])
  if (!insidePath(resourcePath(root, document)) || !/\.html?$/i.test(document) || owner.isDestroyed()) return null
  const documentStat = await stat(document)
  if (!documentStat.isFile() || documentStat.size > MAX_BYTES || owner.isDestroyed()) return null
  return grant(owner, resourcePath(root, document), (token) => ({ folder, document, stop: watchDocument(token, owner, document) }))
}

function grant(owner: WebContents, name: string, made: (token: string) => Omit<Grant, 'owner' | 'url'>) {
  const token = randomUUID()
  const url = HTML_SCHEME + '://' + token + '/' + name.split('/').map(encodeURIComponent).join('/')
  grants.set(token, { ...made(token), owner, url })
  if (!watched.has(owner)) {
    watched.add(owner)
    const clear = () => {
      for (const [key, grant] of grants) if (grant.owner === owner) dropGrant(key)
    }
    owner.once('destroyed', clear)
    owner.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) clear()
    })
  }
  return { token, url }
}

const htmlPath = (p: unknown): p is string => typeof p === 'string' && insidePath(p) && /\.html?$/i.test(p)

/**
 * The pages before and after one file's change, each held as it was read and drawn as the preview
 * draws a file. What a page draws on (styles, pictures) is read from the folder as it is now.
 * 'unchanged' when both sides still are what `known` named.
 */
async function grantChangePreviews(owner: WebContents, folder: unknown, group: unknown, path: unknown, oldPath: unknown,
  scope: unknown, comparison: unknown, known: unknown): Promise<ChangePreviews | 'unchanged' | null> {
  const sides = await changeSides(folder, group, path, oldPath, scope, comparison, htmlPath, MAX_BYTES)
  if (!sides || owner.isDestroyed()) return null
  const revision = createHash('sha256').update(JSON.stringify([sides.oldName, sides.name, sides.before, sides.after])).digest('hex')
  if (revision === known) return 'unchanged'
  // Each under the name it had, so a moved page finds its styles and pictures where it was.
  const page = (name: string, data: string | null): ChangePreviewSide => data === null || data === 'unavailable' ? data
    : grant(owner, name, () => ({ folder: sides.folder, document: '', held: { name, data: Buffer.from(data, 'base64') }, stop: () => {} }))
  return { revision, before: page(sides.oldName, sides.before), after: page(sides.name, sides.after) }
}

const pageResponse = (data: Uint8Array<ArrayBuffer>, type: string) => new Response(data, { headers: {
  'Content-Type': type,
  'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
} })

async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const grant = grants.get(url.hostname)
  if (request.method !== 'GET' || !grant || !(folderOk(grant.folder) || grant.folder === figuresFolder())) return new Response(null, { status: 403 })
  const path = decodeURIComponent(url.pathname.slice(1))
  if (!insidePath(path) || /[:\\]/.test(path)) return new Response(null, { status: 403 })
  if (grant.held && path === grant.held.name) return pageResponse(new Uint8Array(grant.held.data), 'text/html')
  const root = await realpath(grant.folder)
  const real = await realpath(resolve(root, path))
  if (!insidePath(resourcePath(root, real))) return new Response(null, { status: 403 })
  const type = real === grant.document ? 'text/html' : assets[extname(real).toLowerCase()]
  if (!type) return new Response(null, { status: 403 })
  const file = await open(real, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > MAX_BYTES) return new Response(null, { status: 413 })
    const data = new Uint8Array(stat.size)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return pageResponse(data.subarray(0, offset), type)
  } finally { await file.close() }
}

export function registerHtmlPreview(ipc: IpcMain): void {
  ipc.handle('html-preview:open', (event, path: unknown) => grantPreview(event.sender, path).catch(() => null))
  ipc.handle('html-preview:open-change', (event, folder, group, path, oldPath, scope, comparison, known) =>
    grantChangePreviews(event.sender, folder, group, path, oldPath, scope, comparison, known).catch(() => null))
  ipc.handle('html-preview:save-figure', (_event, document: unknown, title: unknown) => saveFigure(document, title).catch(() => null))
  ipc.on('html-preview:close', (event, token: unknown) => {
    if (typeof token === 'string' && grants.get(token)?.owner === event.sender) dropGrant(token)
  })
  const viewer = session.fromPartition(HTML_PARTITION)
  viewer.setPermissionCheckHandler(() => false)
  viewer.setPermissionRequestHandler((_wc, _permission, answer) => answer(false))
  viewer.on('will-download', (event) => event.preventDefault())
  viewer.webRequest.onBeforeRequest((details, answer) => {
    answer({ cancel: !details.url.startsWith(HTML_SCHEME + '://') && !details.url.startsWith('data:image/') })
  })
  viewer.protocol.handle(HTML_SCHEME, request => serve(request).catch(() => new Response(null, { status: 404 })))
}
