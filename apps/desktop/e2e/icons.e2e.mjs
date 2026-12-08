// End-to-end check of scripts/icons.cjs, which makes every system's icons from one picture. It opens
// no window on the screen and writes only into a temporary folder.
//
//   node e2e/icons.e2e.mjs

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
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
  const changed = [...a.keys()].filter((px) => !a.get(px).equals(b.get(px)))
  check('--small is used up to 32 px and no further', changed.join() === '16,24,32', changed.join())
} else check('--small makes every file', false, withSmall.said)
const refused = make('wide', [wide])
check('a picture that is not square is refused', refused.status === 2 && /Not a square/.test(refused.said), `${refused.status} ${refused.said}`)

process.exit(failed ? 1 : 0)
