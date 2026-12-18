import test from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { inside, rectPoints, cable } from '../studio/engine.mjs'
import { dimensionBands, numberSheet, bandAt } from '../studio/bands.mjs'
import { shadedFloor, usableBoundary } from '../studio/shading.mjs'
import { drawingSpans, mergeReferences, parseLength, scaleEvidence } from '../studio/dimensions.mjs'
import { observations, recoverAnalysis } from '../studio/analysis.mjs'
import { calculateLayout, prepareLayout } from '../studio/planning.mjs'
import { layoutReview } from '../studio/preview.mjs'
import { panel } from '../studio/ui.mjs'

const example = () => ({ ...makePlan('Warehouse', 1000, 1000), image: 'data:image/png;base64,AAAA' })
const span = (label, x, y, d, vertical = false) => ({
  label,
  a: { x, y },
  b: { x: x + (vertical ? 0 : d), y: y + (vertical ? d : 0) },
})
const spans = [
  span('40,000', 100, 920, 800),
  span('25000', 100, 895, 500),
  span('9.000', 45, 290, 180, true),
  span('6,000', 45, 470, 120, true),
]
const building = rectPoints({ x: 120, y: 200, w: 660, h: 540 })
const marked = { id: 'MDF1', x: 180, y: 260 }
const setup = { panel: 'setup', tool: 'select', aiConnected: true }

