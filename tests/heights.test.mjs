import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestBody } from '../backend/engineering.mjs'
import { observations, applyHeightReadings } from '../studio/analysis.mjs'
import { heightSettings, mountProfile, rackTop, trialHeights } from '../studio/heights.mjs'
import { makePlan, validate } from '../studio/imports.mjs'
import { radio, survey, cable, equipment, checkAll } from '../studio/engine.mjs'
import { prepareLayout, calculateLayout, editProposal, heightTrials } from '../studio/planning.mjs'
import { fromFeet as f, inFeet } from '../studio/units.mjs'
import { schedule } from '../studio/storage.mjs'
import { brief, preferences, applyDesign } from '../studio/preferences.mjs'
import { heightForm, heightSummary, rackField } from '../studio/height-ui.mjs'
import { layoutReview } from '../studio/preview.mjs'

function floor() {
  const p = makePlan('Two heights', 1000, 600)
  p.image = 'data:image/jpeg;base64,AAAA'
  p.ppm = 10
  p.cfg.heights = heightSettings(p.cfg)
  p.cfg.device = f(4)
  p.aps = [
    { id: 1, x: 140, y: 100, area: 'warehouse' },
    { id: 2, x: 800, y: 460, area: 'office' },
  ]
  p.rooms = [{ id: 'MDF1', x: 100, y: 220 }]
  return p
}
const row = { a: { x: 200, y: 100 }, b: { x: 255, y: 900 }, height: '252 in' }
const read = (p, heights = [], racks = [row]) => {
  const result = observations(p, { heights, racks })
  applyHeightReadings(p, result)
  p.suggestions = result.suggestions
  return prepareLayout(p)
}

test('the hosted prompt keeps area heights and rack tops separate from floor distances', () => {
  const req = requestBody('data:image/jpeg;base64,AAAA', brief(floor()))
  const schema = req.text.format.schema
  assert.ok(schema.required.includes('heights'))
  assert.ok(schema.properties.racks.items.required.includes('height'))
  assert.match(req.instructions, /above finished floor/)
  const p = read(floor(), [
    { type: 'warehouseCeiling', label: '11 m' },
    { type: 'officeMount', label: '9\'-6"' },
  ])
  assert.deepEqual(trialHeights(mountProfile(p), 'warehouse'), [24, 29, 34])
  assert.equal(p.ppm, 10)
  assert.equal(p.racks[0].h, 480)
  assert.equal(inFeet(p.racks[0].readHeight), 21)
  assert.equal(inFeet(equipment(p, p.aps[0]).height), 24)
  assert.equal(inFeet(equipment(p, p.aps[1]).height), 9.5)
  assert.ok(equipment(p, p.aps[0]).heightEstimated)
  assert.ok(!equipment(p, p.aps[1]).heightEstimated)
  validate(JSON.parse(JSON.stringify(p)))
  assert.match(heightForm(p), /Office AP 9.5 ft/)
})

test('explicit heights win, rack estimates respect ceilings and existing row edits persist across AI runs', () => {
  const p = read(floor(), [{ type: 'warehouseCeiling', label: '23 ft' }])
  assert.equal(inFeet(mountProfile(p).warehouse.height), 23)
  assert.deepEqual(trialHeights(mountProfile(p), 'warehouse'), [])
  assert.match(mountProfile(p).warnings.join(' '), /clearance/)
  p.racks[0].rackHeight = f(22)
  p.cfg.heights.office = f(12)
  const updated = read(
    p,
    [
      { type: 'officeMount', label: '9 ft' },
      { type: 'warehouseMount', label: '28 ft' },
    ],
    [{ ...row, height: '7 m' }],
  )
  assert.equal(updated.racks.length, 1)
  assert.equal(updated.racks[0].readHeight, 7)
  assert.equal(inFeet(rackTop(updated, updated.racks[0])), 22)
  assert.equal(inFeet(mountProfile(updated).warehouse.height), 28)
  assert.equal(inFeet(mountProfile(updated).office.height), 12)
  assert.match(rackField(updated, updated.racks[0]), /value="22"/)
  const c = preferences(updated.cfg)
  applyDesign(updated, c, '', true)
  assert.equal(inFeet(updated.racks[0].rackHeight), 22)
  assert.equal(brief(updated).officeMountFt, 12)
  assert.equal(brief(updated).heightFt, undefined)
})

test('unlabeled, implausible, conflicting and out-of-scope AI heights cannot drive placement', () => {
  const p = floor()
  const data = observations(p, {
    heights: [
      { type: 'officeMount', label: '38' },
      { type: 'warehouseMount', label: '145 ft' },
      { type: 'officeCeiling', label: '9 ft' },
      { type: 'officeCeiling', label: '12 ft' },
      { type: '__proto__', label: '8 ft' },
      null,
    ],
    racks: [{ ...row, height: '<script>' }],
  })
  assert.deepEqual(data.heightEvidence, {})
  assert.match(data.review[0], /conflicting/)
  assert.equal(data.suggestions.racks[0].readHeight, undefined)
  assert.throws(() => validate({ ...p, heightEvidence: { rack: -1 } }))
  assert.throws(() => validate({ ...p, cfg: { ...p.cfg, heights: { ...p.cfg.heights, office: '13' } } }))
  assert.throws(() => validate({ ...p, racks: [{ ...data.suggestions.racks[0], readHeight: NaN }] }))
  assert.throws(() => validate({ ...p, racks: [{ ...data.suggestions.racks[0], rackHeight: 1234 }] }))
  const eligible = read(p, [{ type: 'rack', label: '22 ft' }], [{ ...row, height: '' }])
  assert.equal(inFeet(rackTop(eligible, eligible.racks[0])), 22)
  assert.equal(inFeet(mountProfile(eligible).warehouse.height), 25)
})

