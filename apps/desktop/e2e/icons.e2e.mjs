// End-to-end check of scripts/icons.cjs, which makes every system's icons from one picture. It opens
// no window on the screen and writes only into a temporary folder.
//
//   node e2e/icons.e2e.mjs

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { inflateSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootArgs, tempFolder } from './testData.mjs'

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const electronPath = createRequire(join(appDir, 'package.json'))('electron')
const temp = tempFolder()
const files = ['icon.ico', 'icon.icns', 'icon.png', 'trayTemplate.png', 'trayTemplate@2x.png']

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`)
  if (!ok) failed++
}

function make(name, args) {
  const out = join(temp, name)
  mkdirSync(out, { recursive: true })
  const run = spawnSync(electronPath, [...rootArgs, join(appDir, 'scripts', 'icons.cjs'), ...args, '--out', out], { cwd: appDir, encoding: 'utf8', windowsHide: true, timeout: 60000 })
  return { out, status: run.status, said: `${run.stdout}${run.stderr}` }
}

/** The pictures inside an ICO file, by their size. */
function icoParts(path) {
  const file = readFileSync(path)
  const parts = new Map()
  for (let i = 0; i < file.readUInt16LE(4); i++) {
    const entry = 6 + 16 * i
    const offset = file.readUInt32LE(entry + 12)
    parts.set(file[entry] || 256, file.subarray(offset, offset + file.readUInt32LE(entry + 8)))
  }
  return parts
}

/** The color of the middle pixel of an 8-bit PNG (RGB or RGBA, not interlaced): red, green, blue or other. */
function middleColor(png) {
  let width = 0
  let height = 0
  let channels = 0
  const data = []
  for (let at = 8; at < png.length; ) {
    const size = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + size)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0
    } else if (type === 'IDAT') data.push(body)
    at += 12 + size
  }
  if (!channels) return 'unknown'
  const raw = inflateSync(Buffer.concat(data))
  const row = width * channels
  const rows = []
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]
    const line = Buffer.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)))
    const above = rows[y - 1]
    for (let x = 0; x < row; x++) {
      const left = x >= channels ? line[x - channels] : 0
      const up = above ? above[x] : 0
      const upLeft = above && x >= channels ? above[x - channels] : 0
      const p = left + up - upLeft
      const near = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - upLeft) ? left : Math.abs(p - up) <= Math.abs(p - upLeft) ? up : upLeft
      line[x] = (line[x] + [0, left, up, (left + up) >> 1, near][filter]) & 255
    }
    rows.push(line)
  }
  const at = height >> 1
  const [r, g, b] = [rows[at][(width >> 1) * channels], rows[at][(width >> 1) * channels + 1], rows[at][(width >> 1) * channels + 2]]
  return r > 200 && g < 60 && b < 60 ? 'red' : b > 200 && r < 60 && g < 60 ? 'blue' : g > 200 && r < 60 && b < 60 ? 'green' : `other ${r},${g},${b}`
}

const square = (color, width = 64) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="64" viewBox="0 0 ${width} 64"><rect width="${width}" height="64" fill="${color}"/></svg>`
const blue = join(temp, 'blue.svg')
const red = join(temp, 'red.svg')
const wide = join(temp, 'wide.svg')
writeFileSync(blue, square('#00f'))
writeFileSync(red, square('#f00'))
writeFileSync(wide, square('#0f0', 128))

// The app's own pictures, given the way `pnpm icons` gives them.
const script = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).scripts.icons
const own = make('own', script.split(' ').slice(2))
check('the pictures in branding/ make every file', own.status === 0 && files.every((f) => existsSync(join(own.out, f))), own.said)
// Said, not checked: another Electron may write the same picture in other bytes.
for (const f of files) {
  if (!existsSync(join(own.out, f))) continue
  console.log(`${f}: ${readFileSync(join(own.out, f)).equals(readFileSync(join(appDir, 'build', f))) ? 'the same as' : 'NOT the same as'} build/`)
}

const plain = make('plain', [blue])
const withSmall = make('small', [blue, '--small', red])
check('an SVG makes every file', plain.status === 0 && files.every((f) => existsSync(join(plain.out, f))), plain.said)
if (plain.status === 0 && withSmall.status === 0) {
  const a = icoParts(join(plain.out, 'icon.ico'))
  const b = icoParts(join(withSmall.out, 'icon.ico'))
  check('the ICO holds every size', [...a.keys()].join() === '16,24,32,48,64,128,256', [...a.keys()].join())
  // By the color of each size, not by its bytes: the same picture can be written in other bytes.
  const small = [...b.keys()].filter((px) => middleColor(b.get(px)) === 'red')
  const rest = [...b.keys()].filter((px) => middleColor(b.get(px)) === 'blue')
  check('--small is used up to 32 px and no further', small.join() === '16,24,32' && rest.join() === '48,64,128,256', `red ${small.join()}, blue ${rest.join()}`)
  check('without --small every size is the main picture', [...a.keys()].every((px) => middleColor(a.get(px)) === 'blue'), [...a.keys()].map((px) => middleColor(a.get(px))).join())
} else check('--small makes every file', false, withSmall.said)
const refused = make('wide', [wide])
check('a picture that is not square is refused', refused.status === 2 && /Not a square/.test(refused.said), `${refused.status} ${refused.said}`)

process.exit(failed ? 1 : 0)
