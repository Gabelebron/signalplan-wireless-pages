import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { equipment, editEquipment, radio, survey, cable, checkAll, areaColors } from '../studio/engine.mjs'
import { observations } from '../studio/analysis.mjs'
import { calculateLayout, selectDensity, editProposal, prepareLayout } from '../studio/planning.mjs'
import { brief, applyDesign, preferences } from '../studio/preferences.mjs'
import { layoutTools, apInventory, bars, areaSummary } from '../studio/ui.mjs'
import { layoutReview, previewDrawing } from '../studio/preview.mjs'
import { svgContents } from '../studio/map.mjs'
import { hazlocColor, hazlocModel, markerColor } from '../studio/markers.mjs'
import { schedule } from '../studio/storage.mjs'
import { designForm } from '../studio/design.mjs'

function floor() {
  const p = makePlan('Mixed use', 800, 600)
  p.image = 'data:image/jpeg;base64,AAAA'
  p.ppm = 10
  p.aps = [
    { id: 1, x: 130, y: 270 },
    { id: 2, x: 565, y: 245 },
  ]
  p.rooms = [{ id: 'MDF1', x: 240, y: 190 }]
  return p
}

test('AI areas are bounded, separate from priorities, and support offices inside a warehouse', () => {
  const p = floor()
  const warehouse = { kind: 'warehouse', a: { x: 5, y: 5 }, b: { x: 995, y: 990 } }
  const office = { kind: 'office', a: { x: 20, y: 230 }, b: { x: 275, y: 600 } }
  p.suggestions = observations(p, {
    spaces: [warehouse, office, { ...office, kind: 'outside' }, { ...office, b: { x: 1200, y: 300 } }, null],
  }).suggestions
  assert.equal(p.suggestions.spaces.length, 2)
  const plan = prepareLayout(p)
  assert.equal(plan.zones?.length || 0, 0)
  assert.deepEqual(
    plan.aps.map((a) => equipment(plan, a).model),
    ['AP-635', 'AP-634'],
  )
  assert.equal(equipment(plan, plan.aps[1]).gain, 5)
  assert.equal(equipment(plan, plan.aps[0]).gain, 7)
  assert.equal(p.spaces, undefined)
  validate(plan)
  assert.throws(() => validate({ ...plan, spaces: [{ ...plan.spaces[0], kind: 'factory' }] }))
})

test('rack aisles and partitions inform automatic guesses when AI labels are absent', () => {
  const p = floor()
  p.racks = [{ x: 578, y: 185, w: 36, h: 198, material: 'Stocked rack', loss: 9 }]
  assert.equal(equipment(p, p.aps[1]).area, 'warehouse')
  p.walls = [{ a: { x: 570, y: 100 }, b: { x: 570, y: 460 }, material: 'Drywall', loss: 3 }]
  assert.equal(equipment(p, p.aps[1]).area, 'office')
  p.cfg.facility = 'warehouse'
  p.walls.push(
    { a: { x: 520, y: 200 }, b: { x: 570, y: 200 } },
    { a: { x: 520, y: 300 }, b: { x: 570, y: 300 } },
  )
  assert.equal(equipment(p, p.aps[1]).area, 'office')
  assert.equal(equipment(p, p.aps[0]).area, 'warehouse')
})

test('unlabeled stock halls and enclosed side offices differ on a mixed floor without racks', () => {
  const p = floor()
  p.walls = [
    ...[10, 110, 210, 310].map((x) => ({ a: { x, y: 0 }, b: { x, y: 600 } })),
    ...[100, 200, 300, 400].map((y) => ({ a: { x: 10, y }, b: { x: 310, y } })),
  ]
  assert.equal(equipment(p, p.aps[0]).area, 'office')
  assert.equal(equipment(p, p.aps[1]).area, 'warehouse')
  p.cfg.facility = 'office'
  assert.equal(equipment(p, p.aps[1]).area, 'office')
  p.spaces = [{ x: 320, y: 0, w: 480, h: 600, kind: 'warehouse' }]
  assert.equal(equipment(p, p.aps[1]).area, 'warehouse')
})

