import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan } from '../studio/imports.mjs'
import { cable, checkAll, draftCable, runLengths } from '../studio/engine.mjs'
import { fromFeet, ft } from '../studio/units.mjs'
import { colors, fitBox, svgContents } from '../studio/map.mjs'
import { apInventory, bars, cableSummary, panel, sizeText } from '../studio/ui.mjs'
import { previewDrawing } from '../studio/preview.mjs'
import { report, schedule } from '../studio/storage.mjs'
import { hazlocColor } from '../studio/markers.mjs'

function floor() {
  const p = makePlan('Cable test', 1200, 600)
  p.ppm = 10
  p.source = 'Manual reference'
  p.cfg.rise = fromFeet(27)
  p.rooms = [{ id: 'MDF1', x: 100, y: 100 }]
  p.aps = [{ id: 15, x: 100 + fromFeet(245.94) * p.ppm, y: 100 }]
  return p
}
function state(p) {
  return {
    tool: 'select', view: 'cabling', showPins: true, zoom: 1, pending: [],
    wires: p.aps.map((a) => cable(p, a)), issues: checkAll(p),
    selection: p.aps.length ? { kind: 'aps', index: 0 } : null,
  }
}

test('both exact limits pass and either breach fails, including shorter site limits', () => {
  const c = { rise: 2, slack: 3, cords: 10 }
  for (const [m, cfg, link, channel] of [
    [85, c, false, false],
    [85 + 1e-12, c, false, false],
    [85.00001, c, true, true],
    [85.00001, { ...c, cords: 1 }, true, false],
    [65, { ...c, channelLimit: 80 }, false, false],
    [65.00001, { ...c, channelLimit: 80 }, false, true],
  ]) {
    const w = runLengths(m, cfg)
    assert.equal(w.linkOver, link)
    assert.equal(w.channelOver, channel)
    assert.equal(w.status, link || channel ? 'over' : 'ok')
    if (w.status === 'ok') assert.equal(w.remaining, 0)
  }
})

