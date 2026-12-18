import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutReview, previewDrawing } from '../studio/preview.mjs'
import { validate, makePlan } from '../studio/imports.mjs'
import { balanceSpacing } from '../studio/balance.mjs'
import { survey, distance, checkAll, cable } from '../studio/engine.mjs'
import { selectDensity, calculateLayout } from '../studio/planning.mjs'
import { sample } from '../studio/sample.mjs'

function aisle() {
  const p = makePlan('Aisle', 380, 260)
  p.ppm = 10
  p.racks = [{ x: 184, y: 8, w: 12, h: 244, loss: 16, material: 'Dense rack' }]
  p.rooms = [{ id: 'MDF1', x: 70, y: 100 }]
  p.aps = [
    { id: 7, locked: true, room: 'MDF1', via: [{ x: 70, y: 131 }], x: 146, y: 130 },
    { id: 1, x: 234, y: 130 },
  ]
  return p
}
function balance(p) {
  const footprints = new Map()
  const stats = survey(p, 90, footprints)
  return { ...p, aps: balanceSpacing(p, stats, footprints) }
}

function compareCoverage(original, balanced, goal = 1) {
  assert.equal(original.n, balanced.n)
  assert.ok(balanced.cells.every((q, i) => q.count >= Math.min(original.cells[i].count, goal)))
  assert.ok(original.secondary - balanced.secondary <= Math.min(0.07 * original.n, 0.1 * original.secondary))
  assert.ok(balanced.focusCount >= original.focusCount)
}

test('all preview paths default to a modest reduction and let the user compare the original design', () => {
  const p = sample()
  const saved = structuredClone(p)
  const result = structuredClone(calculateLayout(p))
  assert.equal(result.density, 'balanced')
  const standard = selectDensity(result, 'standard')
  assert.equal(standard.density, 'standard')
  const difference = standard.floor.aps.length - result.floor.aps.length
  assert.ok(difference > 0 && difference <= Math.round(0.15 * standard.floor.aps.length))
  compareCoverage(standard.stats, result.stats)
  for (const proposal of [standard, result]) {
    const { floor } = proposal
    validate(floor)
    assert.deepEqual(
      proposal.wires,
      floor.aps.map((a) => cable(floor, a)),
    )
    assert.ok(proposal.wires.every((w) => w.status !== 'over'))
    assert.deepEqual(proposal.issues, checkAll(floor))
    assert.equal(proposal.stats.primary, survey(floor).primary)
    const html = layoutReview(p, { ...proposal, view: 'cabling', extraRooms: [] }, null)
    assert.ok(html.includes('data-act="density:' + proposal.density + '" class="" aria-pressed="true"'))
    assert.match(html, /Closest pair/)
    assert.match(html, /2\+ APs at target/)
    assert.match(html, /Apply layout/)
  }
  assert.deepEqual(selectDensity(standard, 'balanced').floor.aps, result.floor.aps)
  assert.deepEqual(p, saved)
})

test('close mounts on separate aisles can be staggered while preserving a pinned mount and its route', () => {
  const p = aisle()
  const result = balance(p)
  assert.equal(result.aps.length, 2)
  assert.ok(distance(...result.aps) > distance(...p.aps))
  assert.ok(result.aps[1].x > p.racks[0].x + p.racks[0].w)
  assert.deepEqual(result.aps[0], p.aps[0])
  assert.deepEqual(checkAll(result).flat(), [])
  assert.deepEqual(result.aps, balance(p).aps)
  compareCoverage(survey(p), survey(result))
})

test('the preview identifies the barrier and holds its scale when counts straddle 35', () => {
  const floor = aisle()
  const stats = survey(floor)
  const preview = {
    floor,
    stats,
    view: 'coverage',
    issues: checkAll(floor),
    wires: floor.aps.map((a) => cable(floor, a)),
    extraRooms: [],
  }
  assert.match(layoutReview(floor, preview, null), /1 rack row separates AP 07 and AP 01/)
  const mounts = Array.from({ length: 36 }, (_, i) => ({ x: 50 + i * 7, y: 120, id: i + 1 }))
  const choices = { standard: { aps: mounts } }
  const box = (n) =>
    previewDrawing({ ...preview, floor: { ...floor, aps: mounts.slice(0, n) }, choices }).match(
      /viewBox="([^"]+)"/,
    )[1]
  assert.equal(box(36), box(34))
})

test('spacing adjustments respect a tighter site cable limit and all pinned APs', () => {
  const p = aisle()
  const originalLength = cable(p, p.aps[1]).total
  p.cfg.channelLimit = originalLength
  assert.ok(cable(p, { ...p.aps[1], x: 254 }).status === 'over')
  const result = balance(p)
  assert.ok(result.aps.every((a) => cable(result, a).total <= originalLength))
  p.cfg.channelLimit = 100
  p.aps[1].locked = true
  assert.equal(balance(p).aps, p.aps)
})

test('the dual goal protects both signals at each sample, including priority areas', () => {
  const p = sample()
  p.cfg.redundancy = 'dual'
  p.cfg.priority = 'aisles'
  const result = calculateLayout(p)
  const standard = selectDensity(result, 'standard')
  assert.ok(result.stats.focusTotal > 0)
  assert.ok(result.stats.secondary > 0)
  compareCoverage(standard.stats, result.stats, 2)
})

test('both layouts remain discoverable when their placements are identical', () => {
  const p = makePlan('Office', 85, 90)
  p.ppm = 10
  const proposal = calculateLayout(p)
  assert.equal(proposal.floor.aps.length, 1)
  assert.equal(selectDensity(proposal, 'standard').density, 'standard')
  assert.equal(proposal.sameLayout, true)
  const html = layoutReview(p, { ...proposal, view: 'coverage', extraRooms: [] }, null)
  assert.match(html, /density:standard/)
  assert.match(html, /density:balanced/)
  assert.match(html, /Both layouts use the same APs/)
})
