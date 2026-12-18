import test from 'node:test'
import assert from 'node:assert/strict'
import { bounds, rectPoints, inside, inBox } from '../studio/engine.mjs'
import { makePlan, detect, validate } from '../studio/imports.mjs'
import { printedRegions, regionLabel } from '../studio/regions.mjs'
import { scaleEvidence, drawingMask, readDimensions } from '../studio/dimensions.mjs'
import { refineUnscaled, sheetFeatures } from '../studio/sheet.mjs'
import { calculateLayout, prepareLayout } from '../studio/planning.mjs'

const building = { x: 80, y: 140, w: 840, h: 490 }
function dim(x, y, span, inches, vertical = false) {
  return {
    a: { x, y },
    b: { x: x + (vertical ? 0 : span), y: y + (vertical ? span : 0) },
    label: inches + '"',
    origin: 'OCR',
  }
}
function readings() {
  // 0.5 pixel per inch, with a little endpoint jitter, an incorrect
  // measurement and a separately scaled sample in the header.
  return [
    dim(120, 180, 61, 120),
    dim(420, 220, 79, 160),
    dim(620, 355, 66, 132, true),
    dim(740, 400, 90, 180, true),
    dim(260, 470, 59, 120),
    dim(135, 240, 80, 60, true),
    dim(100, 50, 72, 36),
  ]
}
function floor() {
  const p = makePlan('Receiving annex', 1000, 700)
  p.references = readings()
  p.outline = rectPoints(building)
  return p
}
test('short indoor inch labels support a reviewable estimate, without silently calibrating', () => {
  const p = floor()
  const ev = scaleEvidence(p)
  assert.equal(ev.group.length, 5)
  assert.equal(ev.supplemental, 2)
  assert.ok(ev.scanEstimate && ev.canPreview && !ev.auto)
  assert.ok(Math.abs(ev.ppm * 0.0254 - 0.5) < 0.005)
  assert.match(prepareLayout(p).source, /OCR.*estimate/)
  assert.equal(p.ppm, 0)
  p.references.push(
    ...readings().map((r) => ({
      ...r,
      origin: 'AI',
      label: '240"',
      a: { x: r.a.x + 20, y: r.a.y },
      b: { x: r.b.x + 20, y: r.b.y },
    })),
  )
  assert.equal(scaleEvidence(p).ppm, ev.ppm)
  assert.equal(scaleEvidence(p).group.length, 5)
})
test('rotation, different render resolution and project name do not determine eligibility', () => {
  const p = makePlan('Unit C', 1400, 2000)
  const rot = ({ x, y }) => ({ x: 1400 - 2 * y, y: 2 * x })
  p.outline = rectPoints(building).map(rot)
  p.references = readings().map((r) => ({ ...r, a: rot(r.a), b: rot(r.b) }))
  assert.ok(scaleEvidence(p).canPreview)
  assert.equal(prepareLayout(p).ppm, 2 * prepareLayout(floor()).ppm)
})
test('ambiguous scales, uncorroborated readings and warnings still ask for a known distance', () => {
  const p = floor(),
    r = readings()
  for (const patch of [
    { variableScale: true },
    { scaleHint: { warning: 'NTS' } },
    { scaleHint: { warning: 'Sheet has a variable or unscaled view.' } },
    { scaleHint: { ratio: 100, ppm: 42 } },
    { references: r.map((t) => ({ ...t, origin: 'AI' })) },
    { references: r.map((t) => ({ ...t, origin: 'PDF' })) },
    { references: [...r, dim(530, 370, 82, 62), dim(715, 315, 56, 220)] },
    { references: [r[0], r[1], r[2], r[0], r[1], r[5]] },
    {
      references: r.map((t) => ({
        ...t,
        b: { x: t.a.x + Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), y: t.a.y },
      })),
    },
    {
      references: [
        dim(160, 200, 60, 120),
        dim(440, 210, 60, 120),
        dim(700, 240, 60, 120, true),
        dim(350, 350, 60, 120, true),
      ],
    },
  ])
    assert.equal(prepareLayout({ ...p, ...patch }), null, JSON.stringify(patch))
})

