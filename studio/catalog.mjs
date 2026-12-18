import { btn, esc, icon, num, tiny } from './ui.mjs'

const key = (name) => name.trim().toLowerCase()
export const nameInUse = (items, name, exclude) =>
  items.some((item) => !item.trashed && item.id !== exclude && key(item.name) === key(name))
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
export function nameForm(name, { file, pages, ai, rename } = {}) {
  const fileInfo = file
    ? `<div class="chosenFile">${icon(/\.json$/i.test(file) ? 'FileJson' : 'FileImage', 21)}<span>${esc(file)}</span></div>`
    : ''
  const field = `<label class="field">Project name<input id="projectName" type="text" autocomplete="off" required maxlength="299" placeholder="Enter a project name" aria-describedby="nameHint" value="${esc(name)}"></label>`
  const label = rename ? 'Save name' : ai ? 'Create &amp; analyze' : 'Create project'
  const hint = rename
    ? 'This changes the name for everyone on the team.'
    : ai
      ? 'The project is shared on creation. Review the proposed APs and place your MDF before applying the layout.'
      : 'Your new project will be shared with the team.'
  return `<form id="projectForm">${fileInfo}
    ${field}
    ${pages > 1 ? num('page', 'PDF page', 1, 'of ' + pages, 1, pages, 1, 'required') : ''}
    <p class="muted" id="nameHint" aria-live="polite">${hint}</p>
    <div class="projectButtons">
      ${btn(rename ? 'projects' : 'close', '', 'Cancel', '', 'type="button"')}
      <button class="primary" type="submit">${icon(ai ? 'Sparkles' : 'Check')}${label}</button>
    </div></form>`
}
export function projectRow(item, current) {
  const name = esc(item.name)
  const ref = item.id + ':' + item.revision
  const open = item.id === current && !item.trashed
  const stamp = new Date(item.updated).toLocaleDateString()
  const info = `${esc(item.aps)} APs · ${esc(item.walls)} walls · ${item.trashed ? 'Deleted ' : ''}${stamp}`
  const title = `${icon('Folder', 19)}<span><strong>${name}</strong>${open ? ' <em>Open</em>' : ''}<small>${info}</small></span>`
  if (item.trashed)
    return `<div class="projectRow"><div class="projectInfo">${title}</div>
   ${btn('restore:' + ref, 'RotateCcw', 'Restore', 'restoreProject', 'aria-label="Restore ' + name + '"')}</div>`
  return `<div class="projectRow${open ? ' current' : ''}">
  ${btn('open:' + item.id, '', title, 'projectInfo', 'title="Open ' + name + '"')}
  ${tiny('rename:' + ref, 'Pencil', 'Rename ' + name)}
  ${btn('trash:' + ref, 'Trash2', '<span>Delete</span>', 'trashAction', 'aria-label="Delete ' + name + '" title="Delete ' + name + '"')}
 </div>`
}
export function projectList(items, current, trash) {
  const visible = items.filter((item) => !!item.trashed === trash)
  const empty = trash
    ? 'Trash is empty.'
    : 'No shared projects yet. Import a floor plan or restore a project from Trash.'
  return visible.map((item) => projectRow(item, current)).join('') || `<p class="noProjects">${empty}</p>`
}
export function confirmTrash(record) {
  return `<div class="trashPrompt">${icon('Trash2', 22)}<strong>${esc(record.name)}</strong></div>
  <p>This moves the project to Trash for everyone. Any teammate can restore the drawing, APs and settings.</p>
  <div class="projectButtons">${btn('projects', '', 'Cancel') + btn('moveToTrash:' + record.id + ':' + record.revision, 'Trash2', 'Move to Trash', 'danger')}</div>`
}