test('unitless printed spans are estimate-only and survive an editable file round trip', () => {
  const p = example()
  assert.equal(parseLength('40,000'), null)
  const refs = drawingSpans(p, [...spans, span('3,000', 120, 770, 280)], 'OCR')
  assert.equal(refs.length, 4)
  const stray = { ...span('2m', 100, 10, 55), origin: 'OCR' }
  p.references = mergeReferences([stray], refs)
  const q = validate(JSON.parse(JSON.stringify(p)))
  const ev = scaleEvidence(q)
  assert.ok(ev.canPreview && ev.assumed && !ev.auto)
  assert.equal(ev.supplemental, 1)
  assert.equal(ev.ppm, 20)
  assert.equal(q.ppm, 0)
  assert.ok(ev.group.every((t) => ev.refs.includes(t)))
  assert.equal(prepareLayout(q).ppm, 20)
  assert.equal(q.ppm, 0)
  assert.throws(() => validate({ ...q, references: [{ ...stray, assumed: true }] }))
})
test('incomplete, copied, single-axis and mixed-scale evidence cannot become an assumed scale', () => {
  const p = example()
  const other = [span('10,000', 50, 20, 300), span('19,000', 50, 40, 570), span('6,000', 50, 60, 180)]
  for (const items of [
    spans.slice(0, 3),
    [...spans.slice(0, 3), { ...spans[0] }],
    [...spans.slice(0, 3), span('40,000', 100, 870, 800)],
    [...spans.slice(0, 2), span('10,000', 100, 220, 200), span('9,000', 150, 240, 180)],
    [...spans, ...other],
    spans.map((r) => ({ ...r, label: 'R1012' })),
    spans.map((r, i) => span('6,500', i * 160, 220, 130, i > 1)),
  ]) {
    assert.equal(drawingSpans(p, items, 'AI').length, 0)
  }
  const references = drawingSpans(p, spans, 'AI')
  for (const override of [
    { variableScale: true },
    { scaleHint: { warning: 'N.T.S.' } },
    { scaleHint: { ratio: 100, ppm: 42 } },
    { references: mergeReferences(references, [{ ...span('30 m', 50, 10, 250), origin: 'PDF' }]) },
  ]) {
    const q = { ...p, references, ...override }
    assert.equal(scaleEvidence(q).canPreview, false)
    assert.equal(prepareLayout(q), null)
  }
  const printed = [
    { ...span('20 m', 100, 920, 800), origin: 'PDF' },
    { ...span('5 m', 100, 200, 200, true), origin: 'PDF' },
  ]
  const normal = scaleEvidence({ ...p, references: mergeReferences(references, printed) })
  assert.equal(normal.ppm, 40)
  assert.ok(normal.canPreview && normal.group.every((r) => r.origin === 'PDF'))
})
test('analyzed maps with MDFs can preview the saved observations and show assumed units before apply', () => {
  const p = example()
  p.rooms = [marked]
  p.analyzedAt = Date.now()
  const analysis = observations(p, {
    dimensions: spans,
    boundary: building,
    walls: [span('', 330, 230, 300, true)],
    areas: [{ ...span('', 250, 460, 100), b: { x: 450, y: 600 }, purpose: 'priority' }],
  })
  Object.assign(p, analysis)
  assert.deepEqual(p.suggestions.boundary, building)
  validate(p)
  const html = panel(p, setup)
  assert.match(html, /AI analysis complete/)
  assert.match(html, /1 wall · 1 priority area/)
  assert.match(html, /Assumes millimeters/)
  assert.match(html, /Auto-place APs/)
  assert.ok(html.indexOf('Auto-place APs') < html.indexOf('Analyze again with AI'))
  const plan = prepareLayout(p)
  assert.deepEqual(plan.rooms, [marked])
  assert.deepEqual(plan.outline, building)
  const result = calculateLayout(plan)
  assert.ok(result.floor.aps.length)
  assert.ok(result.floor.aps.every((a) => inside(a, building)))
  assert.ok(result.wires.every((w) => w && w.status !== 'over'))
  assert.equal(p.aps.length, 0)
  validate(result.floor)
  const preview = layoutReview(p, { ...result, view: 'coverage', extraRooms: [] })
  assert.match(preview, /Assuming millimeters/)
  assert.match(preview, /Apply estimate/)
})
test('scale fallback explains the missing step and leaves calibrated or existing layouts alone', async () => {
  const p = { ...example(), analyzedAt: Date.now() }
  assert.match(panel(p, setup), /One known distance/)
  const html = panel(p, { ...setup, panel: 'main', tool: 'scale', pending: [], unit: 'ft' })
  assert.match(html, /AI finished · Scale needed/)
  assert.match(html, /AP placement is paused/)
  assert.match(html, /both ends of a known distance/)
  for (const override of [
    { ppm: 10 },
    { analyzedAt: 0 },
    { aps: [{ x: 20, y: 30, id: 1 }] },
    { variableScale: true },
  ]) {
    const q = { ...p, ...override }
    assert.equal(await recoverAnalysis(q), q)
  }
})
test('a suggested footprint respects an existing trace, room positions and previous floor edits', () => {
  const p = { ...example(), rooms: [marked] }
  for (const override of [
    { manualBoundary: true },
    { rooms: [{ ...marked, x: 940 }] },
    { walls: [span('', 100, 20, 400)] },
    { aps: [{ id: 1, x: 300, y: 300 }] },
  ]) {
    assert.ok(!usableBoundary({ ...p, ...override }, building))
    assert.equal(observations({ ...p, ...override }, { boundary: building }).suggestions.boundary, undefined)
  }
  p.suggestions = { boundary: building }
  assert.equal(observations(p, { boundary: [] }).suggestions.boundary, building)
})
const pixels = (w, h) => {
  const data = new Uint8ClampedArray(4 * w * h).fill(255)
  const rect = (x, y, dx, dy, tone) => {
    for (let a = x; a < x + dx; a++)
      for (let b = y; b < y + dy; b++) data.fill(tone, (b * w + a) * 4, (b * w + a) * 4 + 3)
  }
  return { width: w, height: h, data, rect }
}
test('a shaded L-shaped building excludes the legend and apron and keeps internal white callouts', () => {
  const p = example()
  const page = pixels(1000, 1000)
  const { rect } = page
  assert.equal(shadedFloor(p, page), undefined)
  rect(100, 250, 400, 540, 158)
  rect(500, 475, 265, 315, 158)
  rect(180, 360, 145, 170, 255)
  rect(240, 80, 140, 45, 158)
  rect(100, 790, 600, 98, 215)
  const path = shadedFloor(p, page)
  for (const [x, y, expected] of [
    [192, 405, true],
    [610, 585, true],
    [640, 300, false],
    [290, 96, false],
    [290, 840, false],
  ]) {
    assert.equal(inside({ x, y }, path), expected)
  }
  assert.equal(shadedFloor({ ...p, rooms: [{ ...marked, x: 940 }] }, page), undefined)
  const twins = pixels(1000, 1000)
  twins.rect(110, 100, 320, 550, 170)
  twins.rect(550, 100, 335, 550, 170)
  assert.equal(shadedFloor(p, twins), undefined)
})
test('tick search locates small captions in all four orientations and ignores plain rules', () => {
  for (const vertical of [false, true])
    for (const sign of [-1, 1]) {
      const page = pixels(460, 460)
      const paint = (x, y, w, h) => (vertical ? page.rect(y, x, h, w, 20) : page.rect(x, y, w, h, 20))
      paint(50, 178, 301, 1)
      paint(50, 171, 1, 15)
      paint(350, 171, 1, 15)
      paint(50, 95, 301, 1)
      for (let x = 188; x < 213; x += 5) paint(x, sign < 0 ? 168 : 180, 3, 8)
      const rows = dimensionBands(page)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].span, 300)
      const sheet = numberSheet(rows)
      assert.equal(bandAt(rows, 120, 32), rows[0])
      assert.ok(sheet.data.some((n) => n === 0))
    }
})
test('automatic bends favor an indoor path on a recessed perimeter and keep manual routing', () => {
  const p = example()
  p.ppm = 20
  p.outline = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 280 },
    { x: 600, y: 280 },
    { x: 600, y: 0 },
    { x: 900, y: 0 },
    { x: 900, y: 900 },
    { x: 0, y: 900 },
  ]
  p.rooms = [{ id: 'MDF1', x: 100, y: 100 }]
  const ap = { id: 1, x: 800, y: 400 }
  const w = cable(p, ap)
  assert.deepEqual(w.points[1], { x: 100, y: 400 })
  assert.equal(w.path, 50)
  const via = [{ x: 800, y: 100 }]
  const traced = { ...ap, room: 'MDF1', via }
  assert.deepEqual(cable(p, traced).points, [p.rooms[0], ...via, traced])
})