test('the RF path can clear low racks and still cross a taller or further rack', () => {
  const p = floor()
  p.cfg.heights.warehouse = f(30)
  const a = { x: 0, y: 200, area: 'warehouse' },
    b = { x: 1000, y: 200 }
  const rack = { x: 100, y: 180, w: 50, h: 40, loss: 9, material: 'Stocked rack', rackHeight: f(20) }
  p.racks = [rack]
  assert.equal(radio(p).loss(a, b), 0)
  rack.x = 500
  assert.equal(radio(p).loss(a, b), 9)
  rack.x = 100
  rack.rackHeight = f(28)
  assert.equal(radio(p).loss(a, b), 9)
  delete rack.rackHeight
  assert.equal(radio(p).loss(a, b), 9)
  p.cfg.heights.rack = f(12)
  assert.equal(radio(p).loss(a, b), 0)
  p.racks.push({ ...rack, x: 700 })
  assert.equal(radio(p).loss(a, b), 9)
  assert.equal(radio(p).loss(a, { x: 850, y: 350 }), 0)
  rack.rackHeight = 'unknown'
  assert.equal(radio(p).loss(a, b), 18)
})

test('separate area heights change RF, traced and automatic cable checks and schedule values', () => {
  const p = floor()
  p.cfg.heights = { warehouse: f(35), office: f(10), rack: 'auto', extra: f(2) }
  const a = {
    id: 1,
    x: 885,
    y: 220,
    area: 'warehouse',
    model: 'AP-635',
    room: 'MDF1',
    via: [{ x: 500, y: 220 }],
  }
  const b = { id: 2, x: 885, y: 220, area: 'office', model: 'AP-635' }
  p.aps = [a, b]
  const wires = p.aps.map((q) => cable(p, q))
  assert.equal(wires[0].status, 'over')
  assert.notEqual(wires[1].status, 'over')
  assert.equal(inFeet(wires[0].total - wires[1].total), 25)
  assert.ok(radio(p).predict(a, a) < radio(p).predict(b, b))
  const rows = schedule(p, { wires, issues: checkAll(p) })
  assert.equal(rows[1][4], '35.00')
  assert.equal(rows[2][4], '10.00')
  assert.equal(rows[1][9], '37.00')
  assert.equal(rows[2][9], '12.00')
})

test('unknown heights compare the same mounts and flag over-limit runs without changing the floor', () => {
  const p = floor()
  p.cfg.heights.warehouse = 'unknown'
  p.heightEvidence = { warehouseMount: f(25) }
  p.aps[0].x = 875
  p.aps[0].y = 220
  p.aps[1].x = 500
  const original = structuredClone(p)
  const t = heightTrials(
    p,
    survey(p),
    p.aps.map((a) => cable(p, a)),
  )
  assert.deepEqual(
    t.warehouse.map((r) => r.feet),
    [25, 30, 35],
  )
  assert.deepEqual(
    t.office.map((r) => r.feet),
    [8, 10, 12],
  )
  for (const area of ['warehouse', 'office'])
    for (const tcase of t[area]) {
      const testFloor = structuredClone(p)
      testFloor.cfg.heights[area] = f(tcase.feet)
      assert.equal(tcase.primary, survey(testFloor).primary)
    }
  assert.equal(t.warehouse[0].over, 0)
  assert.equal(t.warehouse[2].over, 1)
  assert.ok(t.warehouse[0].primary > t.warehouse[2].primary)
  const form = heightForm(p)
  assert.match(form, /I don’t know/)
  assert.match(form, /Custom…/)
  assert.match(heightSummary(p, true, t), /1 over limit/)
  assert.deepEqual(p, original)
})

test('height comparisons follow preview choices, area corrections and exports without changing saved APs', () => {
  const p = floor()
  p.aps[0].locked = true
  const saved = structuredClone(p)
  const result = calculateLayout(prepareLayout(p))
  assert.ok(result.trials.warehouse)
  const i = result.floor.aps.findIndex((a) => a.locked)
  const edited = editProposal(result, i, 'area', 'office')
  assert.equal(inFeet(equipment(edited.floor, edited.floor.aps[i]).height), 10)
  assert.equal(inFeet(edited.wires[i].rise), 10)
  const html = layoutReview(p, { ...edited, view: 'coverage', extraRooms: [] }, null)
  assert.match(html, /Edit heights/)
  assert.match(html, /Office height · Floor coverage/)
  validate(edited.floor)
  assert.deepEqual(p, saved)
})
