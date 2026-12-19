import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan } from '../studio/imports.mjs'
import { survey, checkAll, cable, equipment, percent, optimize } from '../studio/engine.mjs'
import { calculateLayout, selectDensity, editProposal } from '../studio/planning.mjs'
import { layoutReview } from '../studio/preview.mjs'
import { fromFeet, inFeet } from '../studio/units.mjs'

function verify(p) {
  const before = structuredClone(p)
  const result = structuredClone(calculateLayout(p))
  const { counts, choices: { balanced, standard } } = result
  assert.equal(counts.find((row) => !row.reason).count, balanced.aps.length)
  for (let offset = 1; offset <= 2; offset++) {
    const count = balanced.aps.length - offset
    if (count < Math.max(1, p.aps.filter((a) => a.locked).length)) break
    assert.ok(counts.find((r) => r.count === count)?.reason, 'missing check below final recommendation')
  }
  assert.equal(counts.at(-1).count, standard.aps.length)
  assert.ok(counts.every((r, i) => i === 0 || counts[i - 1].count < r.count))
  for (const choice of [balanced, standard]) {
    const plan = { ...p, aps: choice.aps }
    const expected = survey(plan)
    const row = counts.find((r) => r.count === choice.aps.length)
    const fine = survey(plan, 180)
    assert.equal(row.samples, fine.n)
    assert.equal(row.checked, fine.primary)
    assert.equal(row.reason, '')
    for (const field of ['n', 'primary', 'secondary', 'focusCount', 'focusTotal']) {
      assert.equal(row[field], expected[field])
      assert.equal(choice.stats[field], expected[field])
    }
    assert.equal(new Set(plan.aps.map((a) => a.id)).size, plan.aps.length)
    assert.deepEqual(plan.aps.filter((a) => a.locked), p.aps.filter((a) => a.locked))
    assert.deepEqual(checkAll(plan).flat(), [])
    assert.ok(plan.aps.every((a) => cable(plan, a)?.status !== 'over'))
  }
  const full = standard.stats
  const lean = balanced.stats
  assert.ok(counts.find(r => r.count === balanced.aps.length).checked >=
    Math.min(counts.at(-1).checked, Math.ceil(counts.at(-1).samples * 0.97)))
  assert.ok(lean.primary >= Math.min(full.primary, Math.ceil(full.n * 0.97)))
  assert.ok(full.primary - lean.primary <= full.n * Math.min(0.02, 0.005 * (standard.aps.length - balanced.aps.length)))
  assert.ok(full.secondary - lean.secondary <= Math.min(0.15 * full.n, 0.2 * full.secondary))
  for (const [i, q] of lean.cells.entries()) {
    const reference = full.cells[i]
    if (p.cfg.redundancy === 'dual') assert.ok(q.count >= Math.min(2, reference.count))
    if (reference.count && !q.count) {
      assert.ok(full.primary >= 0.97 * full.n)
      assert.equal(q.priority, 1)
      assert.ok(q.db >= p.cfg.target - 5)
    }
  }
  assert.deepEqual(p, before)
  assert.ok(!Object.hasOwn(result.floor, 'counts'))
  assert.deepEqual(selectDensity(result, 'balanced').floor.aps, balanced.aps)
  assert.deepEqual(selectDensity(result, 'standard').floor.aps, standard.aps)
  return result
}

test('an open office can save more than 20% when overlap and primary coverage permit it', () => {
  const p = makePlan('Office', 520, 370)
  p.ppm = 10
  p.cfg.spacing = 15
  const r = verify(p)
  assert.ok(r.floor.aps.length < 0.8 * r.choices.standard.aps.length)
  const lower = r.counts.find((t) => t.count === r.floor.aps.length - 1)
  assert.equal(lower.reason, 'Overlap')
  assert.ok(lower.primary >= 0.97 * lower.n)
  assert.ok(lower.secondary < r.minSecondary)
  const html = layoutReview(p, { ...r, view: 'coverage', extraRooms: [] })
  assert.match(html, /Compare AP counts/)
  assert.match(html, /Estimated coverage by AP count/)
  assert.ok(html.includes(percent(r.minSecondary, lower.n) + ' overlap'))
  assert.match(html, />Overlap</)
  const changed = editProposal(r, 0, 'model', 'AP-634')
  assert.ok(!changed.counts)
  assert.doesNotMatch(layoutReview(p, { ...changed, view: 'coverage', extraRooms: [] }), /Compare AP counts/)
  const full = selectDensity(r, 'standard')
  const unique = full.floor.aps.findIndex(a => !r.floor.aps.some(b => a.x === b.x && a.y === b.y))
  assert.ok(unique >= 0)
  const hazloc = editProposal(full, unique, 'model', 'AP-565EX')
  const unaffected = selectDensity(hazloc, 'balanced')
  assert.deepEqual(unaffected.floor.aps, r.floor.aps)
  assert.equal(unaffected.fine.checked, survey(r.floor, 180).primary)
  assert.equal(hazloc.fine.checked, survey(hazloc.floor, 180).primary)
  const comparison = layoutReview(p, { ...unaffected, view: 'coverage', extraRooms: [] })
  assert.equal(comparison.match(/fine grid/g).length, 2)
  assert.match(comparison, /absent from this layout/)
})

