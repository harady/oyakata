// A photo from a phone's camera or library, made small enough to send: the relay passes at most one
// frame (1 MiB sealed) for a request, and a picture goes in it in base64, so a photo is shrunk here to
// fit MOBILE_PHOTO_BYTES before it leaves the phone. A small one goes as it is.

const KEEP_AS_IS = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
/** The longest side to try, then smaller ones when the picture is still too big at the lowest quality. */
const SIDES = [1600, 1280, 1024, 800, 640, 480]
const QUALITIES = [0.82, 0.68, 0.52]

/** The size with its longest side at most `longest`, the same shape (never larger than it is). */
export function fitWithin(width: number, height: number, longest: number): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

async function encode(bitmap: ImageBitmap, width: number, height: number, quality: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
    return canvas.convertToBlob({ type: 'image/jpeg', quality }).catch(() => null)
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
}

/** The photo at most `most` bytes (a JPEG when it was made smaller), or null when it cannot be read or made small enough. */
export async function shrinkPhoto(data: Uint8Array, mime: string, most: number): Promise<{ data: Uint8Array; mime: string } | null> {
  if (data.byteLength <= most && KEEP_AS_IS.has(mime)) return { data, mime }
  let bitmap: ImageBitmap
  try {
    // Turned upright by its own orientation, as the phone shows it.
    bitmap = await createImageBitmap(new Blob([data as BlobPart], { type: mime }))
  } catch {
    return null
  }
  try {
    for (const side of SIDES) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side)
      for (const quality of QUALITIES) {
        const blob = await encode(bitmap, width, height, quality)
        if (blob && blob.size <= most) return { data: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg' }
      }
    }
    return null
  } finally {
    bitmap.close()
  }
}

/** Bytes as base64, in parts (one call with a big array would overflow the stack). */
export function toBase64(data: Uint8Array): string {
  let text = ''
  for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000))
  return btoa(text)
}
