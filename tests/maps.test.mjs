import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makePlan, validate } from '../studio/imports.mjs'
import {
  mapName,
  projectId,
  projectGroups,
  mapsFor,
  mapPages,
  importEntries,
  assignMap,
  mapMeta,
} from '../studio/maps.mjs'
import { projectList, mapList, nameForm } from '../studio/catalog.mjs'
import { panel, layoutTools } from '../studio/ui.mjs'
import { listingPatch } from '../studio/projects.mjs'
import { observations } from '../studio/analysis.mjs'
import { prepareLayout, calculateLayout } from '../studio/planning.mjs'
const main = { id: 'first', name: 'Site', revision: 5, aps: 4, walls: 5, updated: 1 }
const second = {
  id: 'west',
  projectId: 'first',
  name: 'Site',
  mapName: 'West wing',
  rooms: 2,
  revision: 2,
  aps: 7,
  walls: 1,
  updated: 2,
}
const newPlan = () => ({ ...makePlan('Site', 680, 420), image: 'data:image/png;base64,QUJD' })
test('legacy drawings remain individual projects and become the first map when a floor is added', () => {
  const list = [second, main, { ...main, id: 'other' }, { ...second, id: 'old', trashed: true }]
  assert.equal(projectId(main), 'first')
  assert.equal(mapName(main), 'Map 1')
  const groups = projectGroups(list)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].aps, 11)
  assert.equal(groups[0].walls, 6)
  const maps = mapsFor(list, 'first')
  assert.deepEqual(maps, [main, second])
  const library = projectList(list, 'first', false)
  assert.match(library, /2 maps/)
  assert.match(library, /11 APs/)
  assert.match(library, /data-act="maps:first"/)
  assert.match(mapList(maps, 'first'), /West wing/)
  assert.match(mapList(maps, 'first'), /2 rooms/)
  assert.doesNotMatch(mapList(maps, 'first'), /open:old/)
})
test('a batch of drawings and selected PDF pages gets distinct names without AI or duplicate map labels', () => {
  assert.deepEqual(mapPages('1, 3-5, 4', 6), [1, 3, 4, 5])
  for (const invalid of ['', '0', '2-1', '1,x', '-1', '4', '1-100000000'])
    assert.throws(() => mapPages(invalid, 3))
  const files = [
    { file: { name: 'A.pdf' }, label: 'A', count: 3, pages: '1, 3' },
    { file: { name: 'B.png' }, label: 'B', count: 1 },
  ]
  assert.deepEqual(
    importEntries(files, []).map((r) => r.label),
    ['A · Sheet 1', 'A · Sheet 3', 'B'],
  )
  assert.throws(() => importEntries(files, [{ mapName: 'b' }]))
  const html = nameForm('New site', { files, groups: projectGroups([main]), destination: 'first' })
  assert.match(html, /value="first" selected/)
  assert.match(html, /Save &amp; measure/)
  assert.doesNotMatch(html, /importAI|chooseAI|Analyze with AI/)
})
test('a JSON backup gets its destination from the import, never its previous project', () => {
  const plan = newPlan()
  plan.projectId = 'previous'
  assignMap(plan, 'First site', 'Lobby', '')
  assert.equal(projectId(plan), plan.key)
  assert.equal(mapMeta(plan).projectId, plan.key)
  assert.equal(mapMeta(plan).mapName, 'Lobby')
  assignMap(plan, 'Second site', 'Receiving', 'existing')
  assert.equal(projectId(plan), 'existing')
  validate(plan)
  for (const data of [{ mapName: '' }, { projectId: 'other/plan' }, { analyzedAt: 'now' }])
    assert.throws(() => validate({ ...plan, ...data }))
})
test('map rename, project rename and trash retain the group and independent revision', () => {
  const body = JSON.stringify({ ...newPlan(), projectId: 'first', mapName: second.mapName })
  for (const op of ['renameMap', 'rename', 'trash']) {
    const patch = listingPatch(second, op, 'New name', body, 'member', 1, 'edit')
    const catalog = patch['catalog/west']
    assert.equal(catalog.projectId, 'first')
    assert.equal(catalog.rooms, 2)
    assert.equal(catalog.revision, 3)
    assert.equal(catalog.mapName, op === 'renameMap' ? 'New name' : 'West wing')
    assert.equal(catalog.name, op === 'rename' ? 'New name' : 'Site')
    if (op !== 'trash') assert.equal(JSON.parse(patch['projects/west/body']).mapName, catalog.mapName)
    assert.ok(Object.keys(patch).every((k) => k.includes('/west')))
  }
})
test('setup always offers room tools and an explicit AI action before and after measuring', () => {
  const p = newPlan(),
    s = { panel: 'setup', tool: 'select', aiConnected: true, mapCount: 2 }
  for (const ppm of [0, 10]) {
    p.ppm = ppm
    const html = layoutTools(p, s) + panel(p, s)
    assert.match(html, /Analyze with AI/)
    assert.match(html, /API charges apply/)
    assert.match(html, /Add MDF/)
    assert.match(html, /Add IDF/)
    assert.match(html, /Add map/)
    assert.match(html, /No AI analysis recorded/)
    if (ppm) assert.match(html, /Auto-place APs <small>No AI/)
    else assert.match(html, /Scale needs a check/)
  }
  p.analyzedAt = Date.now()
  assert.match(panel(p, s), /Last AI analysis/)
})
test('printed scales are displayed for confirmation before local AP placement', () => {
  const p = newPlan()
  p.scaleHint = { ratio: 200, pxPerPoint: 5 }
  const html =
    layoutTools(p, {}) + panel(p, { panel: 'setup', tool: 'select', aiConnected: true, mapCount: 1 })
  assert.match(html, /Printed scale 1:200/)
  assert.match(html, /Use printed scale/)
  assert.match(html, /Add MDF/)
  assert.match(html, /Analyze with AI/)
  assert.doesNotMatch(html, /data-act="auto"/)
  assert.equal(p.ppm, 0)
})
test('restoring a map follows a project rename and retains its saved geometry', () => {
  const record = { ...second, trashed: true }
  const plan = {
    ...newPlan(),
    projectId: 'first',
    mapName: record.mapName,
    rooms: [{ x: 11, y: 22, id: 'MDF1' }],
  }
  const change = listingPatch(
    record,
    'restore',
    { name: 'New campus', mapName: 'West wing (2)' },
    JSON.stringify(plan),
    'member',
    2,
    'restore-1',
  )
  const result = JSON.parse(change['projects/west/body'])
  assert.equal(result.name, 'New campus')
  assert.equal(result.mapName, 'West wing (2)')
  assert.equal(result.projectId, plan.projectId)
  assert.deepEqual(result.rooms, plan.rooms)
  assert.equal(change['catalog/west'].name, result.name)
  assert.equal(change['projects/west/trashed'], null)
})
test('marked rooms take precedence over AI closet suggestions and each floor uses its own rooms', () => {
  const first = newPlan(),
    second = newPlan()
  assignMap(first, 'Campus', 'Lobby', 'campus')
  assignMap(second, 'Campus', 'Upper floor', 'campus')
  first.ppm = 10
  first.rooms = [
    { id: 'MDF1', x: 120, y: 100 },
    { id: 'IDF1', x: 480, y: 260 },
    { id: 'IDF2', x: 140, y: 290 },
  ]
  const { suggestions } = observations(first, { closets: [{ kind: 'MDF', position: { x: 650, y: 300 } }] })
  first.suggestions = suggestions
  const proposed = calculateLayout(prepareLayout(first))
  assert.deepEqual(proposed.floor.rooms, first.rooms)
  assert.ok(proposed.wires.every((w) => first.rooms.includes(w.room)))
  assert.equal(second.rooms.length, 0)
  assert.equal(second.ppm, 0)
  assert.equal(second.aps.length, 0)
})
