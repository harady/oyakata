// Images in the chat that an agent's tools gave (an image made, a screenshot, an image file
// read). A conversation file holds each as a data URL of a few megabytes; passed to the page
// as it is, every update of the chat would carry it again, and the page would keep it in
// memory for as long as the conversation is open. So each is written once to a file of its
// own, named by its content, and the page is given an address that the app serves from that
// folder only (`oyakata-image://chat/<hash>.<type>`).
//
// An image Codex made is also saved by Codex itself (`<CODEX_HOME>/generated_images/<conversation>/`);
// when that file is there, it is shown from there and nothing is written
// (`oyakata-image://codex/<conversation>/<file>`). Only images that are nowhere but in the
// conversation are written. Those can always be made again from it, so the ones not shown for a
// month go, and the oldest beyond 512 MB.
//
// A conversation on another machine is read there (see farChat.ts), with that machine's images in
// a folder there. Their addresses name the machine (`oyakata-image://far/<machine>/chat/<file>`,
// `…/codex/…`, `…/grok/…`); one that is shown is fetched once, and kept here with the others.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, unlinkSync, utimesSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { isImageFile, type ChatEntry } from '@oyakata/core'
import { codexHomes, grokHome } from './vendorHome.ts'
import { APP_ORIGIN } from './ipcSender.ts'

export const CHAT_IMAGE_SCHEME = 'oyakata-image'

const DATA_URL = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/
const FILE_NAME = /^[0-9a-f]{64}\.(png|jpeg|gif|webp)$/
/** A file Codex saved an image it made to: `<conversation id>/<name>`. */
const CODEX_FOLDER = /^[0-9a-f-]{8,64}$/
const CODEX_FILE = /^[\w.-]{1,128}\.(png|jpe?g|gif|webp)$/i
/** A file Grok Build saved an image to: `sessions/<folder>/<conversation id>/images/<name>`; the folder is named by the project's path, as it is written (`c%3A%5C…`). */
const GROK_FOLDER = /^[\w%.-]{1,400}$/
const TYPES: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/** An image larger than this (as base64) is not shown. */
const MAX_BASE64 = 40 * 1024 * 1024
/** Files not shown for this long are removed, and the oldest beyond the total. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000
const KEEP_BYTES = 512 * 1024 * 1024

let folder: string | null = null
/** What this process's addresses start with: on another machine, with that machine's name in them. */
let head = `${CHAT_IMAGE_SCHEME}://`
/**
 * Files being written: an address asked for before its file is there waits for it. The chat worker
 * writes them and the main process serves them, so there the worker waits for them instead (see
 * imagesWritten).
 */
const writing = new Map<string, Promise<void>>()
/** Files known to be there, so a conversation read again does not write them again. */
const written = new Set<string>()

/** Where the files go; called once the app knows its data folder (and in the chat worker, told by it). */
export function setChatImageFolder(path: string): void {
  folder = path
  mkdirSync(folder, { recursive: true })
}

/** What the addresses of another machine's images start with. */
export const farImageHead = (machine: string): string => `${CHAT_IMAGE_SCHEME}://far/${encodeURIComponent(machine)}/`

/** On another machine, the chat worker is told by which name the app knows it: its images' addresses say so. */
export function setChatImageMachine(machine: string): void {
  head = farImageHead(machine)
}

/** Where the files go, once known. */
export const chatImageFolder = (): string | null => folder

/**
 * Once the files being written now are there. The chat worker writes them, and the main process
 * serves them: the worker waits for them before it passes on the addresses.
 */
export async function imagesWritten(): Promise<void> {
  await Promise.all([...writing.values()])
}

