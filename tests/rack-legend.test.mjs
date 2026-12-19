import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { parseLength } from '../studio/dimensions.mjs'
import { readSheetHeights, validSheetHeights } from '../studio/sheet-heights.mjs'
import { readRackLegend, rackRange, reviewLegend, mergeLegends } from '../studio/rack-legend.mjs'
import { applyHeightReadings, observations } from '../studio/analysis.mjs'
import { heightSettings, mountProfile, rackTop, usesRackEstimate } from '../studio/heights.mjs'
import { heightForm, heightSummary, rackField, rackNotes } from '../studio/height-ui.mjs'
import { fromFeet as f, inFeet } from '../studio/units.mjs'
import { equipment, cable, radio, checkAll } from '../studio/engine.mjs'
import { prepareLayout } from '../studio/planning.mjs'
import { svgContents } from '../studio/map.mjs'
import { report, schedule } from '../studio/storage.mjs'
import { brief } from '../studio/preferences.mjs'

function floor() {
  const p = makePlan('Mixed storage', 1000, 800)
  p.image = 'data:image/jpeg;base64,AAAA'
  p.ppm = 10
  p.cfg.heights = heightSettings(p.cfg)
  p.rooms = [{ id: 'MDF1', x: 50, y: 25 }]
  p.aps = [{ id: 1, x: 300, y: 60, locked: true, area: 'warehouse', room: 'MDF1', via: [{ x: 190, y: 25 }] }]
  return p
}
const row = (i, height) => ({ a: { x: 10 + i * 20, y: 100 }, b: { x: 20 + i * 20, y: 400 }, height })
const rows = Array.from({ length: 45 }, (_, i) => row(i, i < 38 ? '' : '8 ft'))
const heights = [{ type: 'warehouseCeiling', label: '32 ft' }]
const checks = ['Confirm AP mounting height below steel joists. The pallet-rack legend gives 24–26 ft, not an AP height.']
const labels = (...lines) => lines.map(str => ({ str }))
const mixed = () => readSheetHeights(labels('PALLET RACKING 24-26 Ft TALL', 'SHELF RACKING 8 Ft TALL',
  'PALLET RACKING 24-26 Ft TALL FORKLIFT TUNNEL'))
const readings = list => list.map(e => [e.kind, inFeet(e.low), inFeet(e.high)])
const expected = [['pallet', 24, 26], ['tunnel', 24, 26], ['shelf', 8, 8]]
const reopen = p => validate(JSON.parse(JSON.stringify(p)))
function load(p, result) {
  applyHeightReadings(p, result)
  p.suggestions = result.suggestions
  return prepareLayout(p)
}

test('range parsing is rack-only and accepts shared units, metric, prime marks and individual feet and inches', () => {
  for (const value of ['24-26 Ft TALL', '24 – 26 feet', '24 ft to 26 ft', '24′–26′', '24 - 26 ft.',
    '24\'-0" – 26\'-0"', '288–312 in', '24 FT — 26 FT']) {
    const { low, high } = rackRange(value)
    assert.deepEqual([inFeet(low), inFeet(high)], [24, 26], value)
    assert.equal(parseLength(value), null, value)
  }
  assert.deepEqual(rackRange('6.5 to 7.5 m'), { low: 6.5, high: 7.5 })
  assert.deepEqual(rackRange('6200–7500 mm'), { low: 6.2, high: 7.5 })
  assert.equal(inFeet(rackRange('24′-6″').high), 24.5)
  for (const value of [null, '', '-9 ft', '24–26', '26-24 ft', '0–26 ft', '2–134 ft', '24 ft × 26 ft',
    '24–26 ft wide', '24 ft-6', 'AP-634', '24–26 ft beam', '24 ft <script>']) assert.equal(rackRange(value), undefined, value)
})

test('a multi-column legend works in both PDF and OCR reading order without leaking lengths to scale', () => {
  const pdf = [], ocr = []
  function word(x, y, str, width) {
    pdf.push({ str, width, transform: [10, 0, 0, 10, x, 200 - y], hasEOL: true })
    ocr.push({ str, bbox: { x0: x, x1: x + width, y0: y, y1: y + 10 }, confidence: 95 })
  }
  for (const [i, type] of ['PALLET', 'SHELF', 'PALLET', 'PALLET'].entries()) {
    const x = 90 + i * 170
    word(x - 20, 10, '99.00"', 40)
    word(x - 22, 50, type, 44)
    word(x - 25, 64, 'RACKING', 50)
    word(x - 39, 78, i === 1 ? '8' : '24-26', 30)
    word(x - 5, 78, 'Ft', 11)
    word(x + 10, 78, 'TALL', 29)
    if (i === 3) word(x - 40, 92, 'FORKLIFT TUNNEL', 80)
  }
  const exclude = new Set()
  assert.deepEqual(readings(readSheetHeights(pdf, 'PDF', exclude).legend), expected)
  assert.equal(exclude.size, pdf.length - 4)
  assert.equal(exclude.has(pdf[0]), false)
  const scan = readSheetHeights([], 'OCR', new Set(), ocr.reverse())
  assert.ok(validSheetHeights(scan))
  assert.deepEqual(readings(scan.legend), expected)
  assert.deepEqual(readings(mergeLegends(scan.legend, mixed().legend, reviewLegend(checks))), expected)
  assert.deepEqual(readRackLegend(ocr.map(w => ({ ...w, confidence: 32 })), 'OCR'), [])
})

