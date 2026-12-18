import {
  clamp,
  defaults,
  models,
  materials,
  box,
  bounds,
  area,
  rectPoints,
  validOutline,
  distance,
  checkAll,
  cable,
  optimize,
  survey,
  percent,
  radio,
  allowed,
  obstruction,
} from './engine.mjs'
import { openPdf, mapFile, validate, scan, limits } from './imports.mjs'
import { sample } from './sample.mjs'
import { fitBox, svgContents, heatImage, apLabel, roomLabel } from './map.mjs'
import {
  bindBackdrop,
  avantorLogo,
  panel,
  top,
  bars,
  esc,
  btn,
  tiny,
  note,
  head,
  icon,
  row,
  num,
  toolDefs,
} from './ui.mjs'
import { inFeet, fromFeet } from './units.mjs'
import { scaleEvidence, parseLength, uniqueReferences } from './dimensions.mjs'
import { omitDimensionLines } from './sheet.mjs'
import { paired, connect, disconnect, readAI, readLocal } from './analysis.mjs'
import { download, report, csv } from './storage.mjs'
import {
  account,
  admin,
  sdk,
  db,
  path,
  hosted,
  hostedRead,
  setHosted,
  listen,
  signOut,
  watch,
} from './team.mjs'
import { showSignIn, openingWorkspace } from './signin.mjs'
import { hosting, observeHost } from './relay.mjs'
import { designForm, designChanged, designHelper, readDesign, connectionPanel } from './design.mjs'
import { savedPreferences, applyDesign, rackStyle } from './preferences.mjs'
import { nameForm, projectList, suggestedName, nameInUse, confirmTrash } from './catalog.mjs'
import {
  sharedList,
  sharedRead,
  sharedWrite,
  updateListing,
  previousDrafts,
  seedLegacy,
  watchList,
} from './projects.mjs'

const $ = (key) => document.getElementById(key)
const map = $('map'),
  stage = $('stage'),
  modal = $('modal'),
  side = $('panel')
let importingDesign,
  incoming,
  previous = []
let p,
  frame,
  drag,
  history = [],
  future = [],
  preview,
  notifyId
