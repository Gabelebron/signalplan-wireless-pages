import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import { sample } from '../studio/sample.mjs'
import { cable, rectPoints } from '../studio/engine.mjs'
import { turnGeometry, teamFrame, orientUnfinished, stripTurns, wordTurns } from '../studio/orientation.mjs'
import { checkRules } from '../studio/line-check.mjs'
import { scaleEvidence } from '../studio/dimensions.mjs'
import { prepareLayout, pendingLayout, calculateLayout } from '../studio/planning.mjs'
import { ceilingNote } from '../studio/height-ui.mjs'
import { layoutReview } from '../studio/preview.mjs'

function raster(width, height) {
  const data = new Uint8ClampedArray(4 * width * height).fill(255)
  const mark = (x,y) => data.fill(0, 4*(x+y*width), 4*(x+y*width)+3)
  return { width, height, data, mark }
}

test('title strips require divided cells with content, plain borders and shelf rows are insufficient', () => {
  for (const [vertical, reverse, expected] of [[false,false,2],[false,true,0],[true,false,3],[true,true,1]]) {
    const r = raster(600,600)
    function mark(u,v) {
      if (reverse) v = 599-v
      if (vertical) r.mark(v,u)
      else r.mark(u,v)
    }
    for (let i=20;i<=575;i++) { mark(i,30); mark(i,73) }
    assert.equal(stripTurns(r),0)
    for (let i=20;i<=575;i+=55) {
      for(let j=30;j<=73;j++) mark(i,j)
      for(let j=0;j<24;j++) mark(i+4+j,50)
    }
    assert.equal(stripTurns(r),0)
    for(let j=30;j<=73;j++) mark(36,j)
    assert.equal(stripTurns(r),expected)
  }
})

test('prefer PDF text after applying page rotation, ignoring vertical dimensions', () => {
  const words = [1,2,3,4].map(i => ({str:'Mechanical',transform:[0,3,0,0,i,20]}))
  const vp = [1,0,0,-1,0,600]
  assert.equal(wordTurns(words,vp),1)
  assert.equal(wordTurns(words,[0,1,1,0,0,0]),0)
  assert.equal(wordTurns([...words,...words.map(r => ({...r, transform:[-2,0]}))],vp),null)
  assert.equal(wordTurns([{str:'120000 mm',transform:[1,0]}],vp),null)
})

test('quarter turns preserve locked equipment, routes, heights, exclusions, closets, areas and AI proposals', async () => {
  const p = sample()
  Object.assign(p.aps[0], { locked:true, model:'AP-565EX', room:'IDF1', via:[{x:149,y:216}] })
  p.zones = [{x:10,y:12,w:90,h:94}]
  p.omit = [{x:25,y:120,w:44,h:10,mountOnly:true}]
  p.spaces = [{x:12,y:15,w:90,h:120,kind:'office'}]
  p.references = [{a:{x:25,y:38},b:{x:125,y:38},label:'10 m',origin:'PDF'}]
  p.suggestions = {outline:p.outline,boundary:p.outline, walls:p.walls, racks:p.racks, rooms:[{kind:'MDF',x:100,y:160}],zones:p.zones,omit:p.omit,spaces:p.spaces}
  const initial = structuredClone(p)
  const q = validate(turnGeometry(p,1))
  assert.deepEqual([q.w,q.h],[744,1160])
  assert.deepEqual(q.aps[0].via,[{x:528,y:149}])
  assert.equal(q.aps[0].model,'AP-565EX')
  assert.deepEqual(q.omit[0],{x:614,y:25,w:10,h:44,mountOnly:true})
  assert.equal(cable(q,q.aps[0]).total,cable(p,p.aps[0]).total)
  assert.deepEqual(turnGeometry(q,3),p)
  assert.deepEqual(teamFrame({...q,drawingTurns:1},3),{...p,displayTurns:1})
  assert.deepEqual(teamFrame({...q,drawingTurns:1},0),{...q,displayTurns:0})
  assert.deepEqual(p,initial)
  assert.throws(()=>validate({...p,drawingTurns:-1}))
  assert.equal(await orientUnfinished(p),p)
})

function fixture() {
  const p = makePlan('Test floor',900,600)
  const r = raster(p.w,p.h)
  const refs = []
  function rule(x,y,length,vertical) {
    const at = (u,v) => vertical ? {x:x+v,y:y+u} : {x:x+u,y:y+v}
    refs.push({a:at(0,0),b:at(length,0),origin:'AI',assumed:true,label:length*50+' mm'})
    for(let i=0;i<=length;i++) {
      const {x,y}=at(i,0)
      r.mark(x,y)
    }
    for(const i of [0,length]) for(let d=-10;d<=10;d++) {
      const {x,y}=at(i,d)
      r.mark(x,y)
    }
  }
  rule(150,50,600,false)
  rule(150,75,210,false)
  rule(360,75,390,false)
  rule(85,100,400,true)
  rule(115,100,125,true)
  rule(115,225,275,true)
  Object.assign(p,{image:'data:image/png;base64,AAAA', analyzedAt:100, variableScale:true,
    review:['The scale field in the title block says NONE.','CH: 3,200 is not assigned to specific rooms.'],
    references:refs,suggestions:{ai:true,walls:[],racks:[],rooms:[],boundary:rectPoints({x:150,y:100,w:600,h:400})}})
  return [validate(p),r]
}

test('a missing paper ratio with two checked exterior spans and subdimensions gives only a reviewable layout', () => {
  const [p, r] = fixture()
  assert.equal(pendingLayout(p),false)
  const q = checkRules(p,r)
  const ev = scaleEvidence(q)
  assert.ok(ev.checked && ev.assumed && ev.canPreview && !ev.auto)
  assert.equal(ev.ppm,20)
  assert.ok(pendingLayout(q))
  const floor = prepareLayout(q)
  assert.equal(floor.ppm,20)
  assert.equal(q.ppm,0)
  const result = calculateLayout(floor)
  assert.ok(result.floor.aps.length > 0)
  const html = layoutReview(q,{ ...result,view:'drawing',extraRooms:[] })
  assert.match(html,/6 lines match/)
  assert.match(html,/Apply estimate/)
  assert.match(ceilingNote(q),/10.5 ft/)
  assert.equal(ceilingNote({...q,review:['CH: 3,200','CH: 6,000']}),'')
  assert.equal(prepareLayout(q,{useBoundary:false,rejected:new Set()}),null)
  assert.deepEqual(p.aps,[])
})

test('no release for missing strokes, explicit NTS, multi-scale sheets or unmatched outlines', () => {
  const [p,r] = fixture()
  const blank = raster(p.w,p.h)
  assert.equal(prepareLayout(checkRules(p,blank)),null)
  const q=checkRules(p,r)
  for (const patch of [
    { review:[] }, {review:['Scale NONE. N.T.S.']}, {review:['No scale given. Drawing not to scale.']},
    {review:['Title block blank. Multiple scales.']}, {scaleHint:{warning:'Not to scale'}},
    {suggestions:{...p.suggestions,boundary:rectPoints({x:210,y:100,w:520,h:400})}},
    {manualBoundary:true}, {sheetHeights:{multi:true}}, {references:p.references.slice(0,4)},
    {references:[...q.references,{...q.references[0],label:'7 m',assumed:false}]},
  ]) assert.equal(prepareLayout({...q,...patch}),null)
})
