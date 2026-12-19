import { parseLength } from './dimensions.mjs'

// Search the margins for a long, thin rule with perpendicular extensions
// on both ends and a very small centered caption. At normal import size
// these digits can be only 2–5 pixels tall. Zoom the original, not the JPEG.
export function perimeterRules({ width, height, data }) {
  const rules = []
  for (const vertical of [false, true]) {
    const length = vertical ? height : width, across = vertical ? width : height
    function ink(u, v) {
      const i = 4 * (vertical ? u * width + v : v * width + u)
      return data[i + 3] > 100 && data[i] + data[i+1] + data[i+2] < 605
    }
    const point = (u, v) => vertical ? { x: v, y: u } : { x: u, y: v }
    for (let v = 10; v < across - 10; v++) {
      if (v > across * 0.2 && v < across * 0.8) continue
      let start = -1
      for (let u = 0; u <= length; u++) {
        if (u < length && ink(u, v)) {
          if (start < 0) start = u
          continue
        }
        const a = start, b = u - 1
        start = -1
        if (a < 0 || b - a < length * 0.45 || a < 2 || b >= length - 2) continue
        const toward = v < across / 2 ? 1 : -1
        const extension = x => [-2, -1, 0, 1, 2].some(dx =>
          [2, 4, 6, 8].every(d => ink(x + dx, v + d * toward)))
        if (!extension(a) || !extension(b)) continue
        let clear = 0, count = 0
        for (let x = a; x <= b; x += 4) {
          count++
          if (!ink(x, v - 3) && !ink(x, v + 3)) clear++
        }
        if (clear < count * 0.86) continue
        const mid = Math.round((a + b) / 2)
        for (const side of [-1, 1]) {
          let first = 0, last = 0, left = 32, right = -32
          for (let d = 2; d <= 10; d++) {
            let n = 0
            for (let k = -31; k <= 31; k++) {
              if (!ink(mid + k, v + d * side)) continue
              n++
              if (n < 45) { left = Math.min(left, k); right = Math.max(right, k) }
            }
            if (n >= 3 && n < 45) { first ||= d; last = d }
            else if (first) break
          }
          if (!first || last - first < 1 || last - first > 7 ||
              left > -3 || right < 3 || Math.abs(left + right) > 6) continue
          const center = point(mid, v)
          if (rules.some(r => r.vertical === vertical && r.side === side &&
              Math.hypot(r.center.x - center.x, r.center.y - center.y) < 4)) continue
          rules.push({ a: point(a, v), b: point(b, v), center, vertical, side, span: b-a, first, last })
        }
      }
    }
  }
  return [false, true].flatMap(vertical => rules.filter(r => r.vertical === vertical)
    .sort((a,b) => b.span - a.span).slice(0, 2))
}

// Render only the small caption windows, without allocating a full high-DPI
// page. Keep PDF.js' render axes upright, then turn vertical labels for OCR.
export async function perimeterSheet(page, ratio, rules, signal, rotation = page.rotate) {
  const tiles = document.createElement('canvas')
  tiles.width = 720
  tiles.height = rules.length * 144
  const ctx = tiles.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, tiles.width, tiles.height)
  const zoom = 10, viewport = page.getViewport({ scale: ratio * zoom, rotation })
  for (const [i, r] of rules.entries()) {
    if (signal.aborted) return
    const tile = document.createElement('canvas')
    tile.width = r.vertical ? 240 : 720
    tile.height = r.vertical ? 720 : 240
    const transform = [1, 0, 0, 1, tile.width/2 - r.center.x*zoom, tile.height/2 - r.center.y*zoom]
    await page.render({ canvas: tile, canvasContext: tile.getContext('2d'), viewport, transform }).promise
    const offset = r.side * (r.first + r.last) * zoom / 2
    const half = Math.min(Math.abs(offset) - 13, (r.last - r.first + 2) * zoom / 2)
    ctx.save()
    ctx.translate(360, 144 * i + 72)
    ctx.rotate((r.vertical ? Math.PI / 2 : 0) + (r.side > 0 ? Math.PI : 0))
    if (r.vertical)
      ctx.drawImage(tile, 120 + offset - half, 0, 2*half, 720, -half, -360, 2*half, 720)
    else ctx.drawImage(tile, 0, 120 + offset - half, 720, 2*half, -360, -half, 720, 2*half)
    ctx.restore()
  }
  return tiles
}

// Require two orthogonal, unit-bearing spans. Never infer units on tiny
// captions or let an isolated OCR reading set the scale.
export function perimeterRefs(rules, lines, scale = 1) {
  const refs = []
  for (const { words } of lines) {
    if (!words.length || words.some(w => w.confidence < 60)) continue
    const { x0, y0 } = words[0].bbox, { x1, y1 } = words.at(-1).bbox
    const i = Math.floor(y0 / (144 * scale)), rule = rules[i]
    if (!rule || y1 >= 144 * (i+1) * scale || Math.abs((x0+x1)/(2*scale) - 360) > 55) continue
    const label = words.map(w => w.text).join(' ').trim()
    const m = parseLength(label)
    if (!m || m < 3) continue
    refs.push({ ...rule, label, ppm: rule.span / m })
  }
  if (new Set(refs.map(r => r.vertical)).size < 2 ||
      Math.max(...refs.map(r => r.ppm)) / Math.min(...refs.map(r => r.ppm)) > 1.025) return []
  return refs.map(({ a, b, label }) => ({ a, b, label, origin: 'OCR' }))
}