function warehouse() {
  const p = makePlan('Warehouse', 540, 410)
  p.ppm = 10
  p.cfg.heights = { warehouse: 'auto', rack: fromFeet(24), office: fromFeet(10), extra: 0 }
  p.cfg.facility = 'warehouse'
  p.cfg.priority = 'zones'
  p.rooms = [{ id: 'MDF1', x: 45, y: 75 }]
  p.aps = [{ id: 4, x: 66, y: 145, locked: true, room: 'MDF1', via: [{ x: 45, y: 145 }] }]
  p.walls = [{ a: { x: 0, y: 310 }, b: { x: 155, y: 310 }, loss: 10 }]
  p.zones = [{ x: 409, y: 15, w: 105, h: 360 }]
  p.omit = [{ x: 110, y: 140, w: 285, h: 44, mountOnly: true }, { x: 0, y: 365, w: 100, h: 45 }]
  for (const x of [120, 180, 240, 300, 360]) {
    for (const y of [40, 198]) p.racks.push({ x, y, w: 20, h: 95, loss: 9 })
  }
  return p
}

test('stocked racks, priorities, exclusions, pin and route stay fixed across repeat trials', () => {
  const p = warehouse()
  const r = verify(p)
  assert.ok(r.stats.focusTotal > 0)
  assert.ok(r.floor.aps.every((a) => inFeet(equipment(p, a).height) === 27))
  assert.ok(r.wires.some((w) => w.manual))
  const repeat = calculateLayout(p)
  assert.deepEqual(r.floor.aps, repeat.floor.aps)
  assert.deepEqual(r.counts, repeat.counts)
})

test('dual coverage protects each qualifying sample with tall rack rows', () => {
  const p = warehouse()
  p.cfg.redundancy = 'dual'
  p.layoutDensity = 'standard'
  const r = verify(p)
  assert.equal(r.density, 'standard')
  assert.ok(r.stats.secondary > 0)
  assert.ok(r.counts.some((t) => t.reason === 'Dual goal'))
})

test('insufficient cable reach is disclosed and cannot justify new gaps', () => {
  const p = makePlan('Annex', 1060, 390)
  p.ppm = 10
  p.rooms = [{ id: 'MDF1', x: 120, y: 180 }]
  p.cfg.channelLimit = 38
  const r = verify(p)
  assert.ok(r.stats.primary < 0.97 * r.stats.n)
  assert.match(layoutReview(p, { ...r, view: 'coverage', extraRooms: [] }), /Full Coverage is below 97%/)
})

test('cross-aisles between banks of short stocked racks recover on both grids before trimming', () => {
  const p = makePlan('Picking', 900, 520)
  p.ppm = 10
  p.cfg.heights = { warehouse: fromFeet(30), office: fromFeet(10), rack: 'auto', extra: 0 }
  p.spaces = [{ x: 0, y: 0, w: p.w, h: p.h, kind: 'warehouse' }]
  for (let i = 0; i < 10; i++) for (const x of [83, 235])
    p.racks.push({ x, y: 83 + 25 * i, w: 128, h: 16, material: 'Stocked rack', loss: 9 })
  const seed = { ...p, aps: optimize(p).aps }
  const initial = survey(seed)
  assert.ok(initial.primary < initial.n * 0.97)
  const result = verify(p)
  assert.ok(result.floor.aps.length < seed.aps.length)
  const best = result.counts.find(r => !r.reason)
  assert.ok(best.primary >= Math.ceil(0.97 * initial.n))
  assert.ok(best.checked >= Math.ceil(0.97 * best.samples))
  assert.equal(initial.n, best.n)
  assert.deepEqual(result.floor.racks, p.racks)
  assert.equal(result.floor.cfg.heights.warehouse, fromFeet(30))
  assert.ok(result.counts.some(r => r.reason === 'Fine grid' && r.primary >= 0.97 * r.n))
  const html = layoutReview(p, { ...result, view: 'coverage', extraRooms: [] })
  assert.match(html, /fine grid/)
  assert.match(html, /overlap/)
})

test('equal primary coverage explains the overlap delta and flags a fine-grid near miss', () => {
  const p = makePlan('Small room', 90, 80)
  p.ppm = 10
  const layout = calculateLayout(p)
  const stats = { ...layout.stats, primary: 980, secondary: 520, n: 1000 }
  const full = { ...stats, secondary: 610 }
  const choices = {
    balanced: { aps: [{}], stats },
    standard: { aps: [{}, {}], stats: full },
  }
  const counts = [stats, full].map((s, i) => ({ ...s, count: i + 1, samples: 10000, checked: 9699 }))
  const html = layoutReview(p, { ...layout, choices, counts, view: 'coverage', extraRooms: [] })
  assert.match(html, /no change/)
  assert.match(html, /\+9\.0 pp/)
  assert.match(html, /&lt;97% fine grid/)
  assert.match(html, /fine grid falls short/)
})
