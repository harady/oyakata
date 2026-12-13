// Brings the update files in line with a Windows installer signed after it was built (release.yml).
//
// electron-builder writes latest.yml (the installer's SHA-512 and size, which installed copies
// check a download against) and the .blockmap (for downloading only the changed parts) from the
// installer as it built it. Signing adds the signature to the file, so both are made again from
// the signed installer.
//
//   node scripts/signedInstaller.mjs <dist/Oyakata-Setup-x.y.z.exe> <dist/latest.yml>
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * latest.yml with the installer's sha512 and size (and blockMapSize, where given) put in, both in
 * its entry under `files:` and in the lines for the file at the top level. Refused when the file
 * is not the one latest.yml is for.
 */
export function updateInfo(text, { name, sha512, size, blockMapSize }) {
  const lines = text.split(/\r?\n/)
  let inEntry = false
  let entries = 0
  let top = false
  const out = lines.map((line) => {
    const item = /^(\s*)- url: (.+)$/.exec(line)
    if (item) {
      inEntry = item[2].trim().replace(/^['"]|['"]$/g, '') === name
      if (inEntry) entries++
      return line
    }
    if (/^\S/.test(line)) {
      inEntry = false
      const path = /^path: (.+)$/.exec(line)
      if (path) {
        if (path[1].trim().replace(/^['"]|['"]$/g, '') !== name) throw new Error(`latest.yml is for ${path[1]}, not ${name}`)
        top = true
      }
      if (/^sha512: /.test(line)) return `sha512: ${sha512}`
      return line
    }
    if (!inEntry) return line
    const key = /^(\s+)(sha512|size|blockMapSize): /.exec(line)
    if (!key) return line
    const value = key[2] === 'sha512' ? sha512 : key[2] === 'size' ? size : blockMapSize
    return value === undefined ? line : `${key[1]}${key[2]}: ${value}`
  })
  if (entries !== 1 || !top) throw new Error(`latest.yml does not list ${name} once`)
  return out.join('\n')
}

async function main(installer, latest) {
  if (!installer || !latest) throw new Error('usage: signedInstaller.mjs <installer.exe> <latest.yml>')
  // app-builder-lib comes with electron-builder, and is found from it.
  const require = createRequire(import.meta.url)
  const builder = dirname(require.resolve('electron-builder/package.json'))
  const { buildBlockMap } = require(require.resolve('app-builder-lib/out/targets/blockmap/blockmap', { paths: [builder] }))
  const blockmap = `${installer}.blockmap`
  const info = await buildBlockMap(installer, 'gzip', blockmap)
  const size = statSync(installer).size
  if (info.size !== size) throw new Error(`The blockmap is for ${info.size} bytes, the installer has ${size}`)
  const text = updateInfo(readFileSync(latest, 'utf8'), { name: basename(installer), sha512: info.sha512, size, blockMapSize: statSync(blockmap).size })
  writeFileSync(latest, text)
  console.log(`${latest}: ${basename(installer)}, ${size} bytes, sha512 ${info.sha512}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv[2], process.argv[3]).catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
