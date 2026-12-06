// Makes the app's icons for every system from one square picture (a PNG, 1024 × 1024 at best), with
// Electron's own image functions, so nothing else needs installing:
//
//   pnpm icons path/to/icon-1024.png [--tray path/to/tray-1024.png] [--out <folder>]
//
// --tray is a separate picture for the menu bar (its shape alone, with no base or shadow). Without
// it the menu bar's shape is taken from the main picture, which only suits one with no base.
//
// writes into build/ (electron-builder's folder for them):
//   icon.ico             Windows: the program, the installer and the notification area (16 to 256 px)
//   icon.icns            macOS: the app (16 to 1024 px, with the double-size ones)
//   icon.png             Linux: the app (512 px)
//   trayTemplate.png     macOS menu bar: the picture's shape in black, its colors dropped (16 px),
//   trayTemplate@2x.png  and twice that; macOS draws it in the menu bar's own color
//
// The ICO and ICNS files hold PNG pictures, which every Windows and macOS the app runs on reads.

const { app, nativeImage } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

// Elsewhere with --out <folder> (to look at them first).
const outAt = process.argv.indexOf('--out')
const out = outAt > 0 ? resolve(process.argv[outAt + 1]) : join(__dirname, '..', 'build')
const trayAt = process.argv.indexOf('--tray')
const traySource = trayAt > 0 ? resolve(process.argv[trayAt + 1]) : null

function sized(image, px) {
  return image.resize({ width: px, height: px, quality: 'best' }).toPNG()
}

/** An ICO file of PNG pictures. */
function ico(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { px, data } of pngs) {
    const e = Buffer.alloc(16)
    e.writeUInt8(px >= 256 ? 0 : px, 0)
    e.writeUInt8(px >= 256 ? 0 : px, 1)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(e)
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

/** An ICNS file of PNG pictures, by their types. */
function icns(parts) {
  const chunks = parts.map(({ type, data }) => {
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([head, data])
  })
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(8 + chunks.reduce((n, c) => n + c.length, 0), 4)
  return Buffer.concat([head, ...chunks])
}

/** The picture's shape in black: every pixel black, kept as opaque as it was. */
function silhouette(image, px) {
  const small = image.resize({ width: px, height: px, quality: 'best' })
  const bitmap = Buffer.from(small.toBitmap())
  for (let i = 0; i < bitmap.length; i += 4) {
    bitmap[i] = 0
    bitmap[i + 1] = 0
    bitmap[i + 2] = 0
  }
  return nativeImage.createFromBitmap(bitmap, { width: px, height: px }).toPNG()
}

app.whenReady().then(() => {
  const source = process.argv.slice(2).find((a, i, all) => a.toLowerCase().endsWith('.png') && all[i - 1] !== '--tray')
  if (!source) {
    console.error('Give the picture: pnpm icons path/to/icon-1024.png')
    return app.exit(2)
  }
  const image = nativeImage.createFromPath(resolve(source))
  const { width, height } = image.getSize()
  if (image.isEmpty() || width !== height) {
    console.error(`Not a square PNG: ${source} (${width} × ${height})`)
    return app.exit(2)
  }
  if (width < 1024) console.warn(`The picture is ${width} px: 1024 px makes the largest icons sharp.`)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((px) => ({ px, data: sized(image, px) }))))
  writeFileSync(
    join(out, 'icon.icns'),
    icns(
      [
        ['icp4', 16],
        ['icp5', 32],
        ['ic11', 32],
        ['ic12', 64],
        ['ic07', 128],
        ['ic13', 256],
        ['ic08', 256],
        ['ic14', 512],
        ['ic09', 512],
        ['ic10', 1024],
      ].map(([type, px]) => ({ type, data: sized(image, px) })),
    ),
  )
  writeFileSync(join(out, 'icon.png'), sized(image, 512))
  const trayImage = traySource ? nativeImage.createFromPath(traySource) : image
  const traySize = trayImage.getSize()
  if (trayImage.isEmpty() || traySize.width !== traySize.height) {
    console.error(`Not a square PNG: ${traySource}`)
    return app.exit(2)
  }
  writeFileSync(join(out, 'trayTemplate.png'), silhouette(trayImage, 16))
  writeFileSync(join(out, 'trayTemplate@2x.png'), silhouette(trayImage, 32))
  console.log(`Wrote ${out}: icon.ico, icon.icns, icon.png, trayTemplate.png, trayTemplate@2x.png`)
  app.exit(0)
})
