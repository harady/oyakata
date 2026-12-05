// A window's icon (Alt+Tab, the taskbar) with a small dot of its workbench's colour at the lower
// right, so windows showing different workbenches are told apart. Drawn on the icon's own pixels.

/** `bitmap` is BGRA, `size` pixels square. Returns a copy with a dot of `hex` (#rrggbb) in the lower right. */
export function withDot(bitmap: Buffer, size: number, hex: string): Buffer {
  const out = Buffer.from(bitmap)
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m || size < 8) return out
  const [r, g, b] = [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)]
  const radius = size * 0.24
  const cx = size - radius - size * 0.02
  const cy = cx
  const ring = Math.max(1, size * 0.04)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (d > radius + ring) continue
      const at = (y * size + x) * 4
      // A white ring keeps the dot clear of whatever the icon has behind it.
      const [pr, pg, pb] = d > radius ? [255, 255, 255] : [r, g, b]
      out[at] = pb!
      out[at + 1] = pg!
      out[at + 2] = pr!
      out[at + 3] = 255
    }
  }
  return out
}
