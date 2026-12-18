import { distance } from './engine.mjs'

// Look for dimension strings written next to an uninterrupted dimension
// line. All positions stay in the image's coordinates, even on rotated sheets.
export function dimensionBands({ data, width: w, height: h }) {
  const rows = []
  const tones = new Uint8Array(w * h)
  for (let i = 0; i < tones.length; i++)
    tones[i] = data[4 * i + 3] > 80 ? (data[4 * i] + data[4 * i + 1] + data[4 * i + 2]) / 3 : 255
  for (const vertical of [false, true]) {
    const along = vertical ? h : w,
      across = vertical ? w : h
    const idx = (u, v) => (vertical ? u * w + v : v * w + u)
    const stride = vertical ? w : 1,
      cross = vertical ? 1 : w
    const point = (u, v) => (vertical ? { x: v, y: u } : { x: u, y: v })
    const limit = Math.max(90, along * 0.065)
    const ink = (u, v) => tones[idx(u, v)] < 211
    function inspect(start, end, v) {
      // Reject filled or hatched regions and prefer the first edge of a thin rule.
      let outside = 0
      for (let u = start; u < end; u += 5)
        if (!ink(u, v - 1) && (!ink(u, v + 1) || !ink(u, v + 2) || !ink(u, v + 3))) outside++
      if (outside * 5 < (end - start) * 0.72) return
      const marks = []
      for (let u = start; u <= end; u++) {
        const j = idx(u, v)
        if (tones[j - 3 * cross] > 215 || tones[j + 3 * cross] > 215) continue
        let score = 0
        for (let k = -4; k <= 4; k++) if (tones[j + k * cross] < 218) score++
        if (score < 7) continue
        const last = marks.at(-1)
        if (last && u - last.b <= 3) last.b = u
        else marks.push({ a: u, b: u })
      }
      const ticks = marks.filter((t) => t.b - t.a <= 8).map((t) => Math.round((t.a + t.b) / 2))
      if (ticks.length < 2 || ticks.length > 90) return
      for (let i = 1; i < ticks.length; i++)
        for (let offset = 1; offset <= Math.min(i, 5); offset++) {
          const left = ticks[i - offset],
            right = ticks[i],
            span = right - left
          if (span < Math.max(55, along * 0.023)) continue
          const mid = Math.round((left + right) / 2)
          const half = Math.min(23, Math.floor(span * 0.28))
          for (const sign of [-1, 1]) {
            let top = 0,
              bottom = 0
            for (let d = 1; d <= 28; d++) {
              const pos = v + sign * d
              if (pos < 0 || pos >= across) break
              let inked = 0
              for (let u = mid - half; u <= mid + half; u++) if (tones[idx(u, pos)] < 182) inked++
              if (inked >= half * 1.76) continue
              if (inked >= 3) {
                top ||= d
                bottom = d
              } else if (top || d > 6) break
            }
            const high = bottom - top + 1
            if (high < 6 || high > 24) continue
            const side = Math.min(Math.floor(span * 0.37), Math.ceil(high * 3))
            let lo = side,
              hi = -side,
              cols = 0,
              solid = 0
            for (let u = -side; u <= side; u++) {
              let n = 0
              for (let d = top; d <= bottom; d++) if (tones[idx(mid + u, v + sign * d)] < 177) n++
              if (n) {
                lo = Math.min(lo, u)
                hi = u
                cols++
                solid += n
              }
            }
            const wide = hi - lo + 1
            if (
              wide < 1.85 * high ||
              wide > 5.8 * high ||
              Math.abs(lo + hi) > high * 0.72 ||
              cols < wide * 0.64 ||
              solid < wide * high * 0.16 ||
              solid > wide * high * 0.73
            )
              continue
            // In upright text, the dimension line is below the caption.
            const step = sign * (vertical ? 1 : -1)
            const from = idx(mid + (step > 0 ? lo : hi), v + sign * bottom)
            const crop = new Uint8Array(wide * high)
            for (let y = 0; y < high; y++)
              for (let x = 0; x < wide; x++)
                crop[y * wide + x] = tones[from + x * step * stride - y * sign * cross]
            const center = point(mid + (lo + hi) / 2, v + (sign * (top + bottom)) / 2)
            const previous = rows.find((r) => distance(r.center, center) < high * 0.65)
            if (previous) {
              if (previous.span <= span) continue
              rows.splice(rows.indexOf(previous), 1)
            }
            rows.push({ a: point(left, v), b: point(right, v), wide, high, crop, center, span })
          }
        }
    }
    for (let v = 5; v < across - 5; v++) {
      if (rows.length > 500) return []
      let start = -1,
        last = -1
      for (let u = 0, j = idx(0, v); u < along; u++, j += stride) {
        if (tones[j] < 211) {
          if (start < 0) start = u
          last = u
        } else if (start >= 0 && u - last > 2) {
          if (last - start >= limit) inspect(start, last, v)
          start = -1
        }
      }
      if (start >= 0 && last - start >= limit) inspect(start, last, v)
    }
  }
  return rows.sort((a, b) => distance(b.a, b.b) - distance(a.a, a.b)).slice(0, 90)
}

// Enlarge small raster labels in a single sheet for one local OCR pass.
const cols = 4,
  cw = 240,
  ch = 64
export function numberSheet(rows) {
  const width = cols * cw,
    height = ch * Math.ceil(rows.length / cols)
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (const [i, r] of rows.entries()) {
    const { wide: w, high: h, crop } = r
    const scale = Math.min(32 / h, 190 / w)
    const ox = Math.round(((i % cols) + 0.5) * cw - (w * scale) / 2)
    const oy = Math.round((Math.floor(i / cols) + 0.5) * ch - (h * scale) / 2)
    function sample(x, y) {
      return x >= 0 && x < w && y >= 0 && y < h ? crop[y * w + x] : 255
    }
    for (let y = 0; y < h * scale; y++)
      for (let x = 0; x < w * scale; x++) {
        const u = (x + 0.5) / scale - 0.5,
          v = (y + 0.5) / scale - 0.5
        const a = Math.floor(u),
          b = Math.floor(v),
          fx = u - a,
          fy = v - b
        const tone =
          (sample(a, b) * (1 - fx) + sample(a + 1, b) * fx) * (1 - fy) +
          (sample(a, b + 1) * (1 - fx) + sample(a + 1, b + 1) * fx) * fy
        const k = ((oy + y) * width + ox + x) * 4
        data[k] = data[k + 1] = data[k + 2] = (tone - 122) * 2 + 100
      }
  }
  return { width, height, data }
}
export const bandAt = (rows, x, y) => rows[Math.floor(x / cw) + cols * Math.floor(y / ch)]
