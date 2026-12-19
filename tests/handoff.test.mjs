import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { takeoff } from '../studio/takeoff.mjs'
import { sample } from '../studio/sample.mjs'
import { handoffName, reviewMaps, writeHandoff } from '../studio/handoff.mjs'
import { editions, guidePath, verifyGuide, readGuide, summarize, routesFor, handoffPages, cablingSheets } from '../studio/vendor-guide.mjs'
import { cable } from '../studio/engine.mjs'
import { svgContents } from '../studio/map.mjs'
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
  const suffix = ' - Avantor cabling standards and maps - 23 pages.pdf'
  assert.equal(handoffName('  서울 / Lab: 21*   ',23), '서울 Lab 21' + suffix)
  assert.equal(handoffName('../ ',23), 'SignalPlan' + suffix)
  assert.equal(handoffName('x'.repeat(300),23), 'x'.repeat(60) + suffix)
})

test('Save full PDF checks for incomplete writes and aborts when the selection changes', async () => {
  const report = new Blob(['approved guide','full map','routes','records'])
  let wrote, aborted, closed
  const handle = {
    createWritable: async () => ({
      write: async f => { wrote = f },
      abort: async () => { aborted = true },
      close: async () => { closed = true },
    }),
    getFile: async () => ({name:'complete.pdf',size:wrote.size}),
  }
  assert.equal(await writeHandoff(handle, report, () => {}),'complete.pdf')
  assert.equal(wrote,report)
  assert.equal(closed,true)
  handle.getFile = async () => ({size:2})
  await assert.rejects(writeHandoff(handle, report, () => {}),/Incomplete/)
  let checks = 0
  closed = false
  await assert.rejects(writeHandoff(handle, report, () => {
    if (++checks === 2) throw Error('stale')
  }),/stale/)
  assert.equal(aborted,true)
  assert.equal(closed,false)
})

test('route sheets group by room and paginate every assigned AP exactly once without editing the job', () => {
  const d = floor('Any warehouse',['IDF2','MDF1','IDF1'],71)
  const before = structuredClone(d)
  const sheets = routesFor(d)
  assert.equal(sheets[0].room,'MDF 01')
  assert.ok(sheets.length >= 5)
  assert.deepEqual(sheets.flatMap(s=>s.runs.map(q=>q.id)).sort(),d.rows.map(q=>q.id).sort())
  for (const s of sheets) {
    assert.ok(s.runs.length && s.runs.length <= 16)
    assert.ok(s.runs.every(q => q.room === s.room))
  }
  assert.deepEqual(d,before)
})

test('a single MDF shows standards first, a clean plan, suggested paths and AP records in one PDF', () => {
  const d = floor('Any floor',['MDF1'],15)
  const pages = handoffPages([d])
  assert.equal(pages.length,24)
  assert.equal(pages[0].name,'Avantor cabling standards')
  assert.deepEqual(pages.slice(18).map(p=>p.kind),['overview','history','plan','cabling','routes','record'])
  assert.match(pages[21].name,/All paths/)
  assert.match(pages[22].name,/MDF 01/)
  assert.ok(pages.every(p=>!p.name.includes('IDF')))
  const missing = floor('Unmarked',[])
  assert.deepEqual(routesFor(missing),[])
  assert.equal(handoffPages([missing]).length,25)
  assert.equal(handoffPages([missing]).filter(p=>p.kind==='routes').length,0)
  assert.equal(handoffPages([missing]).filter(p=>p.kind==='cabling').length,0)
})

test('all paths use the same unselected Cabling view as the editor, including traced detours and dimensions', () => {
  const p = sample()
  p.omit = [{ x:80,y:100,w:35,h:33 }]
  Object.assign(p.aps[0],{ model:'AP-565EX', room:'IDF1', via:[{x:1150,y:730},{x:750,y:44}] })
  p.aps.reverse()
  const original = structuredClone(p)
  const d = takeoff(p)
  const {x,y,width,height,unit,svg} = d.cabling
  const wires = p.aps.map(ap=>cable(p,ap))
  const state = {view:'cabling',tool:'pan',selection:null,pending:[],wires,dimensionUnit:unit,overlayOnly:true}
  assert.ok(svg.includes(svgContents(p,state,unit*0.86,true)))
  assert.ok(x <= 60 && y <= 44 && x+width*unit >= 1150 && y+height*unit >= 730)
  assert.equal((svg.match(/<polyline /g)||[]).length,2*p.aps.length)
  assert.match(svg,/1150,730 750,44/)
  assert.match(svg,/data-dimension="width"/)
  assert.match(svg,/AP 01 · HazLoc/)
  assert.match(svg,/>MDF 01<\/text>/)
  assert.match(svg,/stroke="#d12032"/)
  assert.match(svg,/stroke="#128337"/)
  assert.match(svg,/stroke-dasharray=/)
  assert.equal(d.rows[0].id,'AP-01')
  assert.equal(d.rows[0].method,'Traced')
  assert.equal(d.rows[0].room,'IDF 01')
  assert.equal(d.rows[0].status,'over')
  assert.equal(takeoff(p,{cablingView:false}).cabling,undefined)
  assert.deepEqual(p,original)
})

