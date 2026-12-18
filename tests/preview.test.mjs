import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { scaleEvidence } from '../studio/dimensions.mjs'
import {
  readyForPreview,
  featureSelection,
  prepareLayout,
  calculateLayout,
  nextRoom,
} from '../studio/planning.mjs'
import { layoutReview } from '../studio/preview.mjs'
import { svgContents } from '../studio/map.mjs'
import { panel } from '../studio/ui.mjs'
import { inside } from '../studio/engine.mjs'

const ref = (label, dx, dy, origin = 'PDF', offset = 0) => ({
  label,
  origin,
  a: { x: 10 + offset, y: 20 },
  b: { x: 10 + offset + dx, y: 20 + dy },
})
function warningSheet() {
  const p = makePlan('Example <office>', 760, 640)
  p.image = 'data:image/png;base64,QUJD'
  p.planPanel = true
  p.scaleHint = { warning: 'variable or unscaled view', pxPerPoint: 1 }
  p.references = [
    ref('50 ft', 251, 0),
    ref('40 ft', 0, 200),
    ref('36 ft', 179, 0, 'PDF', 310),
    ref('12 ft', 68, 0, 'AI', 20),
    ref('10 ft', 0, 55, 'AI', 40),
  ]
  return p
}
test('consistent two-axis PDF spans on an isolated plan allow a preview while the scale stays unconfirmed', () => {
  const p = warningSheet()
  const ev = scaleEvidence(p)
  assert.equal(ev.blocked, true)
  assert.equal(ev.auto, false)
  assert.equal(ev.canPreview, true)
  assert.equal(ev.group.length, 3)
  assert.equal(ev.supplemental, 2)
  assert.ok(Math.abs(ev.ppm - 5 / 0.3048) < 1e-6)
  assert.equal(p.ppm, 0)
  assert.match(prepareLayout(p).source, /estimate/)
  assert.equal(p.source, 'Unscaled')
})
test('missing, single, conflicting or mixed-view measurements require a user reference', () => {
  const p = warningSheet()
  for (const other of [
    { ...p, planPanel: false },
    { ...p, references: [] },
    { ...p, references: p.references.slice(0, 1) },
    { ...p, references: p.references.map((r) => ({ ...r, origin: 'AI' })) },
    { ...p, references: [...p.references, ref('15 ft', 180, 0)] },
    { ...p, scaleHint: { ratio: 100, ppm: 28 } },
    { ...p, references: [ref('30 ft', 150, 0), ref('40 ft', 200, 0), ref('60 ft', 300, 0)] },
  ]) {
    assert.equal(readyForPreview(other), false)
    assert.equal(prepareLayout(other), null)
  }
  p.ppm = 17
  p.source = 'Two points'
  assert.equal(prepareLayout(p).ppm, 17)
  assert.equal(prepareLayout(p).source, 'Two points')
})
test('preview keeps the marked MDF and selected AI features and does not edit the shared project', () => {
  const p = warningSheet()
  p.rooms = [nextRoom([], 'MDF', { x: 240, y: 200 })]
  p.aps = [{ id: 1, x: 145, y: 174, locked: true, room: 'MDF1', via: [{ x: 145, y: 200 }] }]
  p.suggestions = {
    ai: true,
    rooms: [{ x: 603, y: 504, kind: 'IDF' }],
    walls: [{ a: { x: 300, y: 100 }, b: { x: 300, y: 340 }, material: 'Drywall', loss: 3 }],
    racks: [{ x: 401, y: 110, w: 30, h: 388, material: 'Stocked rack', loss: 9 }],
    zones: [{ x: 70, y: 42, w: 130, h: 100 }],
    omit: [{ x: 285, y: 400, w: 40, h: 42 }],
  }
  const original = structuredClone(p)
  const choice = featureSelection(p)
  choice.rejected.add('zones0')
  const draft = prepareLayout(p, choice)
  assert.equal(draft.racks.length, 1)
  assert.equal(draft.walls.length, 1)
  assert.equal(draft.zones.length, 0)
  assert.equal(draft.omit[0].mountOnly, true)
  assert.deepEqual(draft.rooms, p.rooms)
  const result = calculateLayout(draft)
  const floor = validate(result.floor)
  assert.ok(floor.aps.length > 1)
  assert.ok(floor.aps.every((a) => inside(a, floor.outline)))
  assert.deepEqual(floor.aps[0], p.aps[0])
  assert.equal(result.wires.length, floor.aps.length)
  assert.ok(result.wires.every((w) => w.room.id === 'MDF1' && w.status !== 'over'))
  assert.ok(result.stats.primary > 0)
  const html = layoutReview(p, {
    ...result,
    heat: 'data:image/png;base64,QUJD',
    view: 'cabling',
    extraRooms: [],
  })
  assert.match(html, /Apply estimate/)
  assert.match(html, /Longest channel/)
  assert.match(html, /proposal-inside/)
  assert.match(html, /&lt;office&gt;/)
  assert.doesNotMatch(html, /undefined|NaN/)
  assert.deepEqual(p, original)
})
test('dimension markers look different from AP pins and empty views offer the right next action', () => {
  const p = warningSheet()
  const s = {
    pending: [],
    tool: 'scale',
    view: 'drawing',
    showPins: true,
    wires: [],
    issues: [],
    panel: 'main',
  }
  const svg = svgContents(p, s, 1)
  assert.match(svg, />D1</)
  assert.doesNotMatch(svg, /aria-label="AP |>D4</)
  for (const view of ['coverage', 'cabling']) {
    const html = panel(p, { ...s, tool: 'select', view })
    assert.match(html, /Auto-place APs/)
    assert.doesNotMatch(html, /Set the map scale|Confirm a distance to estimate|View gaps/)
  }
  const manual = panel(p, { ...s, tool: 'aps' })
  assert.match(manual, /Add one AP manually/)
  assert.match(manual, /Auto-place APs/)
  assert.doesNotMatch(manual, />Done</)
})
test('coverage preview can start without a room and never claims cable reach before a room exists', () => {
  const p = warningSheet()
  const plan = prepareLayout(p)
  const result = calculateLayout(plan)
  assert.ok(result.stats.n && result.wires.length && result.wires.every((w) => w === null))
  const html = layoutReview(p, {
    ...result,
    view: 'coverage',
    extraRooms: [],
    heat: 'data:image/png;base64,QUJD',
  })
  assert.match(html, /Add MDF/)
  assert.match(html, /Add IDF/)
  assert.doesNotMatch(html, /Longest channel|Within both length limits|undefined|NaN/)
  assert.ok(calculateLayout({ ...plan, cfg: { ...plan.cfg, model: 'AP-634', gain: null } }).floor.aps.length)
})
