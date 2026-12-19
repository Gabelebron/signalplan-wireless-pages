import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { areaScale, sheetTotal, totalAreaLabel } from '../studio/area-scale.mjs'
import { perimeterRules, perimeterRefs } from '../studio/perimeter.mjs'
import { scaleEvidence } from '../studio/dimensions.mjs'
import { featureSelection, prepareLayout, calculateLayout, pendingLayout } from '../studio/planning.mjs'
import { recoverAnalysis, titleMargins } from '../studio/analysis.mjs'
import { layoutReview } from '../studio/preview.mjs'
import { panel } from '../studio/ui.mjs'
import { area, inside } from '../studio/engine.mjs'
import { squareFeet } from '../studio/units.mjs'

function drawing() {
  const p = makePlan('Example', 850, 550)
  p.image = 'data:image/jpeg;base64,QUJD'
  p.analyzedAt = 1234
  p.floorTotal = sheetTotal(['TOTAL AREA = 8,250.50 SQ. FT.', 'Office 1,200 SF', '30 ft ceiling'], 'OCR')
  const boundary = [[50, 50], [250, 50], [250, 160], [795, 160], [795, 505], [50, 505]]
    .map(([x,y]) => ({x,y}))
  p.suggestions = {ai: true, boundary, racks: [], walls: [], rooms: []}
  return p
}

test('recognize explicit imperial and metric floor totals, excluding room and other quantities', () => {
  assert.deepEqual(totalAreaLabel('TOTAL AREA = 8,250.50 SQ. FT.'), {value:8250.5, unit:'ft²'})
  for (const label of ['Total floor area: 1250 m²', 'Overall floor area 1,250 sq m', 'Gross floor area 1250 square meters'])
    assert.deepEqual(totalAreaLabel(label), {value:1250, unit:'m²'})
  for (const label of ['Total area: 0 SF', 'Area = 100', 'Total area 124 ft', 'Office total area 120 SF',
    'Rack area 1200 SF', 'Lot area: 300 SF', 'Total area 4,50 SF', 'Total = 2345', 'Load area 4 m²',
    'Total area 100 SF + 200 SF', 'Total area 1000 SF per floor', 'Total building area 1.2.3 m²'])
    assert.equal(totalAreaLabel(label), undefined, label)
  for (const warning of ['Total area 2000 SF', 'N.T.S.', 'Not to scale', 'Scale varies', 'As noted'])
    assert.equal(sheetTotal(['Total area 3000 SF',warning], 'PDF'), undefined)
  assert.equal(sheetTotal(['Floor plan','Floor plan','Total area 3000 SF'], 'OCR'), undefined)
})

test('use the actual stepped floor, never the bounding rectangle or page, and leave the shared base untouched', () => {
  const p = drawing()
  const before = structuredClone(p)
  const ev = scaleEvidence(p)
  assert.equal(ev.auto, false)
  assert.equal(ev.areaEstimate, true)
  assert.equal(pendingLayout(p), true)
  const plan = prepareLayout(p)
  assert.ok(Math.abs(squareFeet(area(plan.outline) / plan.ppm ** 2) - 8250.5) < 0.001)
  assert.match(plan.source,/Area estimate.*8,250.5 ft²/)
  assert.deepEqual(p, before)
  assert.equal(prepareLayout(p, {...featureSelection(p),useBoundary:false}), null)
  p.floorTotal = sheetTotal(['Total floor area 850 m²'], 'PDF')
  assert.ok(Math.abs(area(plan.outline) / areaScale(p).ppm ** 2 - 850) < 0.001)
})

test('a floor total cannot override scale conflicts, a manual perimeter, an unverified outline or a saved AP', async () => {
  const p = drawing()
  for (const other of [
    {planPanel:true}, {manualBoundary:true}, {variableScale:true}, {scaleHint:{warning:'variable or unscaled view'}},
    {scaleHint:{ratio:100,ppm:50}}, {sheetHeights:{multi:true}}, {references:[{origin:'PDF'}]},
    {aps:[{x:200,y:200,id:1}]}, {suggestions:{}}, {suggestions:{...p.suggestions,ai:false}},
    {suggestions:{...p.suggestions,boundary:p.outline}},
    {suggestions:{...p.suggestions,boundary:[{x:20,y:1},{x:20,y:16},{x:40,y:16}]}}
  ]) assert.equal(areaScale({...p,...other}), null)
  const traced = {...p, ppm:22,source:'Two points'}
  assert.equal(prepareLayout(traced).ppm,22)
  assert.equal(await recoverAnalysis(traced),traced)
  const applied = {...p,aps:[{x:200,y:200,id:1}]}
  assert.equal(await recoverAnalysis(applied),applied)
  assert.equal(pendingLayout(applied),false)
  for (const bad of [{value:0},{unit:'ft'},{origin:'AI'},{value:'2,200'},{value:Infinity}])
    assert.throws(()=>validate({...p,floorTotal:{...p.floorTotal,...bad}}))
})