test('manual area and model edits pin the mount, affect signal and survive validation, defaults and export', () => {
  const p = floor(),
    [a, b] = p.aps
  const original = radio(p).predict(a, b)
  assert.ok(editEquipment(a, 'area', 'warehouse'))
  assert.equal(a.locked, true)
  assert.equal(equipment(p, a).model, 'AP-634')
  assert.ok(Math.abs(original - radio(p).predict(a, b) - 2) < 1e-6)
  validate(JSON.parse(JSON.stringify(p)))
  const s = {
    wires: p.aps.map((a) => cable(p, a)),
    issues: checkAll(p),
    tool: 'select',
    view: 'coverage',
    pending: [],
    showPins: true,
  }
  const rows = schedule(p, s)
  assert.equal(rows[1][1], 'AP-634')
  assert.deepEqual(rows[1].slice(18, 21), ['Warehouse', 5, 'AP-ANT-311 estimate'])
  assert.equal(rows[2][1], 'AP-635')
  const html = apInventory(p, s)
  assert.match(html, /Auto · AP-634/)
  assert.match(html, /AP 01 area/)
  assert.match(html, /AP 01 model/)
  assert.match(html, /AP-ANT-311 estimate/)
  assert.match(html, /MDF/)
  const svg = svgContents(p, s, 1)
  for (const col of Object.values(areaColors)) assert.ok(svg.includes(col))
  editEquipment(a, 'model', 'AP-635')
  assert.equal(radio(p).predict(a, b), original)
  assert.equal(editEquipment(a, 'model', 'not-real'), false)
  assert.equal(editEquipment(a, 'area', 'store'), false)
  assert.equal(editEquipment(a, 'x', 17), false)
  editEquipment(a, 'model', '')
  p.cfg.gain = 3
  assert.equal(equipment(p, a).gain, 3)
  assert.equal(equipment(p, b).gain, 7)
  applyDesign(p, { ...preferences(p.cfg), byArea: false }, '')
  assert.equal(equipment(p, a).model, 'AP-635')
  applyDesign(p, { ...preferences(p.cfg), byArea: true }, '')
  assert.equal(equipment(p, a).model, 'AP-634')
  editEquipment(a, 'area', '')
  assert.equal(equipment(p, a).model, 'AP-635')
  assert.throws(() => validate({ ...p, aps: [{ ...a, model: 'bad' }] }))
})

test('HazLoc is an explicit model and keeps the area, height, room, route and other APs through save and replan', () => {
  const p = floor()
  p.spaces = [{ x: 0, y: 0, w: p.w, h: p.h, kind: 'warehouse' }]
  p.cfg.heights = { office: 3, warehouse: 9.144, rack: 'auto', extra: 0 }
  const [a, b] = p.aps
  a.room = 'MDF1'
  a.via = [{ x: 130, y: 190 }]
  const original = structuredClone(p)
  const wire = cable(p, a)
  assert.ok(p.aps.every(t => equipment(p, t).model === 'AP-634'))
  assert.ok(editEquipment(a, 'model', hazlocModel))
  const hw = equipment(p, a)
  assert.equal(hw.model, 'AP-565EX')
  assert.equal(hw.area, 'warehouse')
  assert.equal(hw.height, 9.144)
  assert.equal(hw.gain, 5.4)
  assert.equal(a.locked, true)
  assert.deepEqual(cable(p, a), wire)
  assert.deepEqual(b, original.aps[1])
  assert.deepEqual(p.cfg, original.cfg)
  assert.equal(markerColor(hw), hazlocColor)
  assert.ok(!Object.values(areaColors).includes(hazlocColor))
  const summary = areaSummary(p)
  assert.match(summary, /Warehouse <b>1<\/b>/)
  assert.match(summary, /HazLoc <b>1<\/b>/)
  assert.match(designForm(p), /HazLoc · AP-565EX/)
  const saved = validate(JSON.parse(JSON.stringify(p)))
  assert.deepEqual(saved.aps, p.aps)
  const result = calculateLayout(saved)
  for (const layout of Object.values(result.choices)) {
    assert.deepEqual(layout.aps.filter(ap => equipment(p, ap).model === hazlocModel), [a])
  }
  editEquipment(a, 'model', '')
  assert.equal(equipment(p, a).model, 'AP-634')
  assert.doesNotMatch(areaSummary(p), /HazLoc/)
})

