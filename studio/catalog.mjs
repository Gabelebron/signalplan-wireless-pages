import { mapName, projectGroups, projectId } from './maps.mjs'
import { btn, esc, icon, tiny } from './ui.mjs'

const key = (name) => name.trim().toLowerCase()
export function nameInUse(items, name, exclude) {
  const current = exclude && items.find((r) => r.id === exclude)
  return items.some(
    (item) =>
      !item.trashed && (!current || projectId(item) !== projectId(current)) && key(item.name) === key(name),
  )
}
export function suggestedName(items, filename, original, page, count) {
  const base =
    original?.trim() || filename.replace(/(?:\.signalplan)?\.[^.]+$/i, '').trim() || 'Untitled floor'
  const sheet = count > 1 ? ' · Sheet ' + page : ''
  const used = new Set(items.filter((item) => !item.trashed).map((item) => key(item.name)))
  for (let n = 1; ; n++) {
    const suffix = sheet + (n === 1 ? '' : ' (' + n + ')')
    const candidate = base.slice(0, 299 - suffix.length).trimEnd() + suffix
    if (!used.has(key(candidate))) return candidate
  }
}
export function nameForm(name, { rename, map, files = [], groups = [], destination = '' } = {}) {
  const scope = map ? 'Map name' : 'Project name'
  const existing = !!destination
  const dest = rename
    ? ''
    : `<label class="field">Save to<select id="destination"><option value="">New project</option>${groups.map((group) => `<option value="${projectId(group)}" ${projectId(group) === destination ? 'selected' : ''}>${esc(group.name)} · ${group.maps.length} map${group.maps.length === 1 ? '' : 's'}</option>`).join('')}</select></label>`
  const field = `<label class="field" id="nameField" ${existing ? 'hidden' : ''}>${scope}<input id="projectName" type="text" autocomplete="off" required maxlength="${map ? 120 : 299}" placeholder="Enter a name" aria-describedby="nameHint" value="${esc(name)}" ${existing ? 'disabled' : ''}></label>`
  const maps = files
    .map(
      (f, i) => `<div class="importMap">
    <div class="fileLabel">${icon(f.copy ? 'FileJson' : 'FileImage', 17)}<span>${esc(f.file.name)}</span></div>
    <label class="field">Map name<input type="text" id="mapName${i}" value="${esc(f.label)}" placeholder="Building or floor" autocomplete="off" required maxlength="120"></label>
    ${f.count > 1 ? `<label class="field pagePick">PDF pages · ${f.count} available<input type="text" id="pages${i}" value="1" required autocomplete="off" maxlength="500"></label><small>Enter a page, a list or a range, such as 1, 3-5. Each page becomes a separate map.</small>` : ''}
  </div>`,
    )
    .join('')
  const copy = files.length && files.every((f) => f.copy)
  const label = rename ? 'Save name' : copy ? 'Save to project' : 'Save &amp; measure'
  const hint = rename
    ? 'This changes the name for everyone on the team.'
    : copy
      ? 'The team will see the imported maps. No AI request will be sent.'
      : 'Shared with your team. Measurements run on this device. Mark rooms first, then choose whether to use AI.'
  return `<form id="projectForm">${dest}${field}${maps}
    <p class="muted" id="nameHint" aria-live="polite">${hint}</p>
    <div class="projectButtons">
      ${btn(rename ? 'projects' : 'close', '', 'Cancel', '', 'type="button"')}
      <button class="primary" type="submit">${icon(rename || copy ? 'Check' : 'Ruler')}${label}</button>
    </div></form>`
}

export function mapList(items, current) {
  return items
    .map((item) => {
      const ref = item.id + ':' + item.revision
      const name = esc(mapName(item))
      const rooms = Number.isInteger(item.rooms)
        ? item.rooms + ' room' + (item.rooms === 1 ? '' : 's') + ' · '
        : ''
      const ai = item.analyzedAt ? ' · AI analyzed' : ''
      return `<div class="projectRow ${item.id === current ? 'current' : ''}">
      ${btn('open:' + item.id, 'Layers', `<span><strong>${name}</strong>${item.id === current ? ' <em>Open</em>' : ''}<small>${rooms}${item.aps} APs${ai}</small></span>`, 'projectInfo')}
      ${tiny('renameMap:' + ref, 'Pencil', 'Rename ' + name)}
      ${tiny('trashMap:' + ref, 'Trash2', 'Delete ' + name)}
    </div>`
    })
    .join('')
}
export function projectRow(item, current) {
  const name = esc(item.name + (item.trashed && item.mapName ? ' · ' + mapName(item) : ''))
  const multiple = item.maps?.length > 1
  const ref = item.id + ':' + item.revision
  const open = (item.id === current || item.maps?.some((r) => r.id === current)) && !item.trashed
  const stamp = new Date(item.updated).toLocaleDateString()
  const info =
    (multiple ? item.maps.length + ' maps · ' : '') +
    `${esc(item.aps)} APs · ${esc(item.walls)} walls · ${item.trashed ? 'Deleted ' : ''}${stamp}`
  const title = `${icon('Folder', 19)}<span><strong>${name}</strong>${open ? ' <em>Open</em>' : ''}<small>${info}</small></span>`
  if (item.trashed)
    return `<div class="projectRow"><div class="projectInfo">${title}</div>
   ${btn('restore:' + ref, 'RotateCcw', 'Restore', 'restoreProject', 'aria-label="Restore ' + name + '"')}</div>`
  return `<div class="projectRow${open ? ' current' : ''}">
  ${btn(multiple ? 'maps:' + projectId(item) : 'open:' + item.id, '', title, 'projectInfo', 'title="Open ' + name + '"')}
  ${tiny('rename:' + ref, 'Pencil', 'Rename ' + name)}
  ${multiple ? btn('maps:' + projectId(item), 'Layers', 'Maps', 'mapGroupLink') : btn('trash:' + ref, 'Trash2', '<span>Delete</span>', 'trashAction', 'aria-label="Delete ' + name + '" title="Delete ' + name + '"')}
 </div>`
}
export function projectList(items, current, trash) {
  const visible = trash ? items.filter((item) => item.trashed) : projectGroups(items)
  const empty = trash
    ? 'Trash is empty.'
    : 'No shared projects yet. Import a floor plan or restore a project from Trash.'
  return visible.map((item) => projectRow(item, current)).join('') || `<p class="noProjects">${empty}</p>`
}
export function confirmTrash(record, map = false) {
  return `<div class="trashPrompt">${icon('Trash2', 22)}<strong>${esc(record.name)}${map ? ' · ' + esc(mapName(record)) : ''}</strong></div>
  <p>This moves ${map ? 'only this map' : 'the project'} to Trash for everyone. Any teammate can restore the drawing, APs and settings.</p>
  <div class="projectButtons">${btn('projects', '', 'Cancel') + btn('moveToTrash:' + record.id + ':' + record.revision, 'Trash2', 'Move to Trash', 'danger')}</div>`
}