const emptyDesign = { cfg: defaults, racks: [], image: '' }
const s = {
  view: 'coverage',
  tool: 'select',
  panel: 'main',
  zoom: 1,
  pan: { x: 0, y: 0 },
  layer: 'all',
  selection: null,
  pending: [],
  rejected: new Set(),
  unit: 'ft',
  known: '',
  showPins: true,
  saved: 'Shared',
  proposals: false,
  useWalls: true,
  useRacks: true,
  opacity: 1,
}
function notify(message) {
  $('toast').textContent = message
  $('toast').classList.add('show')
  clearTimeout(notifyId)
  notifyId = setTimeout(() => $('toast').classList.remove('show'), 4000)
}
function dialog(title, html) {
  modal.innerHTML =
    head(title, false, avantorLogo + tiny('close', 'X', 'Close')) +
    '<div class="modalBody">' +
    html +
    '</div>'
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
const menu = (act, ico, title, subtitle) =>
  btn(
    act,
    ico,
    `<span><strong>${title}</strong><small>${subtitle}</small></span>${icon('ChevronRight', 16)}`,
    'menu',
  )
const fail = (e) =>
  dialog(
    'Could not finish',
    note(esc(e.message || 'Please try again.'), 'warn') + btn('close', 'ArrowLeft', 'Back to plan', 'wide'),
  )
function busy(text) {
  dialog(text, '<div class="loader"></div>')
}
let revision = 0,
  pendingWrite = null,
  writing,
  failure,
  unsubscribeList,
  plans = [],
  loadGeneration = 0,
  switching = false
function rememberPlan() {
  const url = new URL(location.href)
  if (p && revision) url.searchParams.set('project', p.key)
  else url.searchParams.delete('project')
  window.history.replaceState(null, '', url)
}
function updateStatus(status) {
  s.saved = status
  if (p && account) $('top').innerHTML = top(p, s)
}
function persist() {
  if (!p || !account) return
  pendingWrite = structuredClone(p)
  if (!failure) drain()
}
function drain() {
  if (writing || !pendingWrite || !account) return writing
  updateStatus('Saving to team…')
  const snapshot = pendingWrite
  pendingWrite = null
  writing = sharedWrite(snapshot, revision)
    .then((n) => {
      if (p?.key !== snapshot.key) return
      revision = n
      rememberPlan()
      if (!pendingWrite) updateStatus('Shared · Saved')
    })
    .catch((e) => {
      pendingWrite ??= snapshot
      failure = e
      updateStatus('Save failed')
      if (!modal.open) saveProblem()
      else notify('Not saved. Click Save failed to resolve it.')
    })
    .finally(() => {
      writing = null
      if (pendingWrite && !failure) drain()
    })
  return writing
}
async function flushed() {
  while (writing) await writing
  if (failure) {
    saveProblem()
    return false
  }
  return !pendingWrite
}
function saveProblem() {
  const inTrash = plans.find((r) => r.id === p?.key)?.trashed
  dialog(
    'Shared save stopped',
    note(esc(failure?.message || 'Waiting for the connection.'), 'warn') +
      '<p>Changes are still in this tab. Keep it open until your work is saved.</p>' +
      (inTrash ? '' : btn('retrySave', 'RotateCcw', 'Retry save', 'wide')) +
      btn('saveCopy', 'Folder', 'Save as a new shared project', 'wide primary') +
      (revision
        ? btn('confirmReload', '', inTrash ? 'Discard edits and view Trash' : 'Reload team version', 'wide')
        : '') +
      btn('json', 'Download', 'Export recovery file', 'wide'),
  )
}
const editingProject = () => modal.open && (incoming || $('projectForm'))
window.addEventListener('beforeunload', (e) => {
  if (writing || pendingWrite || managing || editingProject()) {
    e.preventDefault()
    e.returnValue = ''
  }
})
function reset() {
  s.refIndex = null
  s.readNote = ''
  s.pending = []
  s.probe = null
  s.selection = null
  s.known = ''
  s.unit = 'ft'
  s.proposals = false
  s.tool = 'select'
  s.panel = 'main'
  drag = null
}
function home() {
  reset()
  if (!p.ppm && s.view === 'coverage') s.view = 'drawing'
}
function fit() {
  s.zoom = 1
  s.pan = { x: 0, y: 0 }
  s.refIndex = null
}
function fitPlan(showScale = false) {
  fit()
  if (!p.planPanel) return
  const refs = showScale ? (p.references || []).flatMap((r) => [r.a, r.b]) : []
  const b = bounds([...p.outline, ...refs]),
    target = fitBox(p, stage, 1, s.pan)
  const rect = stage.getBoundingClientRect()
  const w = rect.width - (rect.width < 660 ? 30 : 120),
    h = rect.height - 160
  s.zoom = clamp(0.88 * Math.min((w * target.unit) / b.w, (h * target.unit) / b.h), 1, 6)
  const newBox = fitBox(p, stage, s.zoom, s.pan)
  s.pan = { x: b.x + b.w / 2 - p.w / 2, y: b.y + b.h / 2 - p.h / 2 + 8 * newBox.unit }
}
function openPlan(plan, fresh = false, version = 0) {
  $('emptyWorkspace').hidden = true
  document.querySelector('main').hidden = false
  revision = version
  failure = null
  p = plan
  p.zones ??= []
  reset()
  fitPlan(!p.ppm)
  history = []
  future = []
  s.layer = 'all'
  s.view = 'coverage'
  s.showPins = true
  if (!p.ppm) {
    s.view = 'drawing'
    s.tool = 'scale'
  } else if (fresh && p.source?.startsWith('PDF dimensions') && p.suggestions) afterScale()
  s.saved = fresh ? 'Saving to team…' : version ? 'Shared · Saved' : 'New shared project'
  if (fresh) persist()
  else rememberPlan()
  modal.close()
  document.querySelector('main').inert = false
  side.classList.add('animate')
  render(true)
}
function remember() {
  history.push(structuredClone(p))
  if (history.length > 35) history.shift()
  future = []
}
function change(fn, keep = false) {
  remember()
  fn()
  persist()
  render(true, keep)
}
function step(back) {
  if (s.pending.length > (s.tool === 'route' ? 1 : 0) && back) {
    s.pending.pop()
    render()
    return
  }
  const source = back ? history : future
  if (!source.length) return
  ;(back ? future : history).push(p)
  p = source.pop()
  home()
  persist()
  render(true)
}
function resize() {
  s.compact = stage.clientWidth < 560
  frame = fitBox(p, stage, s.zoom, s.pan)
  map.setAttribute('viewBox', frame.view)
}
function paint() {
  resize()
  map.innerHTML = svgContents(p, s, frame.unit)
  map.dataset.tool = s.tool
  const hints = {
    scale:
      !s.pending.length && p.references?.length
        ? ''
        : s.pending.length === 2
          ? 'Enter the distance in the side panel'
          : s.pending.length
            ? 'Click the second reference point'
            : 'Click two points or enter the outlined width',
    outline: 'Click corners · Select the first point to close',
    walls: s.pending.length ? 'Click the wall end' : 'Click the start of a wall',
    racks: s.pending.length ? 'Click the opposite corner' : 'Click one corner of a rack',
    zones: s.pending.length ? 'Click the opposite corner' : 'Click one corner of the priority area',
    omit: s.pending.length ? 'Click the opposite corner' : 'Click one corner of the exclusion',
    aps: 'Click a mounting location',
    MDF: 'Click the MDF location',
    IDF: 'Click the IDF location',
    route: 'Click each bend, then finish the route',
    pan: 'Drag the drawing to move',
  }
  $('tip').innerHTML = hints[s.tool] ? esc(hints[s.tool]) + tiny('home', 'X', 'Exit tool') : ''
}
function recalculate() {
  s.wires = p.aps.map((a) => cable(p, a))
  s.issues = checkAll(p)
  s.stats = survey(p)
  s.heat = s.stats ? heatImage(s.stats, p.cfg.target) : ''
}
function render(changed = false, keep = false) {
  const scroll = keep ? side.querySelector('.body')?.scrollTop : 0
  if (changed) recalculate()
  s.canUndo = history.length || s.pending.length > (s.tool === 'route' ? 1 : 0)
  s.canRedo = future.length
  $('top').innerHTML = top(p, s)
  for (const [id, value] of Object.entries(bars(p, s))) $(id).innerHTML = value
  side.innerHTML = panel(p, s)
  if (scroll) side.querySelector('.body').scrollTop = scroll
  paint()
}
function setTool(id) {
  reset()
  s.tool = id
  if (id === 'scale') fitPlan(true)
  s.mountOnly = false
  if (['racks', 'zones', 'omit', 'walls', 'outline', 'scale'].includes(id)) s.view = 'drawing'
  if (['MDF', 'IDF'].includes(id)) s.view = 'cabling'
  if (id === 'aps') s.view = 'coverage'
  if (id === 'walls' || id === 'racks') {
    s.material = id === 'walls' ? 'Drywall' : rackStyle(p.cfg).material
    s.loss = materials[s.material]
  }
  render()
}
function pick(kind, index) {
  reset()
  s.selection = { kind, index }
  render()
}
function suggestions() {
  s.proposals = true
  s.view = 'drawing'
  s.rejected.clear()
  s.useWalls = p.walls.length === 0 && p.suggestions.walls.length <= 32
  s.useRacks = p.racks.length === 0
  s.useRooms = !!p.suggestions.rooms?.length && !p.rooms.length
  s.useZones = !!p.suggestions.zones?.length
  s.useOmit = !!p.suggestions.omit?.length
  s.useBoundary = !!p.suggestions.boundary
}
function afterScale() {
  reset()
  if (
    p.suggestions &&
    (p.suggestions.walls.length ||
      p.suggestions.racks.length ||
      p.suggestions.zones?.length ||
      p.suggestions.omit?.length ||
      p.suggestions.rooms?.length ||
      p.suggestions.boundary)
  ) {
    suggestions()
  } else if (!p.rooms.length) {
    s.view = 'cabling'
    s.tool = 'MDF'
  } else s.view = 'coverage'
}
function setScale(ppm, source) {
  if (!Number.isFinite(ppm) || ppm <= 0 || ppm > 1e6 || Math.max(p.w, p.h) / ppm > 100000)
    return notify('Check the unit and distance.')
  change(() => {
    p.ppm = ppm
    p.source = source
    fitPlan()
    afterScale()
  })
  notify('Scale applied. Distances updated.')
}
function checkInput(id) {
  const input = $(id)
  input.required = true
  if (!input.reportValidity()) return null
  return input.valueAsNumber
}
function addPoint(q) {
  const t = s.tool,
    arr = s.pending,
    a = arr[0]
  if (t === 'select') {
    const inspect = !s.selection && !s.proposals && s.panel === 'main'
    reset()
    if (inspect && s.view === 'coverage' && s.stats && allowed(p, q)) {
      const rf = radio(p)
      const ranked = p.aps
        .map((a, i) => ({ i, db: rf.predict(a, q), d: distance(a, q) / p.ppm, loss: obstruction(p, a, q) }))
        .sort((a, b) => b.db - a.db)
      s.probe = { q, ranked }
    }
    render()
    return
  }
  if (t === 'pan') return
  if (t === 'MDF' || t === 'IDF') {
    let n = 1
    while (p.rooms.some((r) => r.id === t + n)) n++
    change(() => {
      p.rooms.push({ ...q, id: t + n })
      reset()
      s.view = 'cabling'
    })
    notify(t + ' added. Cable runs recalculated.')
    return
  }
  if (t === 'aps') {
    const id = Math.max(0, ...p.aps.map((r) => r.id)) + 1
    change(() => {
      p.aps.push({ ...q, id, locked: true })
      reset()
      s.selection = { kind: t, index: p.aps.length - 1 }
    })
    return
  }
  if (t === 'outline' && arr.length >= 3 && distance(q, a) < 12 * frame.unit) return finish()
  if (t === 'scale' && arr.length === 2) s.pending = []
  if (s.pending.length && distance(q, s.pending.at(-1)) < 1.5 * frame.unit) return
  if (['walls', 'racks', 'zones', 'omit'].includes(t) && a) {
    const r = box(a, q)
    if (t !== 'walls' && Math.min(r.w, r.h) < 1 * frame.unit) return notify('Choose two opposite corners.')
    const mat = { material: s.material, loss: s.loss }
    change(() => {
      p[t].push(
        t === 'walls'
          ? { a, b: q, ...mat }
          : t === 'zones'
            ? r
            : t === 'omit'
              ? { ...r, mountOnly: s.mountOnly }
              : { ...r, ...mat },
      )
      s.pending = []
    })
    return
  }
  s.pending.push(q)
  render()
  if (t === 'scale' && s.pending.length === 2) $('known')?.focus()
}
function finish() {
  if (s.tool === 'outline') {
    if (!validOutline(s.pending)) return notify('Draw a closed shape without crossing lines.')
    change(() => {
      p.outline = s.pending
      reset()
      if (!p.ppm) s.tool = 'scale'
      else if (p.suggestions) suggestions()
    })
  } else if (s.tool === 'route') {
    const i = s.routeIndex
    change(() => {
      const ap = p.aps[i]
      ap.room = s.pending[0].id
      ap.via = s.pending.slice(1)
      reset()
      s.selection = { kind: 'aps', index: i }
    })
  }
}
async function autoPlan() {
  if (!p.ppm) return setTool('scale')
  busy('Calculating AP positions')
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const proposed = optimize(p)
  if (!proposed.aps.length)
    return dialog(
      'No eligible mounts',
      note(
        'Check the scale, mount clearance, antenna settings and cable reach. Try moving or adding an IDF.',
        'warn',
      ) + btn('close', 'ArrowLeft', 'Review plan', 'wide'),
    )
  preview = proposed.aps
  const stats = survey({ ...p, aps: preview })
  const before = s.stats
  const over = preview.filter((a) => cable(p, a)?.status === 'over').length
  const lengths = preview.map((a) => cable(p, a)?.total).filter(Number.isFinite)
  dialog(
    'Review proposed layout',
    `<p>${preview.length} Aruba ${p.cfg.model} access points · ${preview.filter((a) => a.locked).length} pinned</p>` +
      row('Access points', p.aps.length + ' → ' + preview.length) +
      row(
        'Estimated coverage',
        (before ? percent(before.primary, before.n) + ' → ' : '') +
          (stats ? percent(stats.primary, stats.n) : '—'),
      ) +
      (stats
        ? row(
            'Two APs at target',
            (before ? percent(before.secondary, before.n) + ' → ' : '') + percent(stats.secondary, stats.n),
          ) +
          (stats.focusTotal
            ? row(
                'Priority areas · ' + (p.cfg.redundancy === 'dual' ? '2+ APs' : '1+ AP'),
                percent(stats.focusCount, stats.focusTotal),
              )
            : '')
        : '') +
      (p.cfg.redundancy === 'dual' && stats && stats.secondary < stats.n
        ? note('Some areas still lack a second AP at target. Review spacing, signal and cable reach.', 'warn')
        : '') +
      (p.cfg.priority === 'zones' && !p.zones?.length
        ? note('No priority area is marked. Use Drawing to mark one and preview again.')
        : '') +
      row('Gap samples', (before ? before.gaps + ' → ' : '') + (stats ? stats.gaps : '—')) +
      (lengths.length
        ? row('Longest estimated channel', inFeet(Math.max(...lengths), 1) + ' ft') +
          row(
            'Total including patch cords',
            Math.ceil(inFeet(lengths.reduce((a, b) => a + b, 0))).toLocaleString('en-US') + ' ft',
          )
        : '') +
      (!p.rooms.length
        ? note('No equipment room marked. Copper reach is unchecked.', 'warn')
        : over
          ? note(over + ' pinned runs exceed a limit.', 'warn')
          : note('New mounts meet both cable limits for the assumed route. Verify the pathways.')) +
      (stats && stats.gaps && before && stats.gaps > before.gaps
        ? note(
            'This design leaves more gaps than your current layout. Check the mount and cable constraints before applying.',
            'warn',
          )
        : '') +
      (proposed.unwired
        ? note(
            'Some candidate locations are too far from a closet. An additional IDF may help close gaps.',
            'warn',
          )
        : '') +
      note('This replaces unpinned APs and their routes. You can undo the change.') +
      `<div class="split">${btn('close', '', 'Keep current')}${btn('apply', 'Check', 'Apply layout', 'primary')}</div>`,
  )
}
async function openShared(id, ready = false) {
  if (!ready && !(await flushed())) return
  const token = ++loadGeneration
  switching = true
  try {
    busy('Opening shared project')
    const item = await sharedRead(id)
    if (token === loadGeneration && account) openPlan(item.plan, false, item.revision)
  } finally {
    switching = false
  }
}

const activePlans = () => plans.filter((r) => !r.trashed)
let showTrash = false,
  managing = false
function projectRows() {
  const target = $('projectRows')
  if (!target || !modal.open) return
  // Retire confirmations (including Undo) when the team changes that record.
  const banner = modal.querySelector('.projectNotice')
  if (banner?.dataset.record && !projectForAction(banner.dataset.record, banner.dataset.revision))
    banner.remove()
  const count = activePlans().length
  $('activeCount').textContent = count
  $('trashCount').textContent = plans.length - count
  const sampleButton = modal.querySelector('[data-act="sample"]')
  if (sampleButton) sampleButton.hidden = count > 0
  target.innerHTML = projectList(plans, p?.key, showTrash)
}
const alreadyShared = (d) =>
  plans.some(
    (r) => r.id === d.key || (r.name === d.name && r.aps === d.aps.length && r.walls === d.walls.length),
  )
async function projects(refresh = false, feedback = '', trash = false, noticeRecord) {
  if (refresh) plans = await sharedList()
  showTrash = trash
  const old = previous.filter((d) => !alreadyShared(d))
  dialog(
    'Projects',
    `<div class="library">
      <div class="projectToolbar">
        ${btn('projects', 'Folder', 'Projects <span id="activeCount"></span>', 'tab', 'aria-pressed="' + !trash + '"')}
        ${btn('trashList', 'Trash2', 'Trash <span id="trashCount"></span>', 'tab', 'aria-pressed="' + trash + '"')}
        ${tiny('refresh', 'RotateCcw', 'Refresh projects')}
        ${btn('import', 'Upload', 'Import plan', 'primary')}
      </div>
      ${feedback ? '<div class="projectNotice" role="status">' + feedback + '</div>' : ''}
      <div id="projectRows" aria-live="polite"></div>
      <p class="muted">${trash ? 'Restore a project to return it to the shared list.' : 'Everyone on the team sees the same projects. Changes save automatically.'}</p>
    </div>` +
      (!trash && old.length
        ? '<details class="oldPlans"><summary>Bring previous work into the team</summary><p>Found ' +
          old.length +
          ' projects saved by the old version of this browser. They will be visible to everyone on this team.</p>' +
          old
            .map((q) =>
              menu(
                'migrate:' + q.key,
                'FolderInput',
                esc(q.name),
                'Share with team · ' + q.aps.length + ' APs',
              ),
            )
            .join('') +
          btn('migrateAll', 'Upload', 'Share all previous projects', 'wide') +
          '</details>'
        : '') +
      (!trash && !activePlans().length ? btn('sample', 'Warehouse', 'Create shared sample', 'wide') : ''),
  )
  const banner = modal.querySelector('.projectNotice')
  if (banner && noticeRecord) {
    banner.dataset.record = noticeRecord.id
    banner.dataset.revision = noticeRecord.revision
  }
  projectRows()
}
function emptyWorkspace() {
  activeScan?.abort()
  loadGeneration++
  revision = 0
  p = null
  history = []
  future = []
  reset()
  rememberPlan()
  document.querySelector('main').hidden = true
  map.innerHTML = side.innerHTML = $('paper').innerHTML = ''
  $('top').innerHTML =
    `<button class="brand" data-act="projects">${avantorLogo}<span>SignalPlan</span></button>
    <div class="actions">${btn('team', 'Network', 'Team') + btn('projects', 'Folder', 'Projects', 'primary')}</div>`
  $('emptyWorkspace').hidden = false
}
function projectForAction(id, version) {
  return plans.find((r) => r.id === id && r.revision === Number(version))
}
function promptProject(action, id, version) {
  const record = projectForAction(id, version)
  if (!record || record.trashed) return projects(true, 'The project changed. Choose it again.')
  if (action === 'trash') {
    dialog('Delete project?', confirmTrash(record))
    modal.querySelector('[data-act="projects"]').focus()
  } else {
    dialog('Rename project', nameForm(record.name, { rename: true }))
    prepareName(id, (name) => manageProject('rename', id, version, name))
  }
}
async function manageProject(kind, id, version, name) {
  if (managing || switching || !(await flushed())) return
  if (!navigator.onLine) return projects(false, 'Reconnect to make changes to the shared list.', showTrash)
  const record = projectForAction(id, version)
  if (!record) return projects(true, 'The project changed. Choose it again.', showTrash)
  if (kind === 'rename' && record.name === name) return projects()
  managing = true
  busy(
    kind === 'restore' ? 'Restoring project' : kind === 'trash' ? 'Moving to Trash' : 'Saving project name',
  )
  try {
    const nextRevision = await updateListing(record, kind, name)
    if (!account) return
    plans = await sharedList()
    let feedback
    if (kind === 'trash') {
      if (id === p?.key) {
        emptyWorkspace()
        const next = activePlans()[0]
        if (next) await openShared(next.id, true)
      }
      feedback = `<span>Moved <b>${esc(record.name)}</b> to Trash.</span>${btn('restore:' + id + ':' + nextRevision, 'Undo2', 'Undo', 'link')}`
    } else if (kind === 'restore') {
      if (!p) await openShared(id, true)
      feedback = `<span>Restored <b>${esc(record.name)}</b> to Projects.</span>`
    } else {
      if (p?.key === id) {
        if (revision === record.revision) {
          for (const snapshot of [p, ...history, ...future]) snapshot.name = name
          revision = nextRevision
          updateStatus('Shared · Saved')
        } else await openShared(id, true)
      }
      feedback = `<span>Renamed the project to <b>${esc(name)}</b>.</span>`
    }
    await projects(false, feedback, false, { id, revision: nextRevision })
  } catch (e) {
    if (account) await projects(true, esc(e.message), showTrash)
  } finally {
    managing = false
    handleRemoteTrash()
  }
}
function handleRemoteTrash() {
  if (!p || managing || switching || writing || pendingWrite) return
  const deleted = plans.find((r) => r.id === p.key)
  if (!deleted?.trashed) return
  const name = deleted.name
  const keepDialog =
    editingProject() ||
    (modal.open && ($('design')?.dataset.importing === 'true' || modal.querySelector('.dropzone')))
  emptyWorkspace()
  if (keepDialog) notify('A teammate moved the previous project to Trash.')
  else projects(false, `<span>A teammate moved <b>${esc(name)}</b> to Trash.</span>`, true, deleted)
}
async function migrate(id) {
  if (!(await flushed())) return
  busy('Sharing previous projects')
  let first
  for (const plan of previous) {
    if ((id && plan.key !== id) || alreadyShared(plan)) continue
    await sharedWrite(validate(plan))
    first ??= plan.key
  }
  plans = await sharedList()
  if (first) await openShared(first)
  else await projects()
}
function importing() {
  dialog(
    'Import floor plan',
    '<button class="dropzone" data-act="choose">' +
      icon('ImagePlus', 32) +
      '<strong>Choose a file or drop it here</strong><span>PDF, PNG, JPG, WebP or SignalPlan JSON</span></button>' +
      note('Choose a file, then name your project before sharing it with the team.') +
      (paired()
        ? menu(
            'importAI',
            'Sparkles',
            'Import with AI',
            'Set preferences, choose a file and name your project before analysis',
          )
        : menu('ai', 'Sparkles', 'Team AI connection', 'Check availability and use GPT-6.3 Astra')) +
      btn('projects', 'Folder', 'Back to projects', 'wide'),
  )
}

function prepareName(exclude, submit) {
  const input = $('projectName'),
    hint = $('nameHint'),
    original = hint.textContent
  function validateName() {
    const name = input.value.trim()
    const exists = !!name && nameInUse(plans, name, exclude)
    input.setCustomValidity(name ? '' : 'Enter a project name.')
    hint.textContent = exists
      ? 'A shared project already has this name. The two projects will stay separate.'
      : original
    hint.classList.toggle('duplicate', exists)
  }
  input.addEventListener('input', validateName)
  $('projectForm').addEventListener('submit', (e) => {
    e.preventDefault()
    validateName()
    if (input.reportValidity()) submit(input.value.trim()).catch(fail)
  })
  validateName()
  input.focus()
  input.select()
}
function importStatus(text, scanning) {
  const form = $('projectForm')
  form.setAttribute('aria-busy', String(scanning))
  for (const field of form.querySelectorAll('input, button[type="submit"]')) field.disabled = scanning
  const hint = $('nameHint')
  hint.textContent = text
  hint.classList.toggle('duplicate', !scanning)
}
function releaseImport() {
  const job = incoming
  incoming = null
  if (!job?.scanning) job?.doc?.loadingTask.destroy().catch(() => {})
}
async function intake(f) {
  if (!f || !account || switching || managing || activeScan || !(await flushed())) return
  releaseImport()
  const job = { file: f, analysis: importingDesign }
  importingDesign = null
  incoming = job
  try {
    if (f.size > 90 * 1024 * 1024) throw Error('Choose a file under 90 MB.')
    busy('Reading floor plan')
    if (/\.json$/i.test(f.name)) {
      if (job.analysis)
        throw Error('Choose a PDF or image for analysis. Open editable projects with Import plan.')
      job.copy = validate(JSON.parse(await f.text()))
      job.copy.key = crypto.randomUUID()
    } else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      job.doc = await openPdf(f)
    } else if (!/\.(png|jpe?g|webp)$/i.test(f.name))
      throw Error('Choose a PDF, JPG, PNG, WebP or SignalPlan project file.')
    if (incoming !== job || !modal.open || !account) {
      await job.doc?.loadingTask.destroy()
      return
    }
    const pages = job.doc?.numPages || 1
    const suggest = (page) => suggestedName(plans, f.name, job.copy?.name, page, pages)
    let suggestion = suggest(1)
    dialog('Name your project', nameForm(suggestion, { file: f.name, pages, ai: !!job.analysis }))
    const input = $('projectName')
    $('page')?.addEventListener('input', (e) => {
      const page = e.target.valueAsNumber
      if (input.value !== suggestion || !Number.isInteger(page) || page < 1 || page > pages) return
      input.value = suggestion = suggest(page)
      input.dispatchEvent(new Event('input'))
    })
    prepareName(null, (name) => createImport(job, name, pages > 1 ? checkInput('page') : 1))
  } catch (e) {
    if (incoming !== job) return
    releaseImport()
    throw e
  }
}
async function createImport(job, name, page) {
  if (!page || !account || incoming !== job || job.scanning) return
  job.scanning = true
  const { file, doc, copy, analysis } = job
  importStatus(copy ? 'Opening shared project…' : 'Scanning the drawing…', true)
  let result
  try {
    result = copy || (await mapFile(file, doc, page))
    if (!account || incoming !== job || !modal.open) return
    if (!copy) {
      const pref = savedPreferences(limits)
      if (analysis) analysis.apply(result)
      else if (pref) applyDesign(result, pref, '')
    }
    result.name = name
  } catch (e) {
    if (account && incoming === job && modal.open) {
      importStatus(e.message || 'Could not read this drawing. Try again or choose a different file.', false)
    }
    return
  } finally {
    job.scanning = false
    if (incoming !== job) doc?.loadingTask.destroy().catch(() => {})
  }
  releaseImport()
  openPlan(result, true)
  if (copy) return
  if (analysis) return analyzePlan(true)
  if (result.references?.length)
    notify(
      result.ppm
        ? 'Matched PDF dimensions. Check the proposed layout.'
        : 'Found printed dimensions. Review the highlighted measurements.',
    )
  else if (!result.scaleHint?.ratio && !result.dimensionLabels?.length) await analyzePlan(false)
}
let activeScan
function aiDialog(message = '') {
  dialog('Analyze with OpenAI', connectionPanel(p || emptyDesign, message))
}
function showDesign(importing = false) {
  dialog(importing ? 'Import with AI' : 'Design & AI', designForm(p || emptyDesign, importing))
  designChanged()
}
async function teamPanel() {
  const msg = hosted
    ? 'Hosted service enabled'
    : hosting()
      ? 'Sharing this computer’s helper'
      : paired()
        ? 'Team helper online'
        : 'Offline · Local calculations available'
  dialog(
    'Team workspace',
    '<div class="aiSetup">' +
      row('Work email', esc(account.email), 'accountEmail') +
      note('All projects and floor instructions are shared with signed-in teammates.') +
      row('OpenAI', 'GPT-6.3 Astra') +
      row('Service', msg) +
      btn('ai', 'Sparkles', 'Team AI connection', 'wide') +
      (admin
        ? '<details><summary>Always-on AI service</summary><p>Keep AI available when your computer is off. <a href="./signalplan-cloud.zip" download>Download Windows setup</a>, extract all files and run <b>Set up hosted AI.cmd</b> as the Firebase project administrator. Enter your OpenAI key at the Firebase secret prompt. Hosting and API charges may apply.</p><p>After setup, check the service below. This check does not submit a drawing.</p>' +
          btn(
            'toggleCloud',
            'Server',
            hosted ? 'Use the Windows helper' : 'Check and enable cloud AI',
            'wide',
          ) +
          '</details>'
        : '') +
      btn('signout', '', 'Sign out', 'wide') +
      '</div>',
  )
}
async function analyzePlan(ai) {
  if (!p.image || activeScan) return
  if (ai && !paired()) return aiDialog('The team connection changed. Reconnect and try again.')
  if (ai && !(await flushed())) return
  const start = p,
    controller = new AbortController()
  activeScan = controller
  const title = ai ? 'Reading the plan with OpenAI' : 'Reading dimension labels'
  dialog(
    title,
    `<div class="loader"></div><p id="scanStatus" class="muted" role="status">${ai ? 'Checking the drawing for measurements and equipment rooms…' : 'Looking for printed distances on this device…'}</p>${btn('cancelScan', 'X', 'Cancel', 'wide')}`,
  )
  const progress = (text) => {
    if ($('scanStatus')) $('scanStatus').textContent = text
  }
  try {
    const result = ai
      ? await readAI(p, controller.signal, revision)
      : await readLocal(p, progress, controller.signal)
    if (!result || p !== start || controller.signal.aborted || !$('scanStatus') || !modal.open) return
    modal.close()
    const props = result.suggestions
    const geometry = !!(
      props &&
      (props.walls.length ||
        props.racks.length ||
        props.rooms.length ||
        props.zones?.length ||
        props.omit?.length ||
        props.boundary)
    )
    if (!result.references.length && !geometry && !result.review?.length && !result.labels?.length) {
      setTool('scale')
      s.readNote =
        'No reliable length and endpoints found. Use a marked length, a known area or a clearer crop.'
      render()
      return
    }
    change(() => {
      reset()
      p.references = uniqueReferences([...(p.references || []), ...result.references])
      if (!ai && !p.ppm && p.suggestions && !p.suggestions.ai) {
        const old = p.suggestions
        p.suggestions = omitDimensionLines(p.suggestions, p.references, p.w, p.h)
        if (p.suggestions.outline && JSON.stringify(p.outline) === JSON.stringify(old.outline))
          p.outline = p.suggestions.outline
      }
      p.dimensionLabels = [
        ...new Set([
          ...(p.dimensionLabels || []),
          ...(result.labels || []),
          ...result.references.map((r) => r.label),
        ]),
      ].slice(0, 40)
      if (result.variableScale) p.variableScale = true
      if (ai) p.review = result.review || []
      if (geometry) {
        if (!props.walls.length && p.suggestions?.walls) props.walls = p.suggestions.walls
        if (!props.racks.length && p.suggestions?.racks) props.racks = p.suggestions.racks
        p.suggestions = props
      }
      s.view = 'drawing'
      if (p.ppm && !result.variableScale && !result.references.length) {
        if (geometry) suggestions()
      } else s.tool = 'scale'
      s.readNote = result.references.length
        ? 'Select a length to inspect it. Verify the scale and review any suggested features.'
        : 'Labels could not be matched to complete dimension lines. Choose a length under Quick reference or supply a reference.'
    })
    notify('Check the detected dimensions and features before planning.')
  } catch (e) {
    if (controller.signal.aborted || start !== p || !$('scanStatus')) return
    if (ai) aiDialog(e.message)
    else {
      modal.close()
      notify('Local scanning unavailable. Use the PDF, OpenAI or a known reference.')
    }
  } finally {
    activeScan = null
  }
}
function help() {
  dialog(
    'Planning a floor',
    `<ol><li><b>Import a map.</b> The planner checks dimension labels against their lines. Select a numbered length to inspect it. Confirm any estimated scale. For a scan, try local text recognition. You can also use a known width or two points.</li>
  <li><b>Review the drawing.</b> Trace a boundary if needed. Check detected lines, materials, racks and excluded areas.</li>
  <li><b>Mark MDFs and IDFs.</b> Click a room tool and then the map. Set rise, slack and patch lengths in Cabling.</li>
  <li><b>Choose an AP.</b> Check power, gain, target and mounting height. Run auto-placement. Drag or pin APs to refine.</li>
  <li><b>Check the result.</b> Click gaps or a cable run. Trace real bends and export a schedule and site report.</li></ol>
  <details><summary>What the measurements mean</summary><p>The spread compares the largest and smallest scale estimates in a matching group. It does not measure real-world accuracy. Printed dimensions can differ from a drawing marked NTS (not to scale). Verify a long reference on site. Selecting a numbered length zooms to its endpoints.</p></details>
  <details><summary>How signal estimates work</summary><p>A 5.2 GHz log-distance model uses the lower of AP transmit power and client EIRP, plus AP gain, minus reserve, 46.77 dB at 3.28 ft, distance loss and barrier losses. Distance includes the height difference. Path loss grows by 10 × n × log₁₀(distance in feet / 3.28084).</p>
  <p>AP-635 and AP-565EX use published 5 GHz peak gains. AP-634 needs an external gain after cable loss. Peak gain in every direction is optimistic. This model has no 3D antenna patterns, stock database, interference or capacity simulation.</p>
  <p>Walls and racks use editable assumptions. Samples exclude racks and omitted areas. The planner tests a grid against clearance, spacing, signal and reach. It favors new coverage and lower cable lengths. An AP left pinned may violate limits.</p></details>
  <details><summary>What the cable checks mean</summary><p>Automatic routes use the nearest marked room by horizontal plus vertical map distance. The two right-angle paths have the same length. We prefer fewer obstructions. Trace bends for tray routes. Review crossings and verify both limits on site.</p></details>
  <p class="muted">Scroll to zoom. Drag empty space to pan. Esc cancels a tool. Ctrl+Z undoes edits. Changes save to the shared team project. Wait for Shared · Saved before closing.</p>
  <p class="muted">SignalPlan · Avantor wireless lab</p>`,
  )
}
async function action(cmd) {
  const [id, arg, n] = cmd.split(':'),
    sel = s.selection,
    entry = sel && p?.[sel.kind]?.[sel.index]
  switch (id) {
    case 'close':
    case 'cancelScan':
      activeScan?.abort()
      modal.close()
      return
    case 'ai':
      return aiDialog()
    case 'design':
      return showDesign()
    case 'importAI':
      return showDesign(true)
    case 'loadDesign':
    case 'forgetDesign':
    case 'phrase':
      return designHelper(id, arg)
    case 'designConnection':
    case 'previewDesign':
    case 'saveDesign':
    case 'chooseAI':
    case 'analyzeDesign': {
      const design = readDesign(p || emptyDesign)
      if (!design) return
      if (id === 'chooseAI') {
        importingDesign = design
        $('file').click()
        return
      }
      if (design.changed) change(() => design.apply(p), true)
      if (id === 'designConnection') return aiDialog()
      if (id === 'analyzeDesign') return analyzePlan(true)
      modal.close()
      if (id === 'previewDesign') return autoPlan()
      notify('Design updated. Preview APs to replan unpinned locations.')
      return
    }
    case 'team':
      return teamPanel()
    case 'toggleCloud': {
      if (!admin) return
      if (!hosted) {
        busy('Checking hosted service')
        try {
          await hostedRead({ check: true }, AbortSignal.timeout(12000))
        } catch {
          return dialog(
            'Service not connected',
            note(
              'Deploy the signed-in signalplanRead function with its API secret first. You can use the team helper now.',
              'warn',
            ) + btn('ai', 'Sparkles', 'Team helper', 'wide'),
          )
        }
      }
      if (!hosted && hosting()) await disconnect()
      await sdk.set(path('hosted'), !hosted)
      return teamPanel()
    }
    case 'signout': {
      if (!(await flushed())) return
      await disconnect()
      await signOut()
      location.replace(location.pathname)
      return
    }
    case 'saveStatus':
      if (failure) return saveProblem()
      if (s.saved === 'New team version') return openShared(p.key)
      return projects()
    case 'retrySave':
      failure = null
      modal.close()
      drain()
      return
    case 'saveCopy': {
      if (writing) return
      pendingWrite = null
      failure = null
      return openPlan({ ...p, key: crypto.randomUUID(), name: p.name.slice(0, 90) + ' · Shared copy' }, true)
    }
    case 'confirmReload':
      return dialog(
        'Discard your unsaved changes?',
        note('This discards the edits in this tab and returns to the team’s last saved version.', 'warn') +
          btn('doReload', '', 'Discard edits', 'wide danger') +
          btn('close', '', 'Cancel', 'wide'),
      )
    case 'doReload': {
      if (plans.find((r) => r.id === p?.key)?.trashed) {
        pendingWrite = null
        failure = null
        return handleRemoteTrash()
      }
      const data = await sharedRead(p.key)
      pendingWrite = null
      failure = null
      return openPlan(data.plan, false, data.revision)
    }
    case 'migrate':
      return migrate(arg)
    case 'migrateAll':
      return migrate()
    case 'pair': {
      const code = $('pairCode').value.trim()
      busy('Connecting to this computer')
      try {
        await connect(code)
        if (modal.open) aiDialog()
      } catch (e) {
        if (modal.open) aiDialog(e.message)
      }
      return
    }
    case 'disconnect':
      await disconnect()
      modal.close()
      return notify('Disconnected from the helper. Close its window to stop it.')
    case 'ocr':
    case 'readAI':
      return analyzePlan(id === 'readAI')
    case 'reference': {
      s.refIndex = Number(arg)
      s.pending = []
      const { a, b } = p.references[s.refIndex]
      const f = fitBox(p, stage, 1, { x: 0, y: 0 })
      s.zoom = clamp(
        0.48 * Math.min(f.w / (Math.abs(a.x - b.x) || 1), f.h / (Math.abs(a.y - b.y) || 1)),
        1,
        10,
      )
      const next = fitBox(p, stage, s.zoom, { x: 0, y: 0 })
      s.pan = { x: (a.x + b.x - next.w) / 2 - next.x, y: (a.y + b.y - next.h) / 2 - next.y }
      break
    }
    case 'allRefs':
      fitPlan(true)
      break
    case 'keepScale':
      fitPlan()
      afterScale()
      break
    case 'knownLabel':
      s.known = inFeet(parseLength(p.dimensionLabels[arg]), 4)
      s.unit = 'ft'
      render(false, true)
      return notify('Click both ends of that length on the drawing.')
    case 'adoptScale':
    case 'singleScale': {
      const evidence = scaleEvidence(p)
      const ref = evidence.refs[s.refIndex]
      const one = id === 'singleScale'
      if (!one && evidence.conflict) return
      const group = one ? [ref] : evidence.group
      const source =
        [...new Set(group.map((t) => t.origin))].join(' + ') +
        ' · ' +
        group.length +
        ' dimension' +
        (group.length > 1 ? 's' : '') +
        (evidence.blocked ? ' · NTS estimate' : '')
      return setScale(one ? ref.ppm : evidence.ppm, source)
    }
    case 'help':
      help()
      return
    case 'projects':
      return projects()
    case 'refresh':
      return projects(true, '', showTrash)
    case 'trashList':
      return projects(false, '', true)
    case 'rename':
    case 'trash':
      return promptProject(id, arg, n)
    case 'moveToTrash':
      return manageProject('trash', arg, n)
    case 'restore':
      return manageProject('restore', arg, n)
    case 'import':
      return importing()
    case 'choose':
      $('file').click()
      return
    case 'open':
      return openShared(arg)
    case 'sample':
      if (await flushed()) return openPlan(sample(), true)
      return
    case 'export':
      return dialog(
        'Export plan',
        menu('print', 'Printer', 'Print or save PDF', 'Coverage map, routes and AP schedule') +
          menu('csv', 'Sheet', 'Cable schedule', 'CSV for installers and spreadsheets') +
          menu('json', 'FileJson', 'Editable project', 'JSON backup with drawing and settings') +
          note('Files include floor plan details. Share only with the intended team.'),
      )
    case 'csv':
      modal.close()
      return csv(p, s)
    case 'json':
      modal.close()
      return download(p, 'signalplan.json', JSON.stringify(p), 'application/json')
    case 'print':
      modal.close()
      return report(p, s)
    case 'home':
      home()
      break
    case 'settings':
    case 'wireFAQs':
    case 'issues':
      reset()
      s.panel = id
      break
    case 'tool':
      return setTool(arg)
    case 'pick':
      return pick(arg, Number(n))
    case 'view':
    case 'drawing':
      reset()
      s.view = arg || 'drawing'
      s.layer = 'all'
      break
    case 'togglePins':
      s.showPins = !s.showPins
      break
    case 'layer':
      s.layer = s.layer === 'gaps' ? 'all' : 'gaps'
      break
    case 'undo':
      return step(true)
    case 'redo':
      return step(false)
    case 'in':
    case 'out':
      return zoom(id === 'in' ? 1.25 : 0.8)
    case 'fit':
      fit()
      break
    case 'auto':
      return autoPlan()
    case 'apply':
      modal.close()
      side.classList.add('animate')
      return change(() => {
        p.aps = preview
        reset()
        s.view = 'coverage'
        s.layer = 'all'
        map.classList.remove('reveal')
        void map.getBoundingClientRect()
        map.classList.add('reveal')
      })
    case 'useHint':
      return setScale(
        (p.scaleHint.pxPerPoint * 72) / (0.0254 * p.scaleHint.ratio),
        'PDF 1:' + p.scaleHint.ratio,
      )
    case 'ratio': {
      const r = checkInput('ratio')
      if (r) setScale((p.scaleHint.pxPerPoint * 72) / (0.0254 * r), 'Sheet 1:' + r)
      return
    }
    case 'measure': {
      const d = checkInput('known')
      if (!d) return
      if (['sqft', 'sqm'].includes(s.unit)) {
        const r = s.pending.length === 2 ? box(...s.pending) : null
        const squarePixels = r ? r.w * r.h : area(p.outline)
        if (squarePixels < 1) return notify('Select opposite corners of the room.')
        return setScale(Math.sqrt(squarePixels / (s.unit === 'sqft' ? d * 0.09290304 : d)), 'Area reference')
      }
      const span = s.pending.length === 2 ? distance(...s.pending) : bounds(p.outline).w
      return setScale(
        span / (d * { m: 1, ft: 0.3048, in: 0.0254, mm: 0.001 }[$('unit').value]),
        s.pending.length === 2 ? 'Two points' : 'Known width',
      )
    }
    case 'resetPoints':
      s.pending = []
      break
    case 'backPoint':
      s.pending.pop()
      break
    case 'rectOutline':
      s.pending = rectPoints(box(...s.pending))
      return finish()
    case 'finish':
      return finish()
    case 'detect': {
      if (!p.suggestions) {
        const image = new Image()
        image.src = p.image
        await image.decode()
        p.suggestions = scan(image)
        for (const r of p.suggestions.racks) Object.assign(r, rackStyle(p.cfg))
      }
      reset()
      suggestions()
      break
    }
    case 'acceptDetect':
    case 'skipDetect':
      change(() => {
        if (id === 'acceptDetect') {
          if (s.useWalls) p.walls.push(...p.suggestions.walls.filter((_, i) => !s.rejected.has('walls' + i)))
          if (s.useRacks) p.racks.push(...p.suggestions.racks.filter((_, i) => !s.rejected.has('racks' + i)))
          if (s.useZones)
            p.zones.push(...(p.suggestions.zones || []).filter((_, i) => !s.rejected.has('zones' + i)))
          if (s.useOmit)
            p.omit.push(
              ...(p.suggestions.omit || [])
                .filter((_, i) => !s.rejected.has('omit' + i))
                .map((r) => ({ ...r, mountOnly: true })),
            )
          if (s.useBoundary && p.suggestions.boundary) p.outline = p.suggestions.boundary
          if (s.useRooms)
            (p.suggestions.rooms || []).forEach(({ x, y, kind }, i) => {
              if (s.rejected.has('rooms' + i)) return
              let n = 1
              while (p.rooms.some((r) => r.id === kind + n)) n++
              p.rooms.push({ x, y, id: kind + n })
            })
        }
        delete p.suggestions
        reset()
        if (!p.ppm) s.tool = 'scale'
        else if (!p.rooms.length) {
          s.view = 'cabling'
          s.tool = 'MDF'
        } else s.view = 'coverage'
      })
      if (id === 'acceptDetect' && p.ppm && p.rooms.length && radio(p)) return autoPlan()
      return
    case 'lock':
      return change(() => (entry.locked = !entry.locked))
    case 'route': {
      const r = s.wires[sel.index].room
      reset()
      s.tool = 'route'
      s.routeIndex = sel.index
      s.pending = [r]
      s.view = 'cabling'
      break
    }
    case 'clearRoute':
      return change(() => {
        delete entry.via
        delete entry.room
      })
    case 'delete':
      return change(() => {
        if (sel.kind === 'rooms')
          for (const ap of p.aps)
            if (ap.room === entry.id) {
              delete ap.room
              delete ap.via
            }
        p[sel.kind].splice(sel.index, 1)
        reset()
      })
  }
  render()
}
document.addEventListener('click', (e) => {
  const actionId = e.target.closest('[data-act]')?.dataset.act
  if (actionId) action(actionId).catch(fail)
})
bindBackdrop(modal, () => editingProject() || managing || activeScan || $('design'))
modal.addEventListener('cancel', (e) => {
  if (!$('projectForm')) return
  e.preventDefault()
  if (!incoming?.scanning) {
    $('nameHint').textContent = incoming
      ? 'Use Cancel to discard this import.'
      : 'Use Cancel to keep the original name.'
  }
})
modal.addEventListener('change', (e) => {
  if (e.target.id.startsWith('pref-')) designChanged(e.target.id.slice(5))
})
modal.addEventListener('input', (e) => {
  if (e.target.id === 'siteNotes') designChanged()
  if (e.target.id === 'teamUrl') e.target.setCustomValidity('')
})
$('file').addEventListener('cancel', () => {
  importingDesign = null
})
modal.addEventListener('close', () => {
  if (modal.open) return
  importingDesign = null
  activeScan?.abort()
  releaseImport()
})
$('file').addEventListener('change', (e) => {
  const f = e.target.files[0]
  e.target.value = ''
  intake(f).catch(fail)
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  if (!e.dataTransfer.types.includes('Files')) return
  if (editingProject()) {
    e.dataTransfer.dropEffect = 'none'
    return
  }
  stage.classList.add('dragover')
})
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) stage.classList.remove('dragover')
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  if (!e.dataTransfer.types.includes('Files')) return
  stage.classList.remove('dragover')
  if (editingProject()) return
  intake(e.dataTransfer.files[0]).catch(fail)
})
side.addEventListener('change', (e) => {
  const input = e.target,
    key = input.id,
    sel = s.selection,
    q = sel && p[sel.kind][sel.index]
  if (key === 'unit') {
    s.unit = input.value
    s.known = $('known').value
    render(false, true)
    return
  }
  if (['useWalls', 'useRacks', 'useZones', 'useOmit', 'useRooms', 'useBoundary'].includes(key)) {
    s[key] = input.checked
    render(false, true)
    return
  }
  if (key === 'mountOnly') {
    if (q) change(() => (q.mountOnly = input.checked))
    else s.mountOnly = input.checked
    return
  }
  if (key === 'assign')
    return change(() => {
      q.room = input.value
      delete q.via
    })
  if (key === 'material' || key === 'loss') {
    const dest = q || s
    if (key === 'loss' && checkInput(key) === null) return
    const fn = () => {
      if (key === 'material') {
        dest.material = input.value
        dest.loss = materials[input.value]
      } else dest.loss = input.valueAsNumber
    }
    if (q) change(fn, true)
    else {
      fn()
      render(false, true)
    }
  }
  if (!input.hasAttribute('data-cfg')) return
  if (!input.reportValidity()) {
    input.value = input.hasAttribute('data-feet') ? inFeet(p.cfg[key]) : (p.cfg[key] ?? '')
    return
  }
  change(() => {
    if (input.hasAttribute('data-feet')) {
      p.cfg[key] = clamp(fromFeet(input.valueAsNumber), ...limits[key])
    } else p.cfg[key] = key === 'model' ? input.value : input.valueAsNumber
  }, true)
})
function point(e) {
  const r = map.getBoundingClientRect()
  return {
    x: clamp(frame.x + (e.clientX - r.left) * frame.unit, 0, p.w),
    y: clamp(frame.y + (e.clientY - r.top) * frame.unit, 0, p.h),
  }
}
function zoom(factor, event) {
  const old = frame,
    ratio = clamp(s.zoom * factor, 0.55, 10) / s.zoom
  s.zoom *= ratio
  const next = fitBox(p, stage, s.zoom, s.pan)
  const r = stage.getBoundingClientRect()
  const x = event ? event.clientX - r.left : old.w / old.unit / 2,
    y = event ? event.clientY - r.top : old.h / old.unit / 2
  s.pan.x += old.x - next.x + x * (old.unit - next.unit)
  s.pan.y += old.y - next.y + y * (old.unit - next.unit)
  paint()
  $('zoom').innerHTML = bars(p, s).zoom
}
map.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY, -180, 180) * 0.0016), e)
  },
  { passive: false },
)
map.addEventListener('pointerdown', (e) => {
  if ((e.button !== 0 && e.button !== 1) || drag) return
  const el = e.target.closest('[data-kind]'),
    kind = el?.dataset.kind
  drag = {
    el,
    kind,
    i: Number(el?.dataset.index),
    x: e.clientX,
    y: e.clientY,
    id: e.pointerId,
    pan: { ...s.pan },
    moved: false,
    move: ['rooms', 'aps'].includes(kind),
    allowPan: (!el && ['select', 'pan'].includes(s.tool)) || e.button === 1,
  }
  map.setPointerCapture(e.pointerId)
})
map.addEventListener('pointermove', (e) => {
  const q = point(e)
  if (!drag) {
    const a = s.pending.at(-1)
    if (a && !(s.tool === 'scale' && s.pending.length === 2))
      $('rubber').setAttribute(
        'd',
        ['racks', 'zones', 'omit'].includes(s.tool) ||
          (s.tool === 'scale' && ['sqft', 'sqm'].includes(s.unit))
          ? `M${a.x} ${a.y}H${q.x}V${q.y}H${a.x}Z`
          : `M${a.x} ${a.y}L${q.x} ${q.y}`,
      )
    return
  }
  if (drag.id !== e.pointerId) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  drag.moved ||= Math.hypot(dx, dy) > 4
  if (!drag.moved) return
  if (drag.move)
    drag.el.setAttribute('transform', `translate(${q.x} ${q.y}) scale(${clamp(frame.unit, 0.35, 3.8)})`)
  else if (drag.allowPan) {
    s.pan = { x: drag.pan.x - dx * frame.unit, y: drag.pan.y - dy * frame.unit }
    resize()
  }
})
map.addEventListener('pointercancel', () => {
  drag = null
  paint()
})
map.addEventListener('pointerup', (e) => {
  if (!drag || drag.id !== e.pointerId) return
  const d = drag,
    q = point(e)
  drag = null
  if (d.moved && d.move) {
    change(() => {
      const item = p[d.kind][d.i]
      Object.assign(item, q)
      if (d.kind === 'aps') item.locked = true
      s.selection = { kind: d.kind, index: d.i }
    })
  } else if (!d.moved) {
    if (d.el?.classList.contains('candidate')) {
      const id = d.kind + d.i
      if (s.rejected.has(id)) s.rejected.delete(id)
      else s.rejected.add(id)
      render(false, true)
    } else if (s.proposals) return
    else if (d.el) pick(d.kind, d.i)
    else addPoint(q)
  }
})
document.addEventListener('keydown', (e) => {
  if (!p || modal.open || e.target.closest('input,textarea,select')) return
  const key = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (['z', 'y'].includes(key)) {
      e.preventDefault()
      step(key === 'z' && !e.shiftKey)
    }
    return
  }
  if (e.altKey) return
  if (e.key === 'Escape') {
    home()
    render()
    return
  }
  if (e.key === 'Enter' && e.target.dataset.kind) return pick(e.target.dataset.kind, +e.target.dataset.index)
  if (e.key === 'Enter' && e.target === map) return finish()
  const def = toolDefs.find((a) => a[2].toLowerCase().endsWith('(' + key + ')'))
  if (def) setTool(def[0])
})
side.addEventListener('animationend', (e) => {
  if (e.animationName === 'draw') side.classList.remove('animate')
})
map.addEventListener('animationend', (e) => {
  if (e.animationName === 'pin') map.classList.remove('reveal')
})
new ResizeObserver(() => {
  if (p) paint()
}).observe(stage)
let stopAccess, stopHosted
function welcome(warning = '') {
  $('top').innerHTML =
    avantorLogo + '<span class="loading" role="status">SignalPlan · Opening projects…</span>'
  $('top').hidden = true
  $('emptyWorkspace').hidden = true
  document.querySelector('main').inert = true
  document.querySelector('main').hidden = true
  modal.close()
  showSignIn(warning)
}
function endSession(warning = '') {
  loadGeneration++
  releaseImport()
  unsubscribeList?.()
  stopHosted?.()
  stopAccess?.()
  disconnect().catch(() => {})
  p = null
  plans = []
  previous = []
  history = []
  future = []
  revision = 0
  failure = null
  pendingWrite = null
  map.innerHTML = ''
  side.innerHTML = ''
  $('paper').innerHTML = ''
  modal.innerHTML = ''
  welcome(warning)
}
async function init(warning, user) {
  if (!user) return endSession(warning)
  openingWorkspace()
  try {
    const requested = new URL(location.href).searchParams.get('project')
    plans = await sharedList()
    if (!plans.length) {
      await seedLegacy()
      plans = await sharedList()
    }
    if (admin) previous = await previousDrafts().catch(() => [])
    if (user !== account) return
    const old = previous.filter((x) => !alreadyShared(x))
    $('login').hidden = true
    $('top').hidden = false
    document.querySelector('main').hidden = false
    observeHost()
    stopHosted = watch('hosted', setHosted)
    const current = activePlans()
    const deletedLink = plans.some((r) => r.id === requested && r.trashed)
    if (current.length) {
      const rec = current.find((r) => r.id === requested) || current[0]
      await openShared(rec.id, true)
    } else emptyWorkspace()
    if (deletedLink) await projects(false, 'This project is in Trash. Restore it to open it.', true)
    else if (!current.length || old.length) await projects()
    unsubscribeList = watchList(
      (items) => {
        plans = items
        projectRows()
        handleRemoteTrash()
        const r = items.find((item) => item.id === p?.key)
        if (
          r &&
          !r.trashed &&
          r.revision > revision &&
          !writing &&
          !pendingWrite &&
          !switching &&
          !managing
        ) {
          if (modal.open || s.pending.length || drag || s.selection || s.tool !== 'select') {
            updateStatus('New team version')
            return
          }
          const key = p.key
          sharedRead(key)
            .then((item) => {
              if (
                key === p?.key &&
                !switching &&
                !managing &&
                !writing &&
                !pendingWrite &&
                !modal.open &&
                !drag &&
                !s.pending.length &&
                item.revision > revision
              ) {
                const view = s.view,
                  pan = s.pan,
                  zoom = s.zoom
                openPlan(item.plan, false, item.revision)
                Object.assign(s, { view, pan, zoom })
                render()
                notify('Updated from the team.')
              }
            })
            .catch(() => updateStatus('New team version'))
        }
      },
      () => endSession('Workspace access changed. Please sign in again.'),
    )
    stopAccess = watchConnectivity()
  } catch (e) {
    endSession('Could not open the shared workspace. ' + e.message)
  }
}
function watchConnectivity() {
  return sdk.onValue(sdk.ref(db, '.info/connected'), (snapshot) => {
    if (!p) return
    if (!snapshot.val()) updateStatus('Offline · Keep open')
    else if (!writing && !pendingWrite && revision) updateStatus('Shared · Saved')
  })
}
listen(init).catch(() => showSignIn('Sign-in is unavailable. Check your connection and reload.', false))