/** The address for an image given as a data URL, written to its file if it is not there yet. */
export function chatImageAddress(url: string): string | null {
  if (!folder || url.length > MAX_BASE64) return null
  const m = DATA_URL.exec(url)
  if (!m) return null
  const name = `${createHash('sha256').update(m[2]!).digest('hex')}.${m[1]}`
  if (!written.has(name) && !writing.has(name)) {
    const file = join(folder, name)
    const done = (async () => {
      try {
        // Already there from an earlier run: marked as shown, so it is kept.
        const now = new Date()
        utimesSync(file, now, now)
      } catch {
        await writeWholeImage(file, m[2]!)
      }
      written.add(name)
    })()
      .catch(() => {})
      .finally(() => writing.delete(name))
    writing.set(name, done)
  }
  return `${head}chat/${name}`
}

/** Writes an image; half of one (a full disk) is not left to be served ever after. */
async function writeWholeImage(file: string, base64: string): Promise<void> {
  try {
    await writeFile(file, Buffer.from(base64, 'base64'))
  } catch (err) {
    await rm(file, { force: true }).catch(() => {})
    throw err
  }
}

/** Where Codex saves the images it makes. */
function codexImagesFolders(): string[] {
  return codexHomes().map((home) => join(home, 'generated_images'))
}

/**
 * The address of a file Codex saved an image to, when it is one of Codex's own (in its folder of
 * generated images, under a conversation's folder) and is there; null otherwise.
 */
export function codexImageAddress(file: string): string | null {
  if (!file) return null
  for (const root of codexImagesFolders()) {
    const inside = relative(root, file)
    const [folder, name, ...more] = inside.split(sep)
    if (more.length || !folder || !name || !CODEX_FOLDER.test(folder) || !CODEX_FILE.test(name)) continue
    if (existsSync(join(root, folder, name))) return `${head}codex/${folder}/${name}`
  }
  return null
}

/** Where Grok Build keeps its conversations. */
function grokSessionsFolder(): string {
  return join(grokHome(), 'sessions')
}

/**
 * The address of a file Grok Build saved an image to, when it is one of Grok's own (in its folder
 * of a conversation's images) and is there; null otherwise.
 */
export function grokImageAddress(file: string): string | null {
  if (!file) return null
  const [folder, conversation, images, name, ...more] = relative(grokSessionsFolder(), file).split(sep)
  if (more.length || images !== 'images' || !folder || !conversation || !name) return null
  if (folder === '.' || folder === '..' || !GROK_FOLDER.test(folder) || !CODEX_FOLDER.test(conversation) || !CODEX_FILE.test(name)) return null
  if (!existsSync(join(grokSessionsFolder(), folder, conversation, 'images', name))) return null
  return `${head}grok/${encodeURIComponent(folder)}/${conversation}/${name}`
}

/**
 * The address of an image a Grok Build conversation holds, by the name its reply gives it
 * (`images/<name>`: the agent names an image it made in its own folder of the conversation's
 * images, not in the project); null when the conversation has none of that name.
 */
export function grokImageNamed(conversation: string, name: string): string | null {
  if (!CODEX_FOLDER.test(conversation) || !CODEX_FILE.test(name)) return null
  let folders: string[]
  try {
    folders = readdirSync(grokSessionsFolder())
  } catch {
    return null
  }
  for (const folder of folders) {
    const address = grokImageAddress(join(grokSessionsFolder(), folder, conversation, 'images', name))
    if (address) return address
  }
  return null
}

/**
 * The addresses for the images a tool of an agent run over ACP gave: the files it saved them to
 * (an image made), and the data it returned (an image file read, which the app keeps a file of
 * its own for, as for the images of a conversation file).
 */
export function acpImageAddresses(files: readonly string[] | undefined, urls: readonly string[] | undefined): string[] {
  const out: string[] = []
  for (const file of files ?? []) {
    const address = grokImageAddress(file)
    if (address) out.push(address)
  }
  for (const url of urls ?? []) {
    const address = chatImageAddress(url)
    if (address) out.push(address)
  }
  return out
}

/**
 * The entries with each image a tool gave as an address rather than its data: the file the agent
 * saved it to, or else the app's own copy. One that can be neither is left out.
 */
