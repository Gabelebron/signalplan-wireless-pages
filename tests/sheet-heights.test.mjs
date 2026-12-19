import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readSheetHeights, validSheetHeights, withSheetReadings, enteredUpright } from '../studio/sheet-heights.mjs'
import { analyzeSheet, applyDrawingEvidence } from '../studio/sheet.mjs'
import { printedHeight, rackTop, mountProfile } from '../studio/heights.mjs'
import { fromFeet as f, inFeet } from '../studio/units.mjs'
import { heightSummary, heightForm, rackField, sheetNotes, uprightForm, canEnterUpright } from '../studio/height-ui.mjs'
import { sample } from '../studio/sample.mjs'
import { validate } from '../studio/schema.mjs'
import { applyHeightReadings, observations } from '../studio/analysis.mjs'
import { equipment, verticalCable, cable, checkAll, survey } from '../studio/engine.mjs'
import { report } from '../studio/storage.mjs'

const text = (...lines) => lines.map((str) => ({ str }))
const group = (...lines) => readSheetHeights(text(...lines))
const upright = "24' UPRIGHT HEIGHT"

test('a verified upright can be entered without a file, altering AP settings or replacing a row override', () => {
  const p = sample()
  p.cfg.height = 6
  p.racks[0].rackHeight = f(20)
  p.racks[1].rackHeight = 'unknown'
  assert.ok(canEnterUpright(p))
  assert.match(uprightForm(p), /Keeps the saved 19.7 ft/)
  const next = validate({ ...p, sheetHeights: enteredUpright(f(24), 3) })
  assert.deepEqual(next.aps.map((ap) => cable(next, ap)), p.aps.map((ap) => cable(p, ap)))
  assert.equal(inFeet(rackTop(next, next.racks[0])), 20)
  assert.equal(rackTop(next, next.racks[1]), null)
  assert.equal(inFeet(rackTop(next, next.racks[2])), 24)
  assert.match(heightSummary(next), /Entered · Rack upright 24 ft · 3 labels/)
  assert.match(rackField(next, next.racks[2]), /Entered · 24 ft/)
  assert.match(uprightForm(next), /10 of 12 current rows/)
  assert.equal(canEnterUpright({ ...p, sheetHeights: group(upright, upright) }), false)
  assert.equal(canEnterUpright({ ...p, heightEvidence: { rack: f(26) } }), false)
  for (const args of [[f(131)], [0], [NaN], [f(12), 1.5], [f(12), 0]]) assert.throws(() => enteredUpright(...args))
})

test('an elevation beyond the divider contributes height evidence without changing the cropped floor', () => {
  const width = 500, height = 340
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) data.fill(0, (y * width + 275) * 4, (y * width + 275) * 4 + 3)
  const image = { width, height, getContext: () => ({ getImageData: () => ({ data, width, height }) }) }
  const at = (str, x, y) => ({ str, width: 35, transform: [6, 0, 0, 6, x, y], hasEOL: true })
  const items = [at('Floor plan', 20, 300), at('Rack elevations', 350, 100),
    at('52 ft', 100, 80), at('20 ft', 390, 120), at(upright, 330, 42), at(upright, 410, 42)]
  let args
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage: (...a) => { args = a } }) }) }
  try {
    const sheet = analyzeSheet(image, items, { transform: [1, 0, 0, 1, 0, 0], convertToViewportPoint: (x,y) => [x,y] })
    assert.equal(sheet.canvas.width, 269)
    assert.equal(args[0], image)
    assert.equal(args[3], 269)
    assert.deepEqual(sheet.labels, ['52 ft'])
    assert.equal(sheet.sheetHeights.groups.rack.count, 2)
    assert.equal(printedHeight(sheet, 'rack'), f(24))
  } finally {
    delete globalThis.document
  }
})

test('full-sheet readings survive the plan crop, a new empty AI response and an editable file round trip', () => {
  const p = sample()
  p.cfg.height = 6
  const items = text('PLAN VIEW', 'Not to scale', 'ELEVATION #A', upright, 'ELEVATION #B', upright,
    'ELEVATION #C', upright, 'Warehouse ceiling 31 ft', 'Office AP mounting height 9′-6″', 'Private note')
  const sheetHeights = readSheetHeights(items)
  assert.equal(sheetHeights.groups.rack.count, 3)
  assert.equal(sheetHeights.groups.rack.upright, true)
  assert.doesNotMatch(JSON.stringify(sheetHeights), /Private note|ELEVATION/)
  applyDrawingEvidence(p, { sheetHeights, references: [], labels: [], frame: {} })
  assert.ok(p.planPanel)
  assert.deepEqual(p.references, [])
  applyHeightReadings(p, observations(p, { heights: [] }))
  assert.deepEqual(p.heightEvidence, {})
  const saved = validate(JSON.parse(JSON.stringify(p)))
  const profile = mountProfile(saved)
  assert.equal(inFeet(profile.racks.top), 24)
  assert.equal(profile.racks.known, saved.racks.length)
  assert.equal(inFeet(profile.warehouse.height), 27)
  assert.equal(inFeet(profile.office.height), 9.5)
  assert.match(rackField(saved, {}), /PDF · 24 ft/)
  assert.match(heightSummary(saved), /Rack upright 24 ft · 3 labels/)
  assert.match(heightSummary(saved), /steel frame/)
})