test('print-only room leaders keep close APs readable without shifting either cable endpoint', () => {
  const p = sample()
  p.aps = [{ id: 1, x: 530, y: 250, room: 'MDF1' }, { id: 2, x: 750, y: 400, room: 'IDF1' }]
  p.rooms = [{ id: 'MDF1', x: 520, y: 250 }, { id: 'IDF1', x: 750, y: 415 }]
  const original = structuredClone(p)
  const {cabling:{svg}, rows} = takeoff(p)
  assert.equal((svg.match(/class="room-leader"/g)||[]).length,2)
  for (const [i,r] of p.rooms.entries()) {
    const ap = p.aps[i]
    assert.ok(svg.includes('cx="' + r.x + '" cy="' + r.y + '"'))
    assert.ok(svg.includes('translate(' + ap.x + ' ' + ap.y + ') scale('))
    const tag = rows[i].room
    const match = new RegExp('translate\\(([-.0-9]+) ([-.0-9]+)\\) scale\\(([.0-9]+)\\)"\\s+aria-label="' + tag + '"').exec(svg)
    assert.ok(match)
    assert.ok(Math.hypot(+match[1]-ap.x, +match[2]-ap.y) >= 32 * +match[3])
    assert.deepEqual(rows[i].points[0], {x:r.x,y:r.y})
    assert.deepEqual(rows[i].points.at(-1), {x:ap.x,y:ap.y})
  }
  const live = svgContents(p,{view:'cabling',tool:'pan',pending:[],wires:p.aps.map(a=>cable(p,a))},1)
  assert.doesNotMatch(live,/room-leader/)
  assert.deepEqual(p,original)
})

test('all rooms share one map and the legend never drops or repeats an AP across pages', () => {
  for (const n of [1,15,35,40,41,80,81,500]) {
    const d = floor('Warehouse',['IDF1','MDF1','IDF2'],n)
    const sheets = cablingSheets(d)
    assert.equal(sheets.length,Math.ceil(n/40))
    assert.deepEqual(sheets.flatMap(s=>s.rows),d.rows)
    assert.ok(sheets.every(s=>s.rows.length <= 40))
    assert.ok(sheets.at(-1).rows.length-sheets[0].rows.length<=1)
    assert.equal(handoffPages([d]).filter(p=>p.kind==='cabling').length,sheets.length)
    assert.equal((d.cabling.svg.match(/<polyline /g)||[]).length,2*n)
  }
  const p = sample()
  p.ppm = 0
  assert.deepEqual(cablingSheets(takeoff(p)),[])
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
    let overlays = 0
    const bytes = await compileHandoff(maps, await base.save(), null, svg => {
      assert.equal(svg,maps[overlays++].cabling.svg)
      return maps[0].image
    })
    assert.equal(overlays,maps.length)
    const pdf = await PDFDocument.load(bytes)
    const index = handoffPages(maps)
    assert.equal(pdf.getPageCount(),index.length)
    for (const [n,page] of index.entries())
      assert.equal(pdf.getPage(n).getWidth(),['plan','cabling','routes'].includes(page.kind) ? 1224 : 612)
    assert.equal(pdf.getPage(edition.pages).getWidth(),1224)
    assert.equal(pdf.getPage(edition.pages+1).getWidth(),1224)
    assert.match(pdf.getTitle(), /Team job/)
    assert.deepEqual(maps,copy)
  }
})

test('export offers review, Excel and printing while recovery remains available outside the menu', () => {
  const src = readFileSync(new URL('../studio/app.mjs',import.meta.url),'utf8')
  const menu = src.slice(src.indexOf("case 'export':"),src.indexOf("case 'vendorGuides':"))
  assert.deepEqual([...menu.matchAll(/menu\('([a-zA-Z]+)'/g)].map(m=>m[1]),['cablerPdf','materialsXlsx','print'])
  assert.match(src, /Export recovery file/)
  assert.match(menu,/Avantor cabling standards/)
  assert.doesNotMatch(menu,/Print or save PDF/)
  assert.doesNotMatch(src,/\.cablerPdf\(/)
  assert.match(src, /case 'csv':[\s\S]*?return csv\(p, s\)/)
  assert.doesNotMatch(menu,/Editable map|Cable schedule|CSV/)
})
