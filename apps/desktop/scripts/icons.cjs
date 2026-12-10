// Makes the app's icons for every system from one square picture (an SVG, or a PNG of 1024 × 1024 at
// best), with Electron itself, so nothing else needs installing:
//
//   pnpm exec electron scripts/icons.cjs <picture> [--small <picture>] [--tray <picture>] [--out <folder>]
//
// `pnpm icons` runs it on the pictures in branding/.
//
// --small is a simpler picture for the sizes of 32 px and under, where a detailed one turns to mush.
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

const { app, BrowserWindow, nativeImage } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const flag = (name) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? resolve(process.argv[at + 1]) : null
}
// Elsewhere with --out <folder> (to look at them first).
const out = flag('--out') ?? join(__dirname, '..', 'build')
const traySource = flag('--tray')
const smallSource = flag('--small')

/** The picture at `path` (an SVG is drawn at 1024 px); null if it is not a square picture. */
async function picture(path) {
  let image
  if (path.toLowerCase().endsWith('.svg')) {
    const svg = readFileSync(path).toString('base64')
    // Not throttled: a hidden window can draw its first frame blank (the machine that runs the tests was seen to).
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
    await win.loadURL('about:blank')
    const drawn = await win.webContents.executeJavaScript(`new Promise((done) => {
      const img = new Image()
      img.onerror = () => done('')
      img.onload = async () => {
        if (img.naturalWidth !== img.naturalHeight) return done('')
        // The picture is decoded before it is drawn, and a blank drawing is drawn again.
        for (let attempt = 0; attempt < 5; attempt++) {
          await img.decode().catch(() => {})
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 1024
          const context = canvas.getContext('2d')
          context.drawImage(img, 0, 0, 1024, 1024)
          const pixels = context.getImageData(0, 0, 1024, 1024).data
          let seen = false
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) { seen = true; break }
          if (seen) return done(canvas.toDataURL('image/png'))
          await new Promise((wait) => setTimeout(wait, 100))
        }
        done('')
      }
      img.src = 'data:image/svg+xml;base64,${svg}'
    })`)
    win.destroy()
    image = drawn ? nativeImage.createFromDataURL(drawn) : nativeImage.createEmpty()
  } else image = nativeImage.createFromPath(path)
  const { width, height } = image.getSize()
  if (image.isEmpty() || width !== height) {
    console.error(`Not a square PNG or SVG: ${path}`)
    return null
  }
  if (width < 1024) console.warn(`${path} is ${width} px: 1024 px makes the largest icons sharp.`)
  return image
}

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

// The window that draws an SVG is closed before the work is done: that is not the end of the run.
app.on('window-all-closed', () => {})

app.whenReady().then(async () => {
  const source = process.argv.slice(2).find((a, i, all) => /\.(png|svg)$/i.test(a) && !['--tray', '--small'].includes(all[i - 1]))
  if (!source) {
    console.error('Give the picture: pnpm exec electron scripts/icons.cjs path/to/icon.svg')
    return app.exit(2)
  }
  const image = await picture(resolve(source))
  const small = smallSource ? await picture(smallSource) : image
  const trayImage = traySource ? await picture(traySource) : image
  if (!image || !small || !trayImage) return app.exit(2)
  const at = (px) => sized(px <= 32 ? small : image, px)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((px) => ({ px, data: at(px) }))))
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
      ].map(([type, px]) => ({ type, data: at(px) })),
    ),
  )
  writeFileSync(join(out, 'icon.png'), sized(image, 512))
  writeFileSync(join(out, 'trayTemplate.png'), silhouette(trayImage, 16))
  writeFileSync(join(out, 'trayTemplate@2x.png'), silhouette(trayImage, 32))
  console.log(`Wrote ${out}: icon.ico, icon.icns, icon.png, trayTemplate.png, trayTemplate@2x.png`)
  app.exit(0)
})