test('adding upright evidence to an existing legacy map leaves APs, routes, cable rise and settings intact', () => {
  const p = sample()
  delete p.cfg.heights
  p.cfg.height = 6
  p.aps[0].locked = true
  p.aps[0].via = [{ x: 40, y: 120 }]
  const before = JSON.parse(JSON.stringify(p))
  const heights = (plan) => plan.aps.map((a) => [equipment(plan, a).height, verticalCable(plan, a)])
  p.sheetHeights = group(upright, upright, upright)
  const saved = validate(JSON.parse(JSON.stringify(p)))
  assert.deepEqual(heights(saved), heights(before))
  assert.match(heightSummary(saved), /at or below the highest rack/)
  assert.match(heightForm(saved), /value="19.69"/)
  assert.ok(saved.racks.length && saved.racks.every((row) => rackTop(saved, row) === f(24)))
  delete saved.sheetHeights
  assert.deepEqual(saved, before)
})

test('supplementary elevations preserve room readings and appear in the report with clearance warnings', () => {
  const p = sample()
  p.cfg.height = 6
  p.sheetHeights = group('Office AP height 9 ft')
  const next = withSheetReadings(p, group(upright, upright, '4 ft load', 'T.O.B. 282"'))
  assert.equal(printedHeight(next, 'officeMount'), f(9))
  assert.equal(printedHeight(next, 'rack'), f(24))
  assert.equal(printedHeight(p, 'rack'), undefined)
  const before = survey(p), after = survey(next)
  assert.deepEqual([before.n, before.primary, before.secondary], [after.n, after.primary, after.secondary])
  const paper = {}
  globalThis.document = { getElementById: () => paper }
  globalThis.window = { print() {} }
  try {
    report(next, { wires: next.aps.map((ap) => cable(next, ap)), issues: checkAll(next) })
    assert.match(paper.innerHTML, /Top of beam · 23.5 ft/)
    assert.match(paper.innerHTML, /Rack upright 24 ft/)
    assert.match(paper.innerHTML, /Load height · 4 ft/)
    assert.match(paper.innerHTML, /Check aisle clearance/)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})

test('rotated PDF labels join only adjacent words and their fragments stay out of scale measurements', () => {
  const label = (str, x, y, width) => ({ str, transform: [0, 8, -8, 0, x, y], width })
  const items = [label("24'", 10, 20, 13), label('UPRIGHT', 10, 36, 40), label('HEIGHT', 10, 77, 25),
    label("20'", 20, 20, 13), label('RACK HEIGHT', 25, 34, 60), label("36'", 40, 60, 20)]
  const exclude = new Set()
  const s = readSheetHeights(items, 'PDF', exclude)
  assert.deepEqual(s.groups.rack.values, [f(24)])
  assert.deepEqual([...exclude], items.slice(0, 3))
})

test('top of beam, load and bay labels are separate references, never rack tops, AP heights or scale', () => {
  const part = (str, x, y, width) => ({ str, transform: [6, 0, 0, 6, x, y], width, hasEOL: true })
  const items = [part('282"', 21, 100, 12), part('T.O.B.', 19, 92, 16),
    part('111"', 26, 58, 12), part('T.O.B.', 49, 50, 16),
    ...text('4′ LOAD', 'Load height 4′-8″', '7′-6″ LOAD', '12 ft BEAMS', 'Rack depth 4 ft')]
  const exclude = new Set()
  const sheetHeights = readSheetHeights(items, 'PDF', exclude)
  assert.ok(validSheetHeights(sheetHeights))
  assert.deepEqual(sheetHeights.groups.beam.values, [f(23.5)])
  assert.equal(sheetHeights.groups.load.values.length, 3)
  assert.ok(exclude.has(items[0]) && !exclude.has(items[2]))
  assert.match(sheetNotes({ sheetHeights }), /Reference only/)
  assert.equal(printedHeight({ sheetHeights }, 'beam'), undefined)
  assert.equal(rackTop({ sheetHeights, cfg: {} }, {}), null)
  assert.equal(group('Height 22', 'Warehouse 24 ft', 'Rack height 20', 'Rack length 9 m', 'Clear aisle 12 ft',
    'AP-634', 'Model 24', '24 ft', 'Elevation 1:50', 'T.O.B.'), undefined)
})

test('ambiguous, OCR and conflicting values require review, while area and row overrides persist', () => {
  const p = sample()
  for (const s of [group(upright), group(upright, 'Rack height 19 ft'), group('PLAN VIEW', 'Floor plan', upright, upright),
    readSheetHeights(text(upright, upright), 'OCR')]) {
    p.sheetHeights = s
    assert.equal(rackTop(p, {}), null)
    assert.match(sheetNotes(p), /Check which height applies/)
  }
  p.sheetHeights = group('TYPICAL RACK HEIGHT: 6,000 mm')
  assert.equal(rackTop(p, {}), 6)
  p.heightEvidence = { rack: f(22) }
  assert.equal(rackTop(p, {}), null)
  assert.match(sheetNotes(p), /AI read 22 ft/)
  p.cfg.heights = { warehouse: f(26), office: 'auto', rack: f(20), extra: 0 }
  assert.equal(rackTop(p, {}), f(20))
  assert.equal(rackTop(p, { readHeight: f(18) }), f(18))
  assert.equal(rackTop(p, { rackHeight: f(16), readHeight: f(18) }), f(16))
  assert.equal(rackTop(p, { rackHeight: 'unknown' }), null)
  assert.equal(mountProfile(p).warehouse.height, f(26))
})

test('invalid sheet sources, keys, units, counts and heights cannot enter a saved map', () => {
  const s = group(upright, upright)
  const g = s.groups.rack
  const p = sample()
  for (const bad of [null, {}, { ...s, source: '<img>' }, { ...s, multi: 'no' }, { ...s, groups: { room: g } },
    ...[{ count: 0 }, { values: ['24'] }, { values: [1e3] }, { values: [] }, { upright: 'yes' }]
      .map((patch) => ({ ...s, groups: { rack: { ...g, ...patch } } }))]) {
    assert.equal(validSheetHeights(bad), false)
    assert.throws(() => validate({ ...p, sheetHeights: bad }))
  }
})
