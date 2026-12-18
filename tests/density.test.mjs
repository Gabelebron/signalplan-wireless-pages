import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutReview, previewDrawing } from '../studio/preview.mjs'
import { validate, makePlan } from '../studio/imports.mjs'
import { balanceSpacing } from '../studio/balance.mjs'
import { survey, distance, checkAll, cable } from '../studio/engine.mjs'
import { selectDensity, calculateLayout } from '../studio/planning.mjs'
import { sample } from '../studio/sample.mjs'
import { layoutTools } from '../studio/ui.mjs'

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
  if (goal === 2) {
    assert.ok(balanced.cells.every((q, i) => q.count >= Math.min(original.cells[i].count, 2)))
  } else {
    assert.ok(balanced.primary >= Math.min(original.primary, Math.ceil(0.97 * original.n)))
    assert.ok(original.primary - balanced.primary <= 0.02 * original.n)
    assert.ok(
      original.secondary - balanced.secondary <= Math.min(0.15 * original.n, 0.2 * original.secondary),
    )
    assert.ok(balanced.cells.every((q, i) => q.priority <= 1 || !original.cells[i].count || q.count))
  }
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
  assert.ok(difference > 0 && difference <= Math.round(0.2 * standard.floor.aps.length))
  compareCoverage(standard.stats, result.stats)
  for (const [i, q] of result.stats.cells.entries()) {
    if (standard.stats.cells[i].count && !q.count) assert.ok(q.db >= p.cfg.target - 5)
  }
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
    assert.match(html, /Estimated coverage by layout/)
    const name = proposal.density === 'balanced' ? 'Avantor Standard' : 'Full Coverage'
    assert.ok(html.includes(`<b>${name} · `))
    assert.ok(html.includes(`<span>Avantor Standard</span><strong>${result.floor.aps.length} APs</strong>`))
    assert.ok(html.includes(`<span>Full Coverage</span><strong>${standard.floor.aps.length} APs</strong>`))
    assert.doesNotMatch(html, /\bBalanced\b/)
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

test('Avantor Standard rechecks a lean saved design, respects routes and rejects invalid cable runs', () => {
  const p = sample()
  p.aps = []
  const first = calculateLayout(p)
  assert.ok(first.stats.primary >= first.stats.n * 0.97)
  assert.ok(first.floor.aps.length < first.choices.standard.aps.length)
  const saved = structuredClone(first.floor)
  const ap = saved.aps[0]
  ap.id = 401
  ap.room = cable(saved, ap).room.id
  ap.via = cable(saved, ap).points.slice(1, -1)
  const before = structuredClone(saved)
  const review = calculateLayout(saved)
  assert.equal(review.choices.balanced.aps, saved.aps)
  assert.deepEqual(review.floor.aps, before.aps)
  assert.deepEqual(saved, before)
  assert.equal(review.wires[0].manual, true)
  assert.match(
    layoutReview(saved, { ...review, view: 'coverage', extraRooms: [] }),
    /Keeps your saved AP positions/,
  )
  ap.via = [
    { x: saved.w, y: saved.h },
    { x: 0, y: 0 },
  ]
  assert.equal(cable(saved, ap).status, 'over')
  const rewired = calculateLayout(saved)
  assert.notEqual(rewired.floor.aps, saved.aps)
  assert.ok(rewired.wires.every((w) => w.status !== 'over'))
})

test('a weak saved floor cannot set the AP count for a new calculation', () => {
  const p = sample()
  p.aps = p.aps.slice(0, 2)
  const result = calculateLayout(p)
  assert.ok(result.floor.aps.length > 2)
  assert.ok(result.stats.primary / result.stats.n > 0.97)
  const boundary = makePlan('Limited reach', 1300, 520)
  boundary.ppm = 10
  boundary.cfg.channelLimit = 43
  boundary.rooms = [{ id: 'MDF1', x: 160, y: 230 }]
  const restricted = calculateLayout(boundary)
  const standard = restricted.choices.standard.stats
  assert.ok(standard.primary < standard.n * 0.97)
  assert.ok(restricted.stats.cells.every((q, i) => q.count || !standard.cells[i].count))
})

test('small gaps never replace covered priority cells, even on a mixed floor', () => {
  const p = sample()
  p.aps = []
  const first = calculateLayout(p)
  const gap = first.stats.cells.find((q, i) => !q.count && first.choices.standard.stats.cells[i].count)
  assert.ok(gap)
  p.zones = [{ x: gap.x - 1, y: gap.y - 1, w: 2, h: 2 }]
  p.aps = first.floor.aps
  const result = calculateLayout(p)
  assert.ok(result.choices.standard.stats.focusCount > 0)
  assert.ok(result.stats.focusCount > 0)
  assert.notEqual(result.floor.aps, p.aps)
  compareCoverage(result.choices.standard.stats, result.stats)
})

test('saved layout keys still select the correct named option on the map and in review', () => {
  const p = aisle()
  for (const [key, label] of [
    ['balanced', 'Avantor Standard'],
    ['standard', 'Full Coverage'],
  ]) {
    for (const review of [false, true]) {
      const html = layoutTools({ ...p, layoutDensity: key }, { density: key }, review)
      const action = review ? 'density' : 'layoutMode'
      const button = html.split(`data-act="${action}:${key}"`)[1].split('</button>')[0]
      assert.match(button, /aria-pressed="true"/)
      assert.ok(button.includes(label))
      assert.doesNotMatch(html, /\bBalanced\b/)
    }
  }
})

test('both layouts have short descriptions on the workspace and in review', () => {
  const p = aisle()
  for (const review of [false, true]) {
    const html = layoutTools(p, {}, review)
    for (const name of ['balanced', 'standard']) {
      const id = (review ? 'review' : 'map') + '-' + name + '-hint'
      assert.ok(html.includes('aria-describedby="' + id + '"'))
      assert.ok(html.includes('id="' + id + '" role="tooltip"'))
    }
    assert.match(html, /fewer APs/)
    assert.match(html, /fill more gaps/)
  }
})