export function withImageAddresses(entries: ChatEntry[]): ChatEntry[] {
  return entries.map((e) => {
    if (e.kind !== 'tool-result' || !e.images?.length) return e
    const { imageFiles, ...rest } = e
    const images = e.images.map((url, i) => codexImageAddress(imageFiles?.[i] ?? '') ?? chatImageAddress(url)).filter((a): a is string => a !== null)
    return { ...rest, images }
  })
}

/** An image of another machine's: which, its address there, and the name it is kept by here (null: not such an address). */
function farImageOf(url: string): { machine: string; address: string; name: string } | null {
  const m = /^oyakata-image:\/\/far\/([^/]+)\/((?:chat|codex|grok)\/[^?#]+\.(png|jpe?g|gif|webp))$/i.exec(url)
  if (!m) return null
  try {
    // Named by its address, never by what the other machine says it holds: it can take no other image's place.
    const name = `${createHash('sha256').update(url).digest('hex')}.${m[3]!.toLowerCase().replace('jpg', 'jpeg')}`
    return { machine: decodeURIComponent(m[1]!), address: `${CHAT_IMAGE_SCHEME}://${m[2]!}`, name }
  } catch {
    return null
  }
}

/** Reads an image on another machine (as base64), by its address there; null when it cannot be had. */
export type FetchFarImage = (machine: string, address: string) => Promise<string | null>
let fetchFarImage: FetchFarImage = () => Promise.resolve(null)
export function setFetchFarImage(fetch: FetchFarImage): void {
  fetchFarImage = fetch
}

/** Has another machine's image in the folder here, fetched when it is not there yet. */
async function bringFarImage(far: { machine: string; address: string; name: string }): Promise<void> {
  if (!folder || written.has(far.name)) return
  const file = join(folder, far.name)
  const coming =
    writing.get(far.name) ??
    (async () => {
      try {
        const now = new Date()
        utimesSync(file, now, now)
      } catch {
        const data = await fetchFarImage(far.machine, far.address)
        if (!data || data.length > MAX_BASE64) return
        await writeWholeImage(file, data)
      }
      written.add(far.name)
    })()
      .catch(() => {})
      .finally(() => writing.delete(far.name))
  writing.set(far.name, coming)
  await coming
}

/** The file behind an address: in the app's folder, or in Codex's or Grok's folder of images they made. */
function fileOf(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const path = decodeURIComponent(u.pathname).replace(/^\//, '')
  if (u.host === 'chat') return folder && FILE_NAME.test(path) ? join(folder, path) : null
  if (u.host === 'far') {
    const far = farImageOf(url)
    return folder && far ? join(folder, far.name) : null
  }
  if (u.host === 'grok') return grokFileOf(u.pathname)
  if (u.host !== 'codex') return null
  const [dir, name, ...more] = path.split('/')
  if (more.length || !dir || !name || !CODEX_FOLDER.test(dir) || !CODEX_FILE.test(name)) return null
  for (const root of codexImagesFolders()) {
    const file = join(root, dir, name)
    // A link that leads out of Codex's folder is not followed.
    try {
      const real = realpathSync(file)
      if (dirname(dirname(real)) === realpathSync(root) && basename(real) === name) return file
    } catch {
      // Not in this account's folder.
    }
  }
  return null
}

/** The file behind `/<folder>/<conversation id>/<name>` of a Grok address. */
function grokFileOf(pathname: string): string | null {
  let parts: string[]
  try {
    parts = pathname.split('/').slice(1).map(decodeURIComponent)
  } catch {
    return null
  }
  const [folder, conversation, name, ...more] = parts
  if (more.length || !folder || !conversation || !name) return null
  if (folder === '.' || folder === '..' || !GROK_FOLDER.test(folder) || !CODEX_FOLDER.test(conversation) || !CODEX_FILE.test(name)) return null
  const file = join(grokSessionsFolder(), folder, conversation, 'images', name)
  // A link that leads out of that folder is not followed.
  try {
    const real = realpathSync(file)
    if (dirname(real) !== realpathSync(join(grokSessionsFolder(), folder, conversation, 'images')) || basename(real) !== name) return null
  } catch {
    return null
  }
  return file
}

/** Whether the request comes from the app's page or its development server. */
function fromOwnPage(origin: string | null): boolean {
  const dev = process.env.ELECTRON_RENDERER_URL
  if (!dev) return origin === APP_ORIGIN
  try {
    return origin !== 'null' && new URL(dev).origin === origin
  } catch {
    return false
  }
}

/** `origin`: who asks (the request's Origin header). */
export async function serveChatImage(url: string, origin: string | null = null): Promise<Response> {
  const file = fileOf(url)
  if (!file) return new Response(null, { status: 404 })
  const far = farImageOf(url)
  if (far) await bringFarImage(far)
  await writing.get(basename(file))
  try {
    const data = await readFile(file)
    const type = TYPES[file.split('.').pop()!.toLowerCase()]!
    const headers: Record<string, string> = { 'content-type': type, 'cache-control': 'max-age=31536000, immutable' }
    // The app's page draws it small on a canvas, which the image must allow it: that page only.
    if (fromOwnPage(origin)) headers['access-control-allow-origin'] = origin!
    return new Response(data, { headers })
  } catch {
    return new Response(null, { status: 404 })
  }
}

/** The file behind an address of ours, to open in another program; null for anything else. */
export function chatImageFile(address: unknown): string | null {
  return typeof address === 'string' && address.startsWith(`${CHAT_IMAGE_SCHEME}://`) ? fileOf(address) : null
}

/**
 * Where an image of the chat is, for an agent to be given its path rather than the picture (the
 * picture is in that conversation already). That is the file a tool read it from (`source`) while
 * the file still holds that picture: not changed since `readAt`, when the tool's result was
 * recorded (the agent may have sent the picture smaller, so the two need not be the same bytes),
 * or holding the very same bytes. Otherwise it is the file behind its address. A picture given as
 * a data URL (one the user pasted) is written to the app's folder first, as one a tool gave is.
 * Null when there is none.
 */
export async function chatImagePath(image: unknown, source?: unknown, readAt?: unknown): Promise<string | null> {
  if (typeof image !== 'string') return null
  const address = DATA_URL.test(image) ? chatImageAddress(image) : image
  const file = chatImageFile(address)
  if (!file) return null
  await writing.get(basename(file))
  if (!existsSync(file)) return null
  // The app's copy is named by its picture: a source with the same picture is that file unchanged.
  const name = basename(file)
  if (address!.startsWith(`${CHAT_IMAGE_SCHEME}://chat/`) && typeof source === 'string' && isAbsolute(source) && isImageFile(source)) {
    try {
      const info = statSync(source)
      if (info.isFile() && typeof readAt === 'number' && info.mtimeMs <= readAt) return source
      if (info.isFile() && info.size * 4 / 3 <= MAX_BASE64) {
        const hash = createHash('sha256').update((await readFile(source)).toString('base64')).digest('hex')
        if (name.startsWith(hash + '.')) return source
      }
    } catch {
      // Gone or not readable: the copy is sent.
    }
  }
  return file
}

/** Removes the files not shown for a month, then the oldest beyond the total. */
export function pruneChatImages(): void {
  if (!folder) return
  const files: { file: string; time: number; size: number }[] = []
  for (const name of readdirSync(folder)) {
    if (!FILE_NAME.test(name)) continue
    try {
      const s = statSync(join(folder, name))
      files.push({ file: join(folder, name), time: s.mtimeMs, size: s.size })
    } catch {
      // Gone already.
    }
  }
  files.sort((a, b) => b.time - a.time)
  let total = 0
  for (const f of files) {
    total += f.size
    if (Date.now() - f.time > KEEP_MS || total > KEEP_BYTES) {
      try {
        unlinkSync(f.file)
      } catch {
        // In use or gone.
      }
    }
  }
}
