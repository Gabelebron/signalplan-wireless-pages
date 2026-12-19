import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { takeoff } from '../studio/takeoff.mjs'
import { sample } from '../studio/sample.mjs'
import { handoffName, reviewMaps } from '../studio/handoff.mjs'
import { editions, guidePath, verifyGuide, readGuide, summarize } from '../studio/vendor-guide.mjs'
import { compileHandoff, vendorPdf } from '../studio/cabler.mjs'
import { PDFDocument } from '../studio/vendor/pdf-lib.mjs'

function floor(name, rooms, count = 3) {
  const p = sample()
  p.demo = false
  p.image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUocAAAAASUVORK5CYII='
  p.name = 'Team job'
  p.mapName = name
  p.rooms = rooms.map((id, i) => ({ id, x: 320 + i * 240, y: 200 }))
  p.aps = Array.from({length: count}, (_, i) => ({
    x: 55 + 65 * (i % 12), y: 120 + Math.floor(i / 12) * 65, id: i + 1, model: i === 1 ? 'AP-565EX' : 'AP-635',
  }))
  return { ...takeoff(p), project: p.name }
}

test('one marked MDF selects the reduced guide independently of site name and AP count', () => {
  const one = floor('Any name', ['MDF8'])
  const both = floor('Any name', ['MDF8', 'IDF2'])
  const missing = floor('No rooms', [])
  assert.equal(summarize([one]).key, 'mdf')
  for (const maps of [[both], [one,both], [missing], [one,missing], [one,one], [floor('West',['IDF2'])]]) {
    assert.equal(summarize(maps).key, 'standard')
  }
  const result = summarize([one, both, missing])
  assert.deepEqual(result.totals, {'AP-635':6,'AP-565EX':3})
  assert.equal(result.unchecked, 3)
  assert.equal(result.count, 9)
  assert.throws(() => summarize([]))
  assert.throws(() => summarize([{ ...one, rows: [] }]))
})

test('scope starts with the open floor, never includes trash or adjacent projects, and rejects stale versions', () => {
  const plan = { key:'abc', name:'Job', aps:[], mapName:'Labs' }
  const records = [
    { id:'zzz', mapName:'Other job' }, { id:'retired',projectId:'abc',trashed:true },
    { id:'east', projectId:'abc',mapName:'East',aps:3 }, { id:'abc', revision:4,aps:8 },
  ]
  const maps = reviewMaps(plan, 4, records)
  assert.deepEqual(maps.map(m => m.id), ['abc','east'])
  assert.equal(maps[0].aps,0)
  assert.equal(maps[1].name,'East')
  assert.throws(() => reviewMaps(plan, 3, records), /changed/)
  assert.throws(() => reviewMaps(plan, 4, []), /changed/)
  assert.equal(reviewMaps(plan, 0, records).length,1)
})

test('handoff downloads use a clean PDF filename even with long or multilingual job names', () => {
  assert.equal(handoffName('  서울 / Lab: 21*   '), '서울 Lab 21 - Cabling handoff.pdf')
  assert.equal(handoffName('../ '), 'SignalPlan - Cabling handoff.pdf')
  assert.equal(handoffName('x'.repeat(300)), 'x'.repeat(70) + ' - Cabling handoff.pdf')
})

test('guide loading fails closed on a missing or replaced template', async () => {
  assert.notEqual(guidePath('standard'),guidePath('mdf'))
  for (const k of Object.keys(editions)) {
    assert.match(guidePath(k), /^drawings\/guide-[a-f0-9]{64}$/)
    assert.equal(await readGuide(k, async () => null), null)
    await assert.rejects(readGuide(k, async () => btoa('not a guide')), /match/)
    await assert.rejects(verifyGuide(new Uint8Array()), /prepared/)
  }
  await assert.rejects(vendorPdf([floor('East',['MDF1'])], new Uint8Array([1])), /match/)
})

test('private guide is preserved with the overview, numbered field plans and one blank record per applied AP', async () => {
  for (const maps of [[floor('Lab',['MDF1'],1)], [floor('Lab',['MDF1'],21), floor('East',['IDF1'],41)]]) {
    const copy = structuredClone(maps)
    const edition = editions[summarize(maps).key]
    const base = await PDFDocument.create()
    for (let n = 0; n < edition.pages; n++) base.addPage([612,792]).drawText('Original ' + n)
    const bytes = await compileHandoff(maps, await base.save())
    const pdf = await PDFDocument.load(bytes)
    assert.equal(pdf.getPageCount(),edition.pages + maps.reduce((n,d) => n+1+Math.ceil(d.rows.length/20),0))
    assert.equal(pdf.getPage(edition.pages).getWidth(),1224)
    assert.equal(pdf.getPage(edition.pages+1).getWidth(),612)
    assert.match(pdf.getTitle(), /Team job/)
    assert.deepEqual(maps,copy)
  }
})

test('export offers review, Excel and printing while recovery remains available outside the menu', () => {
  const src = readFileSync(new URL('../studio/app.mjs',import.meta.url),'utf8')
  const menu = src.slice(src.indexOf("case 'export':"),src.indexOf("case 'vendorGuides':"))
  assert.deepEqual([...menu.matchAll(/menu\('([a-zA-Z]+)'/g)].map(m=>m[1]),['cablerPdf','materialsXlsx','print'])
  assert.match(src, /Export recovery file/)
  assert.match(src, /case 'csv':[\s\S]*?return csv\(p, s\)/)
  assert.doesNotMatch(menu,/Editable map|Cable schedule|CSV/)
})
