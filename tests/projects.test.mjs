import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestedName, nameForm, nameInUse, projectList, confirmTrash } from '../studio/catalog.mjs'
import { listingPatch, syncStatus } from '../studio/projects.mjs'
import { bindBackdrop } from '../studio/ui.mjs'

const item = { id: 'floor-1', name: 'Main floor', revision: 6, aps: 12, walls: 17, updated: 1 }
const bin = { ...item, id: 'floor-2', name: 'Annex', trashed: true }

test('only acknowledged, up-to-date team revisions show Saved', () => {
  const state = { revision: 6, latest: item, connected: true }
  assert.equal(syncStatus(state), 'Shared · Saved')
  const next = { ...state, latest: { ...item, revision: 7 } }
  assert.equal(syncStatus(next), 'New team version')
  assert.equal(syncStatus({ ...state, latest: bin }), 'New team version')
  assert.equal(syncStatus({ ...next, writing: true }), 'Saving to team…')
  assert.equal(syncStatus({ ...state, pending: {} }), 'Saving to team…')
  const offline = { ...next, connected: false, writing: true }
  assert.equal(syncStatus(offline), 'Offline · Keep open')
  assert.equal(syncStatus({ ...offline, failure: Error() }), 'Save failed')
  assert.equal(syncStatus({ ...next, revision: 7 }), 'Shared · Saved')
  assert.equal(syncStatus({ revision: 0 }), 'New shared project')
})

test('suggests a name from the file, sheet or JSON title and numbers repeat imports', () => {
  const list = [item, { ...item, id: 'a', name: 'MAIN FLOOR (2)' }, bin]
  assert.equal(suggestedName(list, 'Main floor.pdf'), 'Main floor (3)')
  assert.equal(suggestedName(list, 'Main floor.pdf', null, 2, 4), 'Main floor · Sheet 2')
  assert.equal(suggestedName(list, 'export.signalplan.json', 'Store room'), 'Store room')
  assert.equal(suggestedName(list, 'Annex.png'), 'Annex')
  assert.equal(suggestedName(list, 'Office.plan.jpg'), 'Office.plan')
  assert.equal(suggestedName(list, 'a'.repeat(299) + '.pdf', null, 2, 3).length, 299)
  assert.ok(nameInUse(list, '  MAIN Floor  '))
  assert.equal(nameInUse(list, 'Main floor', item.id), false)
})
test('import and rename prompt for a project name and escape filenames and project labels', () => {
  const untrusted = '"><img src=x onerror=bad()>'
  const unsafe = { ...item, name: untrusted }
  for (const html of [
    nameForm(untrusted, { files: [{ file: { name: untrusted }, label: untrusted, count: 1 }] }),
    confirmTrash(unsafe),
    projectList([unsafe], item.id, false),
  ]) {
    assert.doesNotMatch(html, /<img/)
    assert.match(html, /&lt;img/)
  }
  const html = nameForm('Floor', { files: [{ file: { name: 'plan.pdf' }, label: 'Floor 1', count: 2 }] })
  assert.match(html, /PDF pages/)
  assert.match(html, /Save &amp; measure/)
  assert.doesNotMatch(html, /Create project|Create &amp; analyze|analyzeDesign|readAI/)
  assert.match(nameForm('Floor', { rename: true }), /Save name/)
})
test('dragging a selection past the dialog edge and clicking outside a naming form keep it open', () => {
  let editing = false
  const modal = Object.assign(new EventTarget(), {
    open: true,
    getBoundingClientRect: () => ({ left: 420, right: 860, top: 220, bottom: 500 }),
    close() {
      this.open = false
    },
  })
  bindBackdrop(modal, () => editing)
  function fire(type, clientX, pointerId = 1) {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId,
      clientX,
      clientY: 377,
      isPrimary: true,
      button: 0,
    })
    modal.dispatchEvent(event)
    return event
  }
  fire('pointerdown', 703)
  fire('click', 350)
  assert.ok(modal.open)
  editing = true
  assert.ok(fire('pointerdown', 350).defaultPrevented)
  fire('click', 350)
  assert.ok(modal.open)
  editing = false
  fire('pointerdown', 350)
  fire('pointercancel', 350)
  fire('click', 350)
  assert.ok(modal.open)
  fire('pointerdown', 350)
  fire('click', 350, 2)
  assert.ok(modal.open)
  fire('pointerdown', 350)
  fire('click', 350)
  assert.equal(modal.open, false)
})
test('only active projects have open, rename and delete controls', () => {
  const items = [item, bin]
  const active = projectList(items, item.id, false),
    trash = projectList(items, item.id, true)
  assert.match(active, /Delete Main floor/)
  assert.match(active, /Rename Main floor/)
  assert.match(active, /data-act="open:floor-1"/)
  assert.doesNotMatch(active, /Annex/)
  assert.match(trash, /Restore Annex/)
  assert.doesNotMatch(trash, /Main floor|data-act="(?:open|trash|rename):/)
  assert.match(projectList([bin], null, false), /No shared projects/)
  assert.match(confirmTrash(item), /Move to Trash/)
  assert.match(confirmTrash(item), /everyone/)
})
test('Trash and Restore advance both revisions together without touching plan body or immutable image', () => {
  const change = listingPatch(item, 'trash', null, null, 'member', 123, 'op')
  assert.deepEqual(Object.keys(change).sort(), [
    'catalog/floor-1',
    'projects/floor-1/revision',
    'projects/floor-1/trashed',
  ])
  const meta = change['catalog/floor-1']
  assert.equal(meta.revision, 7)
  assert.equal(meta.trashed, true)
  assert.equal(change['projects/floor-1/revision'], 7)
  assert.equal(change['projects/floor-1/trashed'], true)
  const restored = listingPatch({ ...meta, id: item.id }, 'restore', null, null, 'other', 234, 'op2')
  assert.equal(restored['projects/floor-1/trashed'], null)
  assert.equal(restored['catalog/floor-1'].trashed, undefined)
  assert.equal(restored['projects/floor-1/revision'], 8)
  assert.equal(restored['catalog/floor-1'].revision, 8)
  assert.equal(restored['catalog/floor-1'].name, item.name)
})
test('renaming preserves the plan contents and invalid or stale actions fail closed', () => {
  const plan = { name: item.name, key: item.id, aps: [{ x: 5, y: 8 }], cfg: { model: 'AP-635' } }
  const patch = listingPatch(item, 'rename', '  Dock B  ', JSON.stringify(plan), 'member', 42, 'edit')
  assert.equal(patch['catalog/floor-1'].name, 'Dock B')
  assert.deepEqual(JSON.parse(patch['projects/floor-1/body']), { ...plan, name: 'Dock B' })
  for (const [rec, op, name] of [
    [item, 'restore'],
    [bin, 'trash'],
    [bin, 'rename', 'x'],
    [item, 'rename', '   '],
    [item, 'rename', 'a'.repeat(300)],
    [{ ...item, id: 'a/b' }, 'trash'],
    [item, 'purge'],
  ]) {
    assert.throws(() => listingPatch(rec, op, name, '{}', 'user', 123, 'op'))
  }
})
