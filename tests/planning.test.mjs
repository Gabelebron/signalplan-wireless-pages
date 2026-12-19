import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  area,
  cable,
  runLengths,
  checkAll,
  optimize,
  radio,
  obstruction,
  percent,
  survey,
  rectPoints,
  validOutline,
  aisleSites,
  nearLine,
  grid,
} from '../studio/engine.mjs'
import {
  makePlan,
  scaleFromText,
  detect,
  validate,
  fromShared,
  catalogFromPayload,
} from '../studio/imports.mjs'
import { inFeet, fromFeet, ft, squareFeet } from '../studio/units.mjs'
import { sizeText, panel } from '../studio/ui.mjs'
import { schedule } from '../studio/storage.mjs'
import { sample } from '../studio/sample.mjs'
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} versus ${y}`)
function floor() {
  const p = makePlan('Warehouse', 1200, 550)
  p.ppm = 10
  p.rooms = [{ x: 100, y: 0, id: 'MDF1' }]
  return p
}
test('sheet ratio and architectural scales, multiple views, unscaled pages', () => {
  for (const [txt, ratio] of [
    ['SCALE 1 : 200', 200],
    ['Scale 1:100.', '100'],
    ['1/8" = 1′-0″', 96],
    ['3/32" = 1\'-0"', 128],
    ['1"=20 feet', 240],
  ]) {
    close(scaleFromText(txt, 2).ppm, 144 / (0.0254 * ratio))
  }
  for (const txt of [
    '1:50 / 1:100',
    'N.T.S. 1:20',
    'NOT TO SCALE 1:96',
    'Unmarked map',
    'Scale as noted 1:96',
    'Page 1/16',
  ])
    assert.ok(!scaleFromText(txt, 1).ppm)
})
test('exact copper limits, patch-only breach and fixed-link-only breach', () => {
  const c = { rise: 4, slack: 6, cords: 10 }
  assert.equal(runLengths(80, c).status, 'near')
  assert.equal(runLengths(80, c).total, 100)
  assert.equal(runLengths(80.01, { ...c, cords: 2 }).status, 'over')
  assert.equal(runLengths(75, { ...c, cords: 16 }).status, 'over')
  assert.equal(runLengths(60, c).status, 'ok')
})
test('assign by route, override by room, trace real bends, no guessed scale', () => {
  const p = floor(),
    a = { x: 400, y: 400 }
  const w = cable(p, a)
  close(w.direct, 50)
  close(w.path, 70)
  close(w.link, 78)
  close(w.total, 78 + fromFeet(5))
  p.rooms.push({ x: 950, y: 400, id: 'IDF1' })
  assert.equal(cable(p, a).room.id, 'IDF1')
  a.room = 'MDF1'
  a.via = [
    { x: 100, y: 500 },
    { x: 400, y: 500 },
  ]
  assert.equal(cable(p, a).status, 'over')
  a.via = []
  close(cable(p, a).path, 50)
  p.ppm = 0
  assert.equal(cable(p, a), null)
  p.ppm = 10
  p.rooms = []
  assert.equal(cable(p, a), null)
})
test('rack loss once per row, wall material and model change the budget', () => {
  const p = floor(),
    a = { x: 100, y: 100 },
    b = { x: 400, y: 100 }
  const original = radio(p).predict(a, b)
  p.racks = [{ x: 200, y: 50, w: 30, h: 100, loss: 9 }]
  p.walls = [{ a: { x: 300, y: 40 }, b: { x: 300, y: 155 }, loss: 10 }]
  close(obstruction(p, a, b), 19)
  close(original - radio(p).predict(a, b), 19)
  close(obstruction(p, { x: 50, y: 200 }, { x: 850, y: 200 }), 0)
  p.cfg.model = 'AP-565EX'
  close(original - radio(p).predict(a, b), 20.6)
  p.cfg.model = 'AP-634'
  close(original - radio(p).predict(a, b), 21)
  p.cfg.gain = 7
  close(original - radio(p).predict(a, b), 19)
  p.cfg.height = 22
  assert.ok(radio(p).predict(a, b) < original - 19)
})
test('mount decisions respect boundary, walls, omitted zones, modeled racks and copper reach', () => {
  const p = sample()
  p.omit.push({ x: 365, y: 64, w: 220, h: 75 })
  p.rooms.pop()
  p.aps[0].locked = true
  const result = optimize(p)
  assert.ok(result.unwired > 0 && result.aps.length > 2)
  assert.deepEqual(result.aps[0], p.aps[0])
  p.aps = result.aps
  assert.ok(checkAll(p).every((a) => !a.length))
  assert.ok(p.aps.every((a) => cable(p, a).status !== 'over'))
  assert.ok(survey(p).gaps > 0)
})
test('narrow-aisle regression with a 1:100, seven-row drawing', (t) => {
  const p = makePlan('Test sheet', 1224, 792)
  p.ppm = 72 / 0.0254 / 100
  p.outline = rectPoints({ x: 50, y: 102, w: 1100, h: 630 })
  p.rooms = [{ x: 100, y: 360, id: 'MDF1' }]
  p.racks = Array.from({ length: 7 }, (_, i) => ({ x: 300 + i * 107, y: 212, w: 47, h: 400, loss: 9 }))
  p.walls = [{ a: { x: 237, y: 102 }, b: { x: 237, y: 732 }, loss: 3 }]
  assert.ok(aisleSites(p, 60).length >= 6)
  p.aps = optimize(p).aps
  const s = survey(p)
  t.diagnostic(`${p.aps.length} APs, ${percent(s.primary, s.n)} coverage`)
  assert.ok(s.primary / s.n > 0.85)
  assert.equal(checkAll(p).flat().length, 0)
})
test('detect long walls and repeated rectangular rows without claiming a real scale', () => {
  const w = 600,
    h = 320,
    data = new Uint8Array(4 * w * h).fill(255)
  const mark = (x, y) => data.fill(0, 4 * (w * y + x), 4 * (w * y + x) + 3)
  for (let y = 20; y < 300; y++) mark(80, y)
  for (const x of [160, 240, 320, 400]) {
    for (let y = 60; y <= 240; y++) {
      mark(x, y)
      mark(x + 20, y)
    }
    for (let i = x; i <= x + 20; i++) {
      mark(i, 60)
      mark(i, 240)
    }
  }
  const r = detect(data, w, h)
  assert.equal(r.racks.length, 4)
  assert.equal(r.walls.length, 1)
  assert.ok(r.outline)
})
test('never display a full 100% with gaps', () => {
  assert.notEqual(percent(9999, 10000), '100%')
  assert.equal(percent(10000, 10000), '100%')
})
test('no scale produces no optimizer or heatmap estimate', () => {
  const p = sample()
  p.ppm = 0
  assert.equal(survey(p), null)
  assert.throws(() => optimize(p))
})
test('keep demand in a no-mount area, or remove it explicitly', () => {
  const p = floor(),
    before = grid(p).cells.length
  p.omit = [{ x: 0, y: 0, w: 600, h: 550, mountOnly: true }]
  assert.equal(grid(p).cells.length, before)
  assert.ok(optimize(p).aps.every((a) => a.x > 600))
  p.omit[0].mountOnly = false
  assert.equal(grid(p).cells.length, before / 2)
})
test('project round trip, legacy import, malformed coordinates and polygon', () => {
  const p = sample()
  assert.deepEqual(validate(JSON.parse(JSON.stringify(p))), p)
  p.aps[0].x = -1
  assert.throws(() => validate(p))
  assert.ok(
    !validOutline([
      { x: 0, y: 0 },
      { x: 8, y: 10 },
      { x: 0, y: 10 },
      { x: 8, y: 0 },
    ]),
  )
  const old = {
    mapSize: { width: 800, height: 600 },
    calibration: [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ],
    distanceM: 5,
    scaleSource: 'manual',
    mapUrl: 'data:image/png;base64,QUJD',
    areaPoints: [
      { x: 10, y: 10 },
      { x: 500, y: 500 },
    ],
  }
  assert.equal(fromShared(old, 'test').ppm, 10)
  assert.equal(fromShared({ ...old, scaleSource: 'assumed' }, 'test').ppm, 0)
})
test('project catalog handles active floors, duplicate names, unavailable drawings and isolated edits', () => {
  const source = {
    projectId: 'a',
    buildingId: 'b',
    floorId: '2',
    portfolio: [
      {
        id: 'a',
        name: 'Warehouse',
        buildings: [
          {
            id: 'b',
            name: 'North',
            floors: [
              { id: '1', name: 'First' },
              { id: '2', name: 'Second' },
            ],
          },
        ],
      },
      { id: 'c', name: 'Office', buildings: [{ id: 'd', floors: [{ id: '3' }] }] },
    ],
    floors: {},
  }
  const original = {
    mapUrl: 'data:image/png;base64,QUJD',
    mapSize: { width: 300, height: 400 },
    areaPoints: rectPoints({ x: 10, y: 10, w: 100, h: 100 }),
    walls: [{ a: { x: 35, y: 5 }, b: { x: 35, y: 100 }, lossDb: 5 }],
    aps: [{ x: 50, y: 70 }],
  }
  source.floors['a::b::1'] = original
  source.floors['a::b::2'] = original
  const before = structuredClone(source)
  const records = catalogFromPayload(source)
  assert.deepEqual(
    records.map((r) => r.slug),
    ['warehouse', 'warehouse-2'],
  )
  const current = records.find((r) => r.active)
  assert.equal(current.name, 'Warehouse / North / Second')
  const copy = fromShared(current.f, current.name)
  copy.aps[0].x = 1
  copy.outline[0].x = 2
  copy.walls[0].a.x = 3
  assert.deepEqual(source, before)
  assert.notEqual(fromShared(current.f, current.name).key, copy.key)
  assert.deepEqual(catalogFromPayload(null), [])
})
test('feet and square feet in the interface, settings, and cable schedule preserve exact thresholds', () => {
  assert.equal(ft(90), '295.3 ft')
  assert.equal(ft(100), '328.1 ft')
  close(squareFeet(0.09290304), 1)
  close(fromFeet(100), 30.48)
  assert.equal(inFeet(3.048), 10)
  const p = floor()
  const before = structuredClone(p.cfg)
  p.aps = [{ id: 1, x: 404.8, y: 0 }]
  const s = { wires: [cable(p, p.aps[0])], issues: [[]], panel: 'settings', tool: 'select' }
  assert.equal(sizeText(p), '393.7 × 180.4 ft')
  assert.match(panel(p, s), /id="height"[^>]*value="19.69"[^>]*data-feet/)
  assert.match(panel(p, { ...s, tool: 'scale', pending: [] }), /value="ft" selected/)
  const [headers, row] = schedule(p, s)
  assert.equal(row[headers.indexOf('Plan ft')], '100.00')
  assert.equal(row[headers.indexOf('Slack ft')], '9.84')
  assert.equal(row[headers.indexOf('Link ft')], '126.25')
  assert.equal(row[headers.indexOf('Patch ft')], '5.00')
  assert.equal(row[headers.indexOf('Channel ft')], '131.25')
  assert.equal(row[headers.indexOf('Height (ft)')], '19.69')
  assert.equal(row[headers.indexOf('X (ft from left)')], '132.81')
  assert.deepEqual(p.cfg, before)
  const limits = { rise: 0, slack: 0, cords: 10 }
  assert.equal(runLengths(fromFeet(295.27), limits).status, 'near')
  assert.equal(runLengths(fromFeet(295.28), limits).status, 'over')
  assert.equal(runLengths(90, limits).status, 'near')
})

test('all older floors adopt five feet combined without changing service loops, APs or traced routes', () => {
  for (const cords of [8, fromFeet(12), 0]) {
    const p = floor()
    p.demo = true
    p.aps = [{ id: 1, locked: true, x: 400, y: 230, room: 'MDF1', via: [{ x: 100, y: 230 }] }]
    delete p.cfg.patchAllowanceVersion
    p.cfg.cords = cords
    p.cfg.slack = fromFeet(13.5)
    p.cfg.channelLimit = 66
    const before = structuredClone(p)
    const old = cable(p, p.aps[0])
    const updated = validate(p)
    assert.deepEqual(p, before)
    assert.deepEqual(updated, { ...before, cfg: { ...before.cfg, cords: fromFeet(5), patchAllowanceVersion: 1 } })
    const wire = cable(updated, updated.aps[0])
    assert.ok(wire.manual)
    assert.equal(wire.link, old.link)
    assert.deepEqual(wire.points, old.points)
    close(wire.total - wire.link, fromFeet(5))
    close(old.total - wire.total, cords - fromFeet(5))
    if (cords === 8) {
      assert.equal(old.status, 'over')
      assert.notEqual(wire.status, 'over')
    }
    const state = { panel: 'wireFAQs', tool: 'select', wires: [wire], issues: [[]] }
    const html = panel(updated, state)
    assert.match(html, /id="cords"[^>]*value="5"[^>]*data-feet/)
    assert.match(html, /id="slack"[^>]*value="13.5"[^>]*data-feet/)
    assert.match(html, /both ends combined/)
    assert.deepEqual(validate(JSON.parse(JSON.stringify(updated))), updated)
    updated.cfg.cords = fromFeet(7)
    assert.equal(validate(JSON.parse(JSON.stringify(updated))).cfg.cords, fromFeet(7))
  }
})
