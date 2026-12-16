import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// What a phone needs to offer the page as an app (Chrome on Android refuses to install one with no icons).

const publicFile = (path: string) => new URL(`./renderer/public/${path}`, import.meta.url)

test('the manifest names icons of 192 and 512 px, and one a launcher may cut to its own shape, each as it says', () => {
  const manifest = JSON.parse(readFileSync(publicFile('mobile.webmanifest'), 'utf8')) as {
    name: string
    display: string
    start_url: string
    icons: { src: string; sizes: string; type: string; purpose?: string }[]
  }
  assert.ok(manifest.name && manifest.start_url)
  assert.equal(manifest.display, 'standalone')
  const plain = manifest.icons.filter((i) => !i.purpose).map((i) => i.sizes)
  assert.deepEqual(plain, ['192x192', '512x512'])
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'))
  for (const icon of manifest.icons) {
    // Only what is under icons/ is served (see main/mobile.ts and the relay).
    assert.match(icon.src, /^\/icons\/[^/]+\.png$/)
    const png = readFileSync(publicFile(icon.src.slice(1)))
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src)
  }
})