function syntheticSheet(withRows = true) {
  const width = 1000,
    height = 700,
    data = new Uint8ClampedArray(width * height * 4).fill(255)
  function line(x, y, w, h) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) data.fill(0, (j * width + i) * 4, (j * width + i) * 4 + 3)
  }
  function frame(x, y, w, h) {
    line(x, y, w, 1)
    line(x, y + h, w, 1)
    line(x, y, 1, h)
    line(x + w, y, 1, h + 1)
  }
  frame(10, 15, 980, 670)
  frame(60, 43, 500, 57)
  line(80, 140, 480, 1)
  line(670, 140, 251, 1)
  line(80, 140, 1, 491)
  line(920, 140, 1, 491)
  line(80, 630, 840, 1)
  if (withRows)
    for (let x = 205; x < 825; x += 85) {
      frame(x, 255, 18, 265)
      for (let y = 275; y < 520; y += 20) line(x, y, 19, 1)
    }
  return { width, height, data }
}
function legacy(pixels) {
  const p = floor()
  p.image = 'data:image/png;base64,QUJD'
  p.suggestions = detect(pixels.data, p.w, p.h)
  p.outline = p.suggestions.outline = rectPoints({ x: 10, y: 15, w: 980, h: 670 })
  p.rooms = [
    { id: 'MDF1', x: 95, y: 166 },
    { id: 'IDF1', x: 875, y: 580 },
  ]
  return p
}
test('a fresh sheet and a previously unscaled sheet keep the same dock wall and distinct aisles', () => {
  const image = syntheticSheet(),
    p = legacy(image)
  const before = structuredClone(p)
  const canvas = { ...image, getContext: () => ({ getImageData: () => image }) }
  const auto = sheetFeatures(canvas, p.suggestions, [])
  assert.ok(auto.enclosed)
  assert.deepEqual(bounds(auto.outline), building)
  assert.equal(auto.racks.length, 8)
  assert.ok(auto.racks.every((r) => r.w === 18))
  const revised = refineUnscaled(p, image)
  assert.deepEqual(p, before)
  assert.deepEqual(revised.outline, auto.outline)
  assert.deepEqual(revised.rooms, p.rooms)
  validate(revised)
  const proposed = calculateLayout(prepareLayout(revised))
  assert.ok(proposed.floor.aps.length > 1)
  assert.ok(proposed.floor.aps.every((a) => inside(a, auto.outline) && !auto.racks.some((r) => inBox(a, r))))
  assert.ok(proposed.wires.every((w) => w && w.status !== 'over'))
  assert.equal(p.aps.length, 0)
  assert.equal(p.ppm, 0)
})
test('leave user work, an outside equipment room and weak floor detection alone', () => {
  const image = syntheticSheet(),
    p = legacy(image)
  for (const patch of [
    { ppm: 13 },
    { walls: [{}] },
    { racks: [{}] },
    { aps: [{}] },
    { zones: [{}] },
    { omit: [{}] },
    { suggestions: { ...p.suggestions, boundary: rectPoints(building) } },
    { outline: rectPoints(building) },
    { rooms: [{ id: 'MDF1', x: 20, y: 100 }] },
    { suggestions: { ...p.suggestions, ai: true } },
    { planPanel: true },
  ]) {
    const saved = { ...p, ...patch }
    assert.equal(refineUnscaled(saved, image), saved)
  }
  assert.equal(refineUnscaled(p, syntheticSheet(false)), p)
})

test('targeted scan maps upright and rotated captions back to the original tick marks', () => {
  const w = 500,
    h = 420
  const data = new Uint8ClampedArray(w * h * 4).fill(255)
  for (const vertical of [false, true]) {
    const ink = (x, y) => {
      const i = vertical ? (h - 1 - x) * w + y : y * w + x
      data.fill(0, 4 * i, 4 * i + 3)
    }
    // A centered caption over a continuous line capped by extension marks.
    for (let u = 70; u <= 190; u++) ink(u, 90)
    for (let v = 84; v <= 98; v++) {
      ink(70, v)
      ink(190, v)
    }
    for (let u = 110; u <= 146; u += 6)
      for (let i = u; i < u + 4; i++) for (let v = 79; v < 87; v++) ink(i, v)
    // A second string without a dimension line must be ignored.
    for (let u = 220; u <= 256; u += 6)
      for (let i = u; i < u + 4; i++) for (let v = 130; v < 138; v++) ink(i, v)
  }
  const pixels = { width: w, height: h, data }
  const mask = drawingMask(pixels)
  const regions = printedRegions(pixels, mask, rectPoints({ x: 0, y: 0, w, h }))
  assert.equal(regions.length, 2)
  const labels = [
    regionLabel(regions, 124, 190, 12, 39, '10 ft'),
    regionLabel(regions, 400, 500, 10, 42, '10 ft'),
  ]
  assert.equal(regionLabel(regions, 280, 330, 8, 40, '20 ft'), null)
  const refs = readDimensions(mask, labels, 'OCR')
  assert.equal(refs.length, 2)
  assert.ok(refs.some((r) => r.a.x === 70 && r.b.x === 190 && r.a.y === 90))
  assert.ok(refs.some((r) => r.a.y === h - 1 - 190 && r.b.y === h - 1 - 70 && r.a.x === 90))
})
