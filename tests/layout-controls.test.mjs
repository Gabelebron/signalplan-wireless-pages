import test from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import {
  calculateLayout,
  prepareLayout,
  nextRoom,
  selectDensity,
  pendingLayout,
} from '../studio/planning.mjs'
import { checkAll, cable, survey } from '../studio/engine.mjs'
import { layoutTools, panel } from '../studio/ui.mjs'
import { layoutReview } from '../studio/preview.mjs'

function map() {
  const p = makePlan('Two-room floor', 800, 580)
  p.ppm = 12
  p.image = 'data:image/jpeg;base64,AAAA'
  p.analyzedAt = Date.now()
  p.rooms = [
    { id: 'MDF1', x: 125, y: 190 },
    { id: 'IDF2', x: 640, y: 200 },
  ]
  p.aps = [
    { id: 4, x: 255, y: 390, locked: true, room: 'MDF1', via: [{ x: 210, y: 190 }] },
    { id: 6, x: 601, y: 380 },
  ]
  return p
}
test('applied AI plans keep Add IDF and Compare layouts with zero, one or several rooms', () => {
  for (const count of [0, 1, 2]) {
    const p = map()
    p.rooms = p.rooms.slice(0, count)
    const s = {
      wires: p.aps.map((a) => cable(p, a)),
      stats: survey(p),
      issues: checkAll(p),
      tool: 'select',
      panel: 'main',
      pending: [],
      aiConnected: true,
    }
    for (const view of ['coverage', 'cabling', 'drawing']) {
      const markup = layoutTools(p, s) + panel(p, { ...s, view })
      for (const key of [
        'layoutMode:balanced',
        'layoutMode:standard',
        'layoutGoal:single',
        'layoutGoal:dual',
        'apList',
      ])
        assert.ok(markup.includes('data-act="' + key + '"'))
      assert.equal((markup.match(/data-act="tool:IDF"/g) || []).length, 1, view)
      assert.equal((markup.match(/data-act="tool:MDF"/g) || []).length, 1, view)
      assert.match(markup, /Compare layouts/)
      assert.doesNotMatch(markup, /Auto-place APs|data-act="auto"|Analyze again/)
    }
    if (count)
      for (const kind of ['rooms', 'aps']) {
        const state = { ...s, selection: { kind, index: 0 } }
        assert.match(layoutTools(p, state) + panel(p, state), /Add IDF/)
      }
    assert.doesNotMatch(panel(p, { ...s, tool: 'aps' }), /Auto-place APs/)
  }
})
test('adding a third room keeps the other rooms, locations and assigned paths and updates unassigned runs', () => {
  const p = map(),
    before = structuredClone(p)
  const original = cable(p, p.aps[1])
  p.rooms.push(nextRoom(p.rooms, 'IDF', { x: 590, y: 375 }))
  assert.equal(p.rooms[2].id, 'IDF1')
  assert.deepEqual(p.rooms.slice(0, 2), before.rooms)
  assert.deepEqual(p.aps, before.aps)
  assert.deepEqual(cable(p, p.aps[0]), cable(before, before.aps[0]))
  const updated = cable(p, p.aps[1])
  assert.equal(updated.room.id, 'IDF1')
  assert.ok(updated.total < original.total)
  validate(p)
})
test('only unplaced AI maps auto-resume after measurement, with a review action on cancel', () => {
  const p = map()
  assert.equal(pendingLayout(p), false)
  p.aps = []
  p.ppm = 0
  assert.equal(pendingLayout(p), false)
  p.ppm = 12
  assert.equal(pendingLayout(p), true)
  const setup = panel(p, { tool: 'select', panel: 'setup' })
  assert.match(setup, /Review layout/)
  assert.doesNotMatch(setup, /Auto-place APs/)
  delete p.analyzedAt
  assert.equal(pendingLayout(p), false)
  p.suggestions = { ai: true, walls: [], racks: [] }
  assert.equal(pendingLayout(p), true)
})
test('changing the coverage goal in preview leaves the saved floor alone and persists the selected mode on apply', () => {
  const p = map()
  const saved = structuredClone(p)
  const draft = prepareLayout(p, undefined, 'dual')
  const result = calculateLayout(draft)
  const standard = selectDensity(result, 'standard')
  assert.equal(standard.floor.cfg.redundancy, 'dual')
  assert.equal(standard.floor.layoutDensity, 'standard')
  assert.deepEqual(p, saved)
  assert.deepEqual(standard.floor.aps[0], p.aps[0])
  const html = layoutReview(p, { ...standard, view: 'coverage', extraRooms: [] })
  for (const action of [
    'goal:single',
    'goal:dual',
    'density:balanced',
    'density:standard',
    'previewRoom:IDF',
    'previewRoom:MDF',
  ])
    assert.ok(html.includes('data-act="' + action + '"'))
  assert.match(html, /goal:dual" class="" aria-pressed="true"/)
  assert.doesNotMatch(html, /Auto-place APs/)
  const applied = validate(JSON.parse(JSON.stringify(standard.floor)))
  const reopen = calculateLayout(prepareLayout(applied))
  assert.equal(reopen.density, 'standard')
  assert.equal(reopen.floor.cfg.redundancy, 'dual')
  assert.equal(prepareLayout(applied, undefined, 'single').cfg.redundancy, 'single')
  assert.equal(applied.cfg.redundancy, 'dual')
  assert.throws(() => validate({ ...applied, layoutDensity: 'unrecognized' }))
})