test('clickable preview APs support a HazLoc override, recheck both grids and leave the original untouched', () => {
  const p = floor()
  p.aps[0].locked = true
  const original = structuredClone(p)
  const preview = calculateLayout(p)
  const i = preview.floor.aps.findIndex(a => a.id === 1)
  const edited = editProposal(preview, i, 'model', hazlocModel)
  assert.deepEqual(p, original)
  assert.equal(preview.floor.aps[i].model, undefined)
  assert.deepEqual(edited.floor.aps.map(a => [a.x, a.y]), preview.floor.aps.map(a => [a.x, a.y]))
  for (const mode of ['balanced', 'standard']) {
    const choice = selectDensity(edited, mode)
    assert.equal(choice.floor.aps.find(a => a.id === 1).model, hazlocModel)
    assert.equal(choice.stats.primary, survey(choice.floor).primary)
    const fine = survey(choice.floor, 180)
    assert.deepEqual(choice.fine, { checked: fine.primary, samples: fine.n })
    const state = { ...choice, view: 'coverage', extraRooms: [] }
    assert.match(layoutReview(p, state), /fine grid/)
    assert.match(previewDrawing(state), /data-review-ap="\d+" aria-label="AP 01 · HazLoc AP-565EX"/)
    assert.doesNotMatch(previewDrawing({ ...state, marking: 'IDF' }), /data-review-ap=/)
    assert.match(apInventory(choice.floor, state, true), /value="AP-565EX" selected>HazLoc · AP-565EX/)
  }
})

test('the area policy and antenna estimate are explicit in preferences and the AI brief', () => {
  const p = floor()
  assert.match(brief(p).model, /Office AP-635/)
  assert.equal(brief(p).externalGainDbi, 5)
  assert.match(designForm(p), /AP-ANT-311/)
  assert.match(designForm(p), /id="pref-model"[^>]*><option value="auto" selected/)
  p.cfg.model = 'AP-634'
  assert.ok(p.aps.every((a) => equipment(p, a).assumed))
  assert.equal(brief(p).externalGainDbi, 5)
  assert.doesNotMatch(designForm(p), /id="pref-model"[^>]*><option value="auto" selected/)
  p.cfg.model = 'AP-565EX'
  assert.equal(equipment(p, p.aps[1]).model, 'AP-565EX')
})

test('the main and preview toolbars persist through marking, equal layouts, list edits and scale checks', () => {
  const p = floor()
  p.aps[0].locked = true
  const before = structuredClone(p)
  const preview = calculateLayout(p)
  const i = preview.floor.aps.findIndex((a) => a.id === 1)
  const saved = structuredClone(preview.floor.aps)
  const edited = editProposal(preview, i, 'area', 'warehouse')
  assert.deepEqual(
    edited.floor.aps.map((a) => [a.x, a.y]),
    saved.map((a) => [a.x, a.y]),
  )
  assert.equal(edited.floor.aps[i].area, 'warehouse')
  assert.equal(edited.stats.primary, survey(edited.floor).primary)
  assert.equal(selectDensity(edited, 'standard').floor.aps.find((a) => a.id === 1).area, 'warehouse')
  assert.deepEqual(preview.floor.aps, saved)
  const html = layoutReview(
    p,
    { ...edited, view: 'coverage', sameLayout: true, extraRooms: [], marking: 'IDF', listOpen: true },
    null,
  )
  const main = bars(p, { tool: 'IDF', zoom: 1, view: 'drawing' }).layoutBar
  const empty = layoutTools({ ...p, ppm: 0, aps: [] }, {})
  for (const str of [html, main, empty])
    for (const label of [
      'Avantor Standard',
      'Full Coverage',
      '1 AP',
      '2 APs',
      'Add MDF',
      'Add IDF',
      'AP list',
    ])
      assert.ok(str.includes(label), label)
  // Keep the toolbar inside each side panel, outside the scrolling details.
  const shell = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.match(shell, /<aside id="panel"[^>]*>\s*<nav id="layoutBar"[^>]*><\/nav>\s*<div id="panelContent">/)
  assert.match(html, /<div class="previewSide">\s*<div class="layoutStrip">[\s\S]*?<div class="previewInfo">/)
  assert.equal(html.match(/class="layoutStrip"/g)?.length, 1)
  assert.match(html, /previewRoomStop/)
  assert.match(html, /data-ap-field="model"/)
  assert.match(empty, /disabled title="Confirm a distance/)
  assert.deepEqual(p, before)
})