test('a passing 287.8 ft channel stays green even with only 12.5 ft spare on the link', () => {
  const p = floor(), s = state(p)
  const w = s.wires[0]
  assert.deepEqual([w.link, w.total, w.remaining].map(ft), ['282.8 ft', '287.8 ft', '12.5 ft'])
  assert.deepEqual(colors, { ok: '#128337', over: '#d12032' })
  const legend = bars(p, s).legend
  assert.equal(legend.match(/class="dot /g).length, 2)
  assert.match(legend, /Within limits.*Over limit/)
  for (const view of ['coverage', 'cabling', 'drawing']) {
    const svg = svgContents(p, { ...s, view }, 1)
    assert.match(svg, /<polyline [^>]*stroke="#128337"[^>]*class="traced"/)
    if (view === 'cabling') assert.match(svg, /class="pin"><circle [^>]*fill="#128337"/)
  }
  assert.match(panel(p, s), /Within limits · 12\.5 ft spare/)
  assert.match(apInventory(p, s), /class="ok">MDF 01 · 287\.8 ft/)
  assert.match(cableSummary(p, s), /All runs within limits/)
  assert.equal(schedule(p, s)[1][15], 'ok')
})

test('failed runs are red and identify the binding check, missing runs get no result', () => {
  const p = floor()
  p.cfg.channelLimit = fromFeet(280)
  const s = state(p)
  assert.match(panel(p, s), /Full channel over limit\. Shorten the run by 7\.8 ft/)
  assert.match(svgContents(p, s, 1), /stroke="#d12032"[^>]*class="traced"/)
  assert.match(cableSummary(p, s), /1 over limit/)
  assert.equal(schedule(p, s)[1][15], 'over')
  delete p.cfg.channelLimit
  p.aps[0].x = 100 + (90.001 - p.cfg.rise - p.cfg.slack) * p.ppm
  assert.match(panel(p, state(p)), /Permanent link over limit\. Shorten the run by 0\.1 ft/)
  p.rooms = []
  const missing = state(p)
  assert.doesNotMatch(svgContents(p, missing, 1), /<polyline|Within limits|Over limit/)
  assert.doesNotMatch(cableSummary(p, missing), /within limits|over limit/)
  assert.equal(schedule(p, missing)[1][15], 'Unchecked')
})

test('draft and finished routes include the final segment and share the same color', () => {
  const p = floor()
  const before = structuredClone(p)
  const s = { ...state(p), selection: null, tool: 'route', routeIndex: 0, pending: [p.rooms[0]] }
  assert.equal(draftCable(p, s).status, 'ok')
  s.pending.push({ x: 100, y: 160 })
  const w = draftCable(p, s)
  assert.equal(w.status, 'over')
  assert.equal(w.total, cable(p, { ...p.aps[0], room: 'MDF1', via: s.pending.slice(1) }).total)
  assert.match(panel(p, s), /Permanent link over limit/)
  assert.match(svgContents(p, s, 1), /id="rubber"[^>]*stroke="#d12032"/)
  s.pending.push({ x: 100, y: 240 })
  assert.match(panel(p, s), /Both cable limits exceeded/)
  assert.deepEqual(p, before)
})

test('all four dimensions use the coverage bounds and update with zoom, scale and boundary edits', () => {
  const p = makePlan('L floor', 900, 700)
  p.outline = [[20, 30], [324.8, 30], [324.8, 80], [110, 80], [110, 182.4], [20, 182.4]]
    .map(([x, y]) => ({ x, y }))
  const s = state(p)
  assert.doesNotMatch(svgContents(p, s, 1), /data-dimension/)
  p.ppm = 10
  p.source = 'Confirmed distance'
  const before = structuredClone(p)
  assert.equal(sizeText(p), '100 × 50 ft')
  for (const view of ['coverage', 'cabling', 'drawing']) {
    for (const svg of [svgContents(p, { ...s, view }, 0.5), svgContents(p, { ...s, view }, 2),
      previewDrawing({ ...s, floor: p, view })]) {
      assert.equal(svg.match(/data-dimension="width"/g).length, 2)
      assert.equal(svg.match(/data-dimension="depth"/g).length, 2)
      assert.equal(svg.match(/>100\.0 ft<\/text>/g).length, 2)
      assert.equal(svg.match(/>50\.0 ft<\/text>/g).length, 2)
      assert.match(svg, /pointer-events="none" role="img" aria-label="Overall width 100\.0 ft, depth 50\.0 ft"/)
      assert.match(svg, /data-dimension="width" transform="translate\(20 182\.4\)/)
      assert.match(svg, /data-dimension="depth" transform="translate\(324\.8 182\.4\)/)
    }
  }
  assert.deepEqual(p, before)
  p.ppm = 20
  p.source = 'NTS estimate'
  assert.match(svgContents(p, s, 1), /Overall width ≈ 50\.0 ft, depth ≈ 25\.0 ft/)
  p.source = 'Confirmed distance'
  p.suggestions = { boundary: p.outline.slice(0, 4) }
  assert.match(svgContents(p, s, 1), /Overall width ≈ 50\.0 ft, depth ≈ 8\.2 ft/)
})

test('fit reserves room for labels on phone and desktop, including a full-sheet boundary', () => {
  for (const [width, height] of [[390, 280], [390, 350], [1220, 820]]) {
    const p = floor()
    const stage = { getBoundingClientRect: () => ({ width, height }) }
    const f = fitBox(p, stage, 1, { x: 0, y: 0 })
    const pad = f.compact ? 29 : 40
    const margins = [-f.x, f.x + f.w - p.w, -f.y, f.y + f.h - p.h].map((m) => m / f.unit - pad)
    const controls = width < 660 ? [12, 12, 55, 89] : [78, 32, 64, 87]
    margins.forEach((m, i) => assert.ok(m >= controls[i] - 1e-7))
  }
})

test('HazLoc markers stay distinct in the workspace, cable view, schedule and printed maps', () => {
  const p = floor()
  p.aps[0].model = 'AP-565EX'
  p.aps.push({ id: 16, x: 1100, y: 400, model: 'AP-565EX' }, { id: 17, x: 180, y: 190 })
  const s = state(p)
  for (const view of ['drawing', 'coverage']) {
    const svg = svgContents(p, { ...s, view }, 1)
    assert.ok(svg.includes('class="pin"><polygon'))
    assert.ok(svg.includes('fill="' + hazlocColor + '"'))
    assert.match(svg, /HazLoc · AP-565EX/)
  }
  const wired = svgContents(p, s, 1)
  assert.equal(wired.split('stroke="' + hazlocColor + '"').length - 1, 2)
  for (const color of Object.values(colors)) assert.ok(wired.match(new RegExp('<polygon [^>]*fill="' + color + '"')))
  assert.match(panel(p, s), /Hazardous location · AP-565EX/)
  const [header, first, second, other] = schedule(p, s)
  assert.equal(first[1], 'AP-565EX')
  assert.deepEqual([first, second, other].map(r => r[header.indexOf('HazLoc model')]), ['Yes', 'Yes', ''])
  const paper = {}
  globalThis.document = { getElementById: () => paper }
  globalThis.window = { print() {} }
  try {
    report(p, s)
    assert.match(paper.innerHTML, /2 × HazLoc · AP-565EX/)
    assert.match(paper.innerHTML, /Orange hexagons/)
    assert.equal(paper.innerHTML.match(/<br>HazLoc<\/td>/g).length, 2)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})

test('print shows dimensions on both maps and binary status on the cable map and schedule', () => {
  const p = floor()
  p.aps.push({ id: 16, x: 1100, y: 400 })
  const paper = {}
  globalThis.document = { getElementById: (id) => id === 'paper' && paper }
  globalThis.window = { print() {} }
  try {
    report(p, state(p))
    const html = paper.innerHTML
    assert.equal(html.match(/data-dimension=/g).length, 8)
    assert.match(html, /Green runs pass both cable limits\. Red runs exceed at least one limit/)
    assert.match(html, /<td class="ok">Pass<\/td>/)
    assert.match(html, /<td class="over">Over<\/td>/)
    assert.doesNotMatch(html, /amber|near limit|16\.4 ft to spare/i)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})