test('saved plans scan the margins around the actual floor first and skip ineligible views', () => {
  const p = drawing()
  delete p.floorTotal
  assert.deepEqual(titleMargins(p,1), [[0,0,850,50],[0,505,850,45]])
  const box = [[200,100],[650,100],[650,450],[200,450]].map(([x,y]) => ({x,y}))
  p.suggestions.boundary = box
  assert.deepEqual(titleMargins(p,1), [[0,0,850,100],[0,450,850,100],[0,100,200,350],[650,100,200,350]])
  assert.deepEqual(titleMargins(p,.5), [[0,0,425,50],[0,225,425,50]])
  for (const other of [{manualBoundary:true},{planPanel:true},{ppm:1},{variableScale:true},{suggestions:{}},
    {references:[{}]},{floorTotal:drawing().floorTotal},{sheetHeights:{multi:true}}])
    assert.deepEqual(titleMargins({...p,...other},1), [])
})

test('the estimate flows to the AP comparison, disclosures, review and save/reopen paths', () => {
  const p = validate(JSON.parse(JSON.stringify(drawing())))
  const s = {tool:'scale', pending:[], view:'drawing', showPins:true, wires:[], issues:[], panel:'main'}
  const markup = panel(p,s)
  assert.match(markup,/Printed floor area/)
  assert.doesNotMatch(markup,/D1–D0|NaN|Single dimension|No single printed scale/)
  const result = calculateLayout(prepareLayout(p))
  assert.ok(result.floor.aps.length > 0)
  assert.ok(result.floor.aps.every(q=>inside(q,p.suggestions.boundary)))
  const html = layoutReview(p,{...result,view:'coverage',extraRooms:[],heat:'data:image/png;base64,QUJD'})
  assert.match(html,/Apply estimate/)
  assert.match(html,/Area estimate.*8,250.5 ft²/)
  assert.doesNotMatch(html,/NaN|undefined%/)
  const saved=validate(JSON.parse(JSON.stringify(result.floor)))
  assert.ok(saved.ppm>0)
  assert.deepEqual(saved.aps,result.floor.aps)
  assert.equal(pendingLayout(saved),false)
  assert.equal(p.aps.length,0)
  assert.equal(p.ppm,0)
})

function sheet(w,h) {
  const data=new Uint8ClampedArray(w*h*4).fill(255)
  const dot=(x,y)=>data.fill(0,4*(y*w+x),4*(y*w+x)+3)
  for(let x=45;x<=w-45;x++) dot(x,h-24)
  for(let y=34;y<=h-34;y++) dot(19,y)
  for(let i=0;i<11;i++) {
    dot(45,h-24-i);dot(w-45,h-24-i)
    dot(19+i,34);dot(19+i,h-34)
  }
  for(let n=-8;n<=8;n+=2) for(let d=3;d<=5;d++) {
    dot(w/2+n,h-24-d)
    dot(19-d,h/2+n)
  }
  return {width:w,height:h,data}
}

test('tiny exterior captions stay attached to the physical dimension lines at different drawing sizes',()=>{
  for(const [w,h] of [[900,540],[1440,900],[2320,1040]]){
    const rules=perimeterRules(sheet(w,h))
    assert.equal(rules.length,2)
    assert.deepEqual(rules.map(r=>r.span),[w-90,h-68])
    assert.deepEqual(rules.map(r=>r.vertical),[false,true])
  }
  const blank=sheet(900,540)
  blank.data.fill(255)
  assert.deepEqual(perimeterRules(blank),[])
})

test('high-resolution OCR requires two centered, explicitly dimensioned axes that agree',()=>{
  const rules=perimeterRules(sheet(900,540))
  const line=(i,text,confidence=90,x0=300)=>({words:[{text,confidence,bbox:{x0,x1:x0+120,y0:144*i+45,y1:144*i+88}}]})
  const a=line(0,'162 ft'),b=line(1,'94.4 ft')
  const refs=perimeterRefs(rules,[a,b])
  assert.deepEqual(refs.map(r=>r.label),['162 ft','94.4 ft'])
  assert.equal(scaleEvidence({...drawing(),references:refs}).group.length,2)
  assert.ok(scaleEvidence({...drawing(),references:refs}).canPreview)
  for(const lines of [[a],[a,a],[a,line(1,'95')],[a,line(1,'194.4 ft')],[a,line(1,'94.4 ft',40)],
    [a,line(1,'94.4 ft',93,50)],[line(0,'162 ft high'),b],[line(0,'£62 ft'),b]])
    assert.deepEqual(perimeterRefs(rules,lines),[])
})
