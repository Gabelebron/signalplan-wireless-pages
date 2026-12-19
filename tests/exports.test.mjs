import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../studio/sample.mjs'
import { takeoff, models } from '../studio/takeoff.mjs'
import { cable, equipment, models as hardware } from '../studio/engine.mjs'
import { inFeet } from '../studio/units.mjs'
import { materialsXlsx, quantities } from '../studio/materials.mjs'
import { cablerPdf, positionTags } from '../studio/cabler.mjs'
import { unzipSync, strFromU8 } from '../studio/vendor/fflate.mjs'
import { PDFDocument } from '../studio/vendor/pdf-lib.mjs'

const rows = (...counts) => counts.flatMap((n, i) =>
  Array.from({ length: n }, () => ({ model: models[i] })))
function workbook(data) {
  const files = unzipSync(materialsXlsx(data))
  return [1, 2].map(n => strFromU8(files['xl/worksheets/sheet' + n + '.xml']))
}
const cell = (sheet, ref) => sheet.match(new RegExp('<x:c r="' + ref + '"[^>]*>(.*?)</x:c>'))?.[1]

test('applied equipment, manual routes, crossings and exact engine status survive export in AP order', () => {
  const p = sample()
  p.mapName = 'West'
  p.cfg.gain = 3
  Object.assign(p.aps[0], { model: 'AP-565EX', room: 'IDF1', via: [{ x: 900, y: 530 }] })
  p.aps.reverse()
  const original = structuredClone(p)
  const data = takeoff(p)
  assert.equal(data.title, 'Distribution center · West')
  assert.equal(data.rows[0].room, 'IDF 01')
  assert.equal(data.rows[0].method, 'Traced')
  assert.equal(data.rows[0].model, 'AP-565EX')
  assert.equal(data.rows[0].status, 'over')
  for (const [i, q] of data.rows.entries()) {
    const ap = p.aps.find(a => a.id === i + 1)
    const c = cable(p, ap)
    assert.equal(q.link, inFeet(c.link, 1))
    assert.equal(q.total, inFeet(c.total, 1))
    assert.equal(q.status, c.status)
    assert.equal(q.crossing, c.crossing)
    assert.deepEqual(q.points,c.points.map(({x,y})=>({x,y})))
    assert.equal(q.model, equipment(p, ap).model)
  }
  const [sheet] = workbook(data)
  assert.match(sheet, /Custom gain selected/)
  assert.deepEqual(p, original)
})

test('no fabricated distance or success without scale or a closet, empty layouts cannot issue a report', () => {
  for (const change of [{ ppm: 0 }, { rooms: [] }]) {
    const p = Object.assign(sample(), change)
    const d = takeoff(p)
    assert.ok(d.rows.every(q => q.link === null && q.total === null && q.status === 'unchecked'))
    assert.ok(d.rows.every(q => q.points.length === 0))
    assert.match(cell(workbook(d)[1], 'E5'), /Pending/)
  }
  assert.throws(() => takeoff({ aps: [] }), /Place APs/)
})

test('BOM covers all supported models and never charges EX for indoor mounting packs', () => {
  assert.deepEqual(models, Object.keys(hardware))
  assert.deepEqual(quantities(rows(4, 23, 5)), {
    needed: [4, 23, 5, 32, 92, 27, 5], ordered: [4, 23, 5, 32, 92, 3, 5], spare: 3,
  })
  assert.deepEqual(quantities(rows(0, 0, 1)).ordered, [0, 0, 1, 1, 0, 0, 1])
  assert.equal(quantities(rows(5, 5, 12)).ordered[5], 1)
  assert.equal(quantities(rows(5, 6)).ordered[5], 2)
  assert.throws(() => quantities([{ model: 'unknown' }]))
})

test('Excel uses live register formulas, matching caches, literal project names and printable sheets', () => {
  const data = takeoff(sample())
  data.title = '=1+2 & <x:f>99</x:f> $&'
  data.rows = rows(5,6,2).map((q,i) => ({ ...data.rows[i], ...q }))
  const [bom, list] = workbook(data)
  for (const part of [bom, list]) {
    assert.equal(cell(part, 'A2'), '<x:v>   =1+2 &amp; &lt;x:f&gt;99&lt;/x:f&gt; $&amp;</x:v>')
    assert.match(part, /fitToPage="1"/)
  }
  assert.match(bom, /fitToHeight="1"/)
  assert.match(cell(bom, 'C6'), /COUNTIF\('AP list'.*"AP-634"\).*<x:v>6</)
  assert.match(cell(bom, 'D9'), /<x:v>24</)
  assert.match(cell(bom, 'D10'), /ROUNDUP\(C10\/10,0\).*<x:v>2</)
  assert.match(cell(bom, 'B12'), /<x:v>13</)
  assert.match(cell(bom, 'E12'), /<x:v>9</)
  assert.match(list, /sqref="B5:B17"/)
  assert.match(cell(list,'B17'), /AP-565EX/)
  assert.equal((list.match(/<x:row /g) || []).length, 17)
  data.rows = Array.from({ length: 500 }, (_,i) => ({ ...data.rows[0], id: 'AP-' + (i+1) }))
  assert.match(cell(workbook(data)[1], 'A504'), /AP-500/)
})

test('map keeps labels separated inside the sheet and retains their original anchors', () => {
  const box = { left: 10, right: 800, top: 600, bottom: 10 }
  const items = [12,12,12,27].map(rx => ({ rx, ry: 12, ax: 15, ay: 12 }))
  const tags = positionTags(items, box)
  for (const [i,a] of tags.entries()) {
    assert.equal(a.ax, 15)
    assert.ok(a.x - a.rx >= box.left && a.y - a.ry >= box.bottom)
    for (const b of tags.slice(i+1))
      assert.ok(Math.abs(a.x-b.x) >= a.rx+b.rx || Math.abs(a.y-b.y) >= a.ry+b.ry)
  }
})

test('PDF embeds plan, adds one schedule per 36 drops and handles portrait plans', async () => {
  const data = takeoff(sample())
  data.demo = false
  data.image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUocAAAAASUVORK5CYII='
  for (const n of [1, 36, 37, 73]) {
    data.h = n > 36 ? 1600 : 744
    data.rows = Array.from({length:n}, (_,i) => ({
      ...data.rows[0], id:'AP-' + (i+1), model:models[i%3], x:50+i%12*70, y:60+Math.floor(i/12)*60,
    }))
    const pdf = await PDFDocument.load(await cablerPdf(data))
    assert.equal(pdf.getPageCount(), 1 + Math.ceil(n / 36))
    assert.equal(pdf.getPage(0).getWidth(), n > 36 ? 792 : 1224)
    assert.equal(pdf.getPage(1).getWidth(), 1224)
    assert.match(pdf.getTitle(), /Distribution center/)
  }
})