test('saved AI legend checks restore older rows without changing the manual mount, route or placement', () => {
  let p = floor()
  p.cfg.heights.warehouse = f(30)
  p = load(p, observations(p, { heights, racks: rows }))
  p.review = checks
  p.analyzedAt = 1234
  const before = structuredClone(p)
  const next = validate(p)
  assert.deepEqual(p, before)
  assert.deepEqual(next.cfg, before.cfg)
  assert.deepEqual(next.aps, before.aps)
  assert.deepEqual(next.racks, before.racks)
  assert.equal(inFeet(equipment(next, next.aps[0]).height), 30)
  assert.deepEqual(cable(next, next.aps[0]), cable(before, before.aps[0]))
  assert.equal(inFeet(rackTop(next, next.racks[0])), 26)
  assert.equal(inFeet(rackTop(next, next.racks[44])), 8)
  assert.deepEqual(reopen(next), next)
  assert.deepEqual(reviewLegend(['Check 24–26 ft forklifts.', 'Rack legend is missing. Use 45 ft.',
    'Do not use this rack legend gives 31 ft.', 'Shelf rack legend lists 24 ft wide.']), [])
})

test('mixed classes survive reanalysis, row editing, preview, report and export', () => {
  let p = floor()
  p.sheetHeights = mixed()
  p = load(p, observations(p, { heights, checks, racks: rows }))
  const profile = mountProfile(p)
  assert.equal(inFeet(profile.warehouse.height), 29)
  assert.equal(profile.racks.estimated, 38)
  assert.equal(profile.racks.known, 7)
  assert.deepEqual(readings(p.sheetHeights.legend), expected)
  assert.match(rackField(p, p.racks[0]), /Estimated · 26 ft/)
  assert.match(rackField(p, p.racks[44]), /Plan · 8 ft/)
  assert.match(heightSummary(p), /24–26 ft.*26 ft.*Shelf racks.*8 ft/)
  p.cfg.heights.warehouse = f(30)
  p.racks[0].rackHeight = f(17)
  p.racks[1].rackHeight = 'unknown'
  applyHeightReadings(p, observations(p, { heights, racks: [row(0, '19–22 ft'), row(2, '18-20 ft')] }))
  p = reopen(p)
  assert.equal(inFeet(mountProfile(p).warehouse.height), 30)
  assert.equal(inFeet(rackTop(p, p.racks[0])), 17)
  assert.equal(rackTop(p, p.racks[1]), null)
  assert.equal(inFeet(rackTop(p, p.racks[2])), 20)
  assert.match(rackField(p, p.racks[2]), /18–20 ft/)
  assert.match(heightForm(p), /Warehouse ceiling 32 ft/)
  assert.equal(usesRackEstimate(p, p.racks[3]), true)
  const s = { wires: p.aps.map(a => cable(p, a)), issues: checkAll(p), view: 'drawing', tool: 'select', pending: [] }
  assert.match(svgContents(p, s, 1), /26.0 ft high \(legend estimate\)/)
  assert.equal(schedule(p, s)[1][4], '30.00')
  const paper = {}
  globalThis.document = { getElementById: () => paper }
  globalThis.window = { print() {} }
  try {
    report(p, s)
    assert.match(paper.innerHTML, /Warehouse APs 30\.0 ft \(Entered\)/)
    assert.match(paper.innerHTML, /35 estimated at 26\.0 ft/)
    assert.match(paper.innerHTML, /Forklift tunnel racks/)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})

test('AI ranges, separate rack types and the ceiling cap work even without OCR or PDF text', () => {
  const p = floor()
  const data = observations(p, {
    heights: [{ type: 'warehouseCeiling', label: '27 ft' }, { type: 'rack', label: '8 ft' },
      { type: 'rack', label: '24–26 ft' }, { type: 'rack', label: '18 ft' }],
    racks: [row(0, '8 ft'), row(1, '24–26 ft'), row(2, '')],
  })
  const draft = load(p, data)
  assert.equal(data.heightEvidence.rack, undefined)
  assert.equal(data.rackLegend.length, 3)
  assert.equal(inFeet(mountProfile(draft).warehouse.height), 27)
  assert.deepEqual(draft.racks.map(r => inFeet(rackTop(draft, r))), [8, 26, 26])
  assert.equal(inFeet(draft.racks[1].readLow), 24)
  draft.cfg.heights.rack = f(13)
  assert.deepEqual(draft.racks.map(r => inFeet(rackTop(draft, r))), [8, 26, 13])
  draft.cfg.heights.rack = 'unknown'
  assert.equal(rackTop(draft, draft.racks[2]), null)
  const next = floor()
  const single = load(next, observations(next, { heights: [{ type: 'rack', label: '18–22 ft' }], racks: [row(0, '')] }))
  assert.equal(inFeet(mountProfile(single).warehouse.height), 25)
})

test('shelf ranges and multiple shelving classes also use the tallest printed end', () => {
  const p = floor()
  p.sheetHeights = readSheetHeights(labels('Shelf racking 14–18 ft tall'))
  assert.equal(inFeet(rackTop(p, {})), 18)
  assert.equal(inFeet(mountProfile(p).warehouse.height), 21)
  p.sheetHeights = readSheetHeights(labels('Shelf racking 8 ft tall', 'Shelving 12 ft high'))
  assert.equal(inFeet(rackTop(p, {})), 12)
  assert.equal(inFeet(rackTop(p, { readHeight: f(8) })), 8)
})

test('incomplete data cannot turn just a few low shelf readings into a low warehouse mount', () => {
  const p = floor()
  const plan = load(p, observations(p, { heights, racks: rows }))
  assert.equal(inFeet(mountProfile(plan).warehouse.height), 30)
  assert.match(heightSummary(plan), /Only some rows/)
  plan.sheetHeights = readSheetHeights(labels('Shelf racking 8 ft tall'))
  assert.equal(inFeet(mountProfile(plan).warehouse.height), 30)
  assert.equal(rackTop(plan, plan.racks[3]), null)
  assert.equal(inFeet(rackTop(plan, plan.racks[40])), 8)
  plan.heightEvidence.warehouseCeiling = f(21)
  assert.equal(inFeet(mountProfile(plan).warehouse.height), 21)
  plan.heightEvidence.warehouseMount = f(19)
  assert.equal(inFeet(mountProfile(plan).warehouse.height), 19)
})

test('radio loss uses the high end of a range and still clears a shorter row', () => {
  const p = floor()
  p.cfg.heights.warehouse = f(30)
  p.cfg.device = f(4)
  const a = { x: 0, y: 200, area: 'warehouse' }, b = { x: 1000, y: 200 }
  p.sheetHeights = mixed()
  p.racks = [{ x: 170, y: 170, w: 15, h: 60, material: 'Stocked rack', loss: 9 }]
  assert.equal(radio(p).loss(a, b), 9)
  p.racks[0].readHeight = f(8)
  assert.equal(radio(p).loss(a, b), 0)
  p.racks[0].readHeight = f(24)
  assert.equal(radio(p).loss(a, b), 0)
})

test('scope, bad units and unsupported metadata cannot create bogus heights', () => {
  const p = floor()
  assert.deepEqual(readRackLegend(labels('Rack length 12 ft', 'Beam 20 ft', 'Pallet width 3 ft',
    'Rack height 24–28', 'Rack height 24–26 ft wide', 'Doors 14 ft tall', 'Pallet racking 99" × 42"'), 'PDF'), [])
  p.sheetHeights = { ...mixed(), multi: true }
  assert.equal(rackTop(p, {}), null)
  assert.match(rackNotes(p), /Multiple floor plans/)
  const entry = mixed().legend[0]
  for (const change of [{ kind: '<img>' }, { source: 'maybe' }, { high: 125 }, { low: 0 }, { high: f(20) }]) {
    assert.throws(() => validate({ ...p, rackLegend: [{ ...entry, ...change }] }))
    assert.throws(() => validate({ ...p, sheetHeights: { ...mixed(), legend: [{ ...entry, ...change }] } }))
  }
  assert.throws(() => validate({ ...p, legendScanned: 'yes' }))
  const q = load(p, observations(p, { racks: [row(0, '14–20 ft')] }))
  q.racks[0].readLow = f(21)
  assert.throws(() => validate(q))
  assert.match(brief(p).additionalInstructions, /upper end/)
  p.instructions = 'A'.repeat(1400)
  assert.equal(brief(p).additionalInstructions, p.instructions)
})
