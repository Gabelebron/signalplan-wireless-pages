import {
  clamp,
  defaults,
  editEquipment,
  useArea,
  materials,
  box,
  bounds,
  area,
  rectPoints,
  validOutline,
  distance,
  checkAll,
  cable,
  survey,
  radio,
  allowed,
} from './engine.mjs'
import { openPdf, mapFile, validate, scan, limits } from './imports.mjs'
import { orientUnfinished, turnPlan } from './orientation.mjs'
import { verifyDimensionLines } from './line-check.mjs'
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
  layoutNames,
} from './ui.mjs'
import { inFeet, fromFeet } from './units.mjs'
import { scaleEvidence, parseLength, mergeReferences } from './dimensions.mjs'
import { omitDimensionLines, recheckDrawing } from './sheet.mjs'
import { heightForm, readHeights, refreshHeights, sheetNotes, canEnterUpright, uprightForm } from './height-ui.mjs'
import { readSheetHeights, withSheetReadings, enteredUpright } from './sheet-heights.mjs'
import { heightSettings, mountProfile } from './heights.mjs'
import { mergeLegends } from './rack-legend.mjs'
import {
  applyHeightReadings,
  paired,
  connect,
  disconnect,
  readAI,
  readLocal,
  scanExterior,
  scanSheetHeights,
  recoverAnalysis,
  recoverRackLegend,
} from './analysis.mjs'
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
import {
  calculateLayout,
  editProposal,
  selectDensity,
  featureSelection,
  nextRoom,
  prepareLayout,
  readyForPreview,
  hasAnalysis,
  pendingLayout,
  withFeatures,
} from './planning.mjs'
import { layoutReview } from './preview.mjs'
import { mapName, mapTitle, projectId, projectGroups, mapsFor, assignMap, importEntries } from './maps.mjs'
import { nameForm, mapList, projectList, suggestedName, nameInUse, confirmTrash } from './catalog.mjs'
import {
  sharedList,
  sharedRead,
  sharedWrite,
  updateListing,
  previousDrafts,
  seedLegacy,
  watchList,
  syncStatus,
} from './projects.mjs'

const $ = (key) => document.getElementById(key)
const map = $('map'),
  stage = $('stage'),
  modal = $('modal'),
  side = $('panelContent')
let incoming,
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
  connected,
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
function mapInfo() {
  s.mapCount = p ? mapsFor(plans, projectId(p)).length || 1 : 0
  s.aiConnected = paired()
}
function currentStatus() {
  return syncStatus({ connected, writing, pending: pendingWrite, failure, revision,
    latest: plans.find((item) => item.id === p?.key) })
}
function updateStatus(status = currentStatus()) {
  mapInfo()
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
  updateStatus()
  const snapshot = pendingWrite,
    owner = account,
    version = revision
  pendingWrite = null
  // Register our own write before Firebase echoes the catalog update to watchList.
  const task = Promise.resolve()
    .then(() => {
      if (owner === account && writing === task) return sharedWrite(snapshot, version)
    })
    .then((n) => {
      if (writing !== task || owner !== account || p?.key !== snapshot.key) return
      revision = n
      if (s.recoveredLegend && snapshot.rackLegend) {
        s.recoveredLegend = false
        side.querySelector('[data-act="saveRackLegend"]')?.remove()
      }
      rememberPlan()
    })
    .catch((e) => {
      if (writing !== task || owner !== account || p?.key !== snapshot.key) return
      pendingWrite ??= snapshot
      failure = e
      updateStatus('Save failed')
      if (!modal.open) saveProblem()
      else notify('Not saved. Click Save failed to resolve it.')
    })
    .finally(() => {
      if (writing !== task) return
      writing = null
      if (pendingWrite && !failure) drain()
      else if (p && owner === account) {
        updateStatus()
        handleRemoteTrash()
      }
    })
  writing = task
  return writing
}
async function flushed() {
  if (connected === false && (writing || pendingWrite) && !failure) {
    await action('saveStatus')
    return false
  }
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
  if (writing || pendingWrite || managing || editingProject() || (modal.open && preview?.base === p && p)) {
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
  if (p.image && !p.aps.length) {
    s.panel = 'setup'
    s.view = 'drawing'
    s.showPins = true
    return
  }
  if (!p.ppm && s.view === 'coverage') s.view = 'drawing'
}
function fit() {
  s.zoom = 1
  s.pan = { x: 0, y: 0 }
  s.refIndex = null
}
function fitPlan(showScale = false) {
  fit()
  const evidence = showScale ? scaleEvidence(p) : null
  const footprint = (!p.aps.length && p.suggestions?.boundary) || p.outline
  if (
    !p.planPanel &&
    !p.suggestions?.enclosed &&
    !evidence?.scanEstimate &&
    !p.suggestions?.boundary &&
    !p.references?.some((r) => r.assumed)
  )
    return
  const visible = evidence?.supplemental ? evidence.group : p.references || []
  const refs = showScale ? visible.flatMap((r) => [r.a, r.b]) : []
  const b = bounds([...footprint, ...refs, ...p.rooms]),
    target = fitBox(p, stage, 1, s.pan)
  const ratio = Math.min(target.usableWidth / b.w, target.usableHeight / b.h)
  s.zoom = clamp(0.98 * target.unit * ratio, 1, 6)
  s.pan = { x: b.x + b.w / 2 - p.w / 2, y: b.y + b.h / 2 - p.h / 2 }
}
async function readFloor(id, progress, cancel) {
  const item = await sharedRead(id)
  // Refinement is a view-time suggestion. Reading a project never writes it.
  const oriented = await orientUnfinished(item.plan).then(validate).catch(() => item.plan)
  let plan = await recheckDrawing(oriented).catch(() => oriented)
  plan = await verifyDimensionLines(plan).catch(() => plan)
  const recovery = cancel ? AbortSignal.any([cancel, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000)
  plan = await recoverAnalysis(plan, progress, recovery).catch(() => plan)
  const missing = (plan.racks.length ? plan.racks : plan.suggestions?.racks || [])
    .some(r => !r.rackHeight && !r.readHeight)
  const before = plan.rackLegend
  if (!recovery.aborted && !scaleEvidence(plan)?.areaEstimate && missing && !plan.legendScanned &&
      !plan.sheetHeights?.groups.rack && !plan.heightEvidence?.rack) {
    const scan = new AbortController()
    const timer = setTimeout(() => scan.abort(), 25000)
    try {
      plan = await recoverRackLegend(plan, progress, cancel ? AbortSignal.any([scan.signal, cancel]) : scan.signal).catch(() => plan)
    } finally {
      clearTimeout(timer)
    }
  }
  return { ...item, plan, recovered: before !== plan.rackLegend }
}
function openPlan(plan, fresh = false, version = 0, recovered = false) {
  s.recoveredLegend = recovered
  s.reviewFor = s.previewFor = null
  preview = null
  $('emptyWorkspace').hidden = true
  document.querySelector('main').hidden = false
  revision = version
  failure = null
  p = plan
  p.zones ??= []
  reset()
  fitPlan(!p.ppm && !p.suggestions?.boundary)
  history = []
  future = []
  s.layer = 'all'
  s.view = 'coverage'
  s.showPins = true
  if (p.image && !p.aps.length) home()
  else if (!p.ppm) {
    s.view = 'drawing'
    s.tool = 'scale'
  }
  s.saved = fresh ? 'Saving to team…' : currentStatus()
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
  const previousTurns = p.drawingTurns
  p = source.pop()
  home()
  if (p.drawingTurns !== previousTurns) fitPlan()
  persist()
  render(true)
}
function resize() {
  frame = fitBox(p, stage, s.zoom, s.pan)
  s.compact = frame.compact
  map.setAttribute('viewBox', frame.view)
}
function paint() {
  resize()
  map.innerHTML = svgContents(p, s, frame.unit)
  map.dataset.tool = s.tool
  const hints = {
    scale:
      !s.pending.length && (p.references?.length || scaleEvidence(p)?.areaEstimate)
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
  mapInfo()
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
    delete s.rackHeight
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
  if (s.reviewFor !== p.suggestions) {
    s.reviewFor = p.suggestions
    Object.assign(s, featureSelection(p))
  }
}
function afterScale() {
  reset()
  if (
    p.suggestions &&
    (p.suggestions.walls.length ||
      p.suggestions.racks.length ||
      p.suggestions.spaces?.length ||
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
    if (p.image && !p.aps.length) home()
    else afterScale()
  })
  if (pendingLayout(p) || s.previewFor === p) return autoPlan().catch(fail)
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
    if (s.panel === 'setup' || (s.selection && !p.aps.length && p.image)) home()
    else reset()
    if (inspect && s.view === 'coverage' && s.stats && allowed(p, q)) {
      const rf = radio(p)
      const ranked = p.aps
        .map((a, i) => ({ i, db: rf.predict(a, q), d: distance(a, q) / p.ppm, loss: rf.loss(a, q) }))
        .sort((a, b) => b.db - a.db)
      s.probe = { q, ranked }
    }
    render()
    return
  }
  if (t === 'pan') return
  if (t === 'MDF' || t === 'IDF') {
    change(() => {
      p.rooms.push(nextRoom(p.rooms, t, q))
      if (p.suggestions && s.reviewFor === p.suggestions) s.useRooms = false
      if (!p.aps.length && p.image) home()
      else {
        reset()
        s.view = 'cabling'
      }
    })
    s.previewFor = null
    notify(
      t +
        ' added. ' +
        (!p.aps.length
          ? hasAnalysis(p)
            ? 'Review the layout to see cable runs.'
            : 'Add more rooms or choose an analysis.'
          : !p.ppm
            ? 'Set the scale to check runs.'
            : 'Cable runs recalculated.'),
    )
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
              : { ...r, ...mat, ...(s.rackHeight ? { rackHeight: s.rackHeight } : {}) },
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
      p.manualBoundary = true
      if (p.suggestions) delete p.suggestions.boundary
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
let placement
function calculateInBackground(plan, signal) {
  // Leave the drawing on the main thread. The search only needs geometry.
  return new Promise((resolve, reject) => {
    let worker
    const cancel = () => finish(null)
    function finish(result, error) {
      signal.removeEventListener('abort', cancel)
      worker?.terminate()
      if (error) return reject(Error(error))
      if (result) result.floor.image = plan.image
      resolve(result)
    }
    function fallback() {
      if (signal.aborted) return
      try {
        finish(calculateLayout(plan))
      } catch (e) {
        finish(null, e.message)
      }
    }
    try {
      worker = new Worker(new URL('./placement-worker.mjs?v=36', import.meta.url), { type: 'module' })
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = ({ data }) => finish(data.layout, data.error)
      worker.onerror = (e) => {
        e.preventDefault()
        fallback()
      }
      worker.postMessage({ ...plan, image: '' })
    } catch {
      fallback()
    }
  })
}
function drawPreview(keep = false) {
  const scroll = keep ? modal.querySelector('.previewInfo')?.scrollTop : 0
  dialog(hasAnalysis(p) ? 'Review layout' : 'Review proposed layout', layoutReview(p, preview, s.stats))
  if (scroll) modal.querySelector('.previewInfo').scrollTop = scroll
}
async function autoPlan(extraRooms, view = 'coverage', goal, mode, heights) {
  const base = p
  const previous = preview?.base === base ? preview : null
  const resume = s.previewFor === base ? s.previewOptions : null
  const preference = mode ?? previous?.density ?? resume?.density
  if (!extraRooms) extraRooms = resume?.rooms || []
  goal ??= previous?.floor.cfg.redundancy ?? resume?.goal
  s.previewFor = null
  s.previewOptions = null
  const plan = prepareLayout(base, s.reviewFor === base.suggestions && base.suggestions ? s : undefined, goal)
  if (!plan) {
    setTool('scale')
    return notify('Confirm one printed distance before placing APs.')
  }
  heights ??= previous?.floor.cfg.heights ?? resume?.heights
  if (heights) plan.cfg = { ...plan.cfg, heights }
  const pins = previous?.floor.aps.filter((a) => a.locked) ?? resume?.pins
  if (pins) {
    // Keep the original alternative available when changing rooms or goals.
    // A correction at a new position takes precedence over that alternative.
    const matches = (a, b) => a.id === b.id && a.x === b.x && a.y === b.y
    plan.aps = pins.every((pin) => plan.aps.some((a) => matches(a, pin)))
      ? plan.aps.map((a) => pins.find((pin) => matches(a, pin)) ?? a)
      : pins
  }
  if (extraRooms.length) {
    plan.rooms = [...plan.rooms]
    extraRooms = extraRooms.map((q) => {
      const room = nextRoom(plan.rooms, q.id.slice(0, 3), q)
      plan.rooms.push(room)
      return room
    })
  }
  placement?.abort()
  const job = new AbortController()
  placement = job
  dialog(
    'Calculating AP positions',
    '<div class="loader"></div><p class="muted" role="status">Comparing AP counts and placements. Checking ' +
      plan.walls.length +
      ' walls and ' +
      plan.racks.length +
      ' rack rows for ' +
      (useArea(plan.cfg) ? 'indoor' : esc(plan.cfg.model)) +
      ' coverage. ' +
      (plan.rooms.length
        ? 'Testing cable reach from ' +
          plan.rooms.length +
          ' marked room' +
          (plan.rooms.length === 1 ? '' : 's') +
          '.'
        : 'You can add your MDF in the preview.') +
      '</p>' +
      btn('close', 'X', 'Cancel', 'wide'),
  )
  let proposal
  try {
    proposal = await calculateInBackground(plan, job.signal)
  } finally {
    if (placement === job) placement = null
  }
  if (job.signal.aborted || !modal.open || base !== p || !account || !modal.querySelector('.loader')) return
  if (!proposal) {
    if (preview?.base === base && heights && heights !== previous?.floor.cfg.heights) {
      return editHeights(
        { ...plan, cfg: { ...plan.cfg, heights } },
        'No eligible mounts at those heights. Check the values or go back to review cable reach.',
      )
    }
    if (preview?.base === base && extraRooms.length) {
      preview.error = 'No APs could reach this room. Try another location or check the cable settings.'
      return drawPreview()
    }
    return dialog(
      'No eligible mounts',
      note('Check scale, clearance, antenna settings and cable reach. Try moving or adding an IDF.', 'warn') +
        btn('designHeights', 'SlidersHorizontal', 'Check heights', 'primary wide') +
        btn('close', 'ArrowLeft', 'Review plan', 'wide'),
    )
  }
  showDensity(
    { ...proposal, base, view, extraRooms, listOpen: previous?.listOpen || false },
    preference ?? proposal.density,
  )
}
function showDensity(proposal, preference, keep = false) {
  preview = selectDensity(proposal, preference)
  preview.heat = heatImage(preview.stats, preview.floor.cfg.target)
  preview.error = ''
  drawPreview(keep)
}
function openPreviewAP(index) {
  if (!preview || preview.base !== p || preview.marking || !preview.floor.aps[index]) return
  preview.selection = { kind: 'aps', index }
  preview.listOpen = true
  drawPreview()
  const field = modal.querySelector('[data-ap-index="' + index + '"][data-ap-field="model"]')
  field?.closest('.apCard')?.scrollIntoView({ block: 'center' })
  field?.focus({ preventScroll: true })
}
function markPreview(e, svg) {
  if (!preview?.marking || preview.base !== p) return
  const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse())
  const plan = preview.floor
  if (q.x < 0 || q.y < 0 || q.x > p.w || q.y > p.h || !allowed(plan, q)) {
    preview.error = 'Choose a clear point inside the floor, away from rack footprints.'
    return drawPreview()
  }
  const room = nextRoom(plan.rooms, preview.marking, q)
  return autoPlan([...preview.extraRooms, room], 'cabling').catch(fail)
}
async function openShared(id, ready = false) {
  if (!ready && !(await flushed())) return
  const token = ++loadGeneration
  switching = true
  try {
    dialog(
      'Opening shared project',
      '<div class="loader"></div><p id="openStatus" class="muted" role="status">Loading the drawing…</p>',
    )
    const status = $('openStatus')
    const loading = new AbortController()
    const skip = document.createElement('button')
    skip.className = 'link'
    skip.textContent = 'Skip local scan'
    skip.onclick = () => { loading.abort(); skip.remove() }
    const item = await readFloor(id, (text) => {
      if (loading.signal.aborted) return
      if (!skip.isConnected) status.after(skip)
      status.textContent = 'Checking saved analysis on this device · ' + text
    }, loading.signal)
    if (token === loadGeneration && account) {
      openPlan(item.plan, false, item.revision, item.recovered)
      if (pendingLayout(p)) await autoPlan().catch(fail)
    }
  } finally {
    switching = false
  }
}

const activePlans = () => plans.filter((r) => !r.trashed)
let showTrash = false,
  managing = false
function projectRows() {
  const maps = $('mapRows')
  if (maps && modal.open) maps.innerHTML = mapList(mapsFor(plans, maps.dataset.group), p?.key)
  const target = $('projectRows')
  if (!target || !modal.open) return
  // Retire confirmations (including Undo) when the team changes that record.
  const banner = modal.querySelector('.projectNotice')
  if (banner?.dataset.record && !projectForAction(banner.dataset.record, banner.dataset.revision))
    banner.remove()
  const count = projectGroups(plans).length
  $('activeCount').textContent = count
  $('trashCount').textContent = plans.length - activePlans().length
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
  map.innerHTML = side.innerHTML = $('layoutBar').innerHTML = $('paper').innerHTML = ''
  $('top').innerHTML =
    `<button class="brand" data-act="projects">${avantorLogo}<span>SignalPlan</span></button>
    <div class="actions">${btn('team', 'Network', 'Team') + btn('projects', 'Folder', 'Projects', 'primary')}</div>`
  $('emptyWorkspace').hidden = false
}
function projectForAction(id, version) {
  return plans.find((r) => r.id === id && r.revision === Number(version))
}
function showMaps(group = projectId(p)) {
  const items = mapsFor(plans, group)
  if (!items.length) return projects(true, 'This project is no longer available.')
  dialog(
    'Project maps',
    `<div class="library mapLibrary">
    <div class="mapProject"><div><small>Shared project</small><strong>${esc(items[0].name)}</strong></div>
      ${btn('addMap:' + group, 'Plus', 'Add map', 'primary')}</div>
    <p class="muted">Open a floor or building to mark rooms and analyze that map. Changes save separately for each map.</p>
    <div id="mapRows" data-group="${group}">${mapList(items, p?.key)}</div>
    ${btn('projects', 'ArrowLeft', 'All projects', 'link')}
    </div>`,
  )
}
function promptProject(action, id, version) {
  const record = projectForAction(id, version)
  if (!record || record.trashed) return projects(true, 'The map changed. Choose it again.')
  const group = projectId(record)
  const map = action === 'trashMap' || action === 'renameMap'
  if (action === 'trash' || action === 'trashMap') {
    if (!map && mapsFor(plans, group).length > 1) return showMaps(group)
    dialog(map ? 'Delete map?' : 'Delete project?', confirmTrash(record, map))
    modal.querySelector('[data-act="projects"]').focus()
  } else {
    dialog(
      map ? 'Rename map' : 'Rename project',
      nameForm(map ? mapName(record) : record.name, { rename: true, map }),
    )
    prepareName(id, (name) => manageProject(action, id, version, name), map ? group : null)
  }
}
async function manageProject(kind, id, version, name) {
  if (managing || switching || !(await flushed())) return
  if (!navigator.onLine) return projects(false, 'Reconnect to make changes to the shared list.', showTrash)
  const record = projectForAction(id, version)
  if (!record) return projects(true, 'The map changed. Choose it again.', showTrash)
  const group = projectId(record)
  const members = mapsFor(plans, group)
  if (kind === 'rename' && record.name === name) return projects()
  if (kind === 'renameMap' && mapName(record) === name) return showMaps(group)
  const records = kind === 'rename' ? members : [record]
  managing = true
  busy(kind === 'restore' ? 'Restoring from Trash' : kind === 'trash' ? 'Moving to Trash' : 'Saving name')
  try {
    if (kind === 'restore' && members.length) {
      // A project may have been renamed or gained a map while this one was in Trash.
      const titles = members.map((r) => ({ name: mapName(r) }))
      const restoredName = suggestedName(titles, '', mapName(record).slice(0, 110))
      if (members[0].name !== record.name || nameInUse(titles, mapName(record))) {
        name = {
          name: members[0].name,
          mapName: nameInUse(titles, mapName(record)) ? restoredName : mapName(record),
        }
      }
    }
    const nextRevision = await updateListing(record, kind, name, records)
    if (!account) return
    plans = await sharedList()
    const active = records.find((r) => r.id === p?.key)
    let feedback
    const label = esc(record.mapName ? mapTitle(record) : record.name)
    if (kind === 'trash') {
      if (active) {
        emptyWorkspace()
        const next = mapsFor(plans, group)[0] || activePlans()[0]
        if (next) await openShared(next.id, true)
      }
      feedback = `<span>Moved <b>${label}</b> to Trash.</span>${btn('restore:' + id + ':' + nextRevision, 'Undo2', 'Undo', 'link')}`
    } else if (kind === 'restore') {
      if (!p) await openShared(id, true)
      feedback = `<span>Restored <b>${label}</b> to Projects.</span>`
    } else {
      if (active) {
        if (revision === active.revision) {
          for (const snapshot of [p, ...history, ...future])
            snapshot[kind === 'rename' ? 'name' : 'mapName'] = name
          revision = active.revision + 1
          updateStatus()
        } else await openShared(active.id, true)
      }
      if (kind === 'renameMap') return showMaps(group)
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
  const name = mapTitle(deleted)
  const keepDialog = editingProject()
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
let destination = ''
function chooseMaps(group = '') {
  if (activeScan || managing || switching || incoming || placement) return
  destination = group
  $('file').click()
}

function prepareName(exclude, submit, mapGroup) {
  const input = $('projectName'),
    hint = $('nameHint'),
    original = hint.textContent,
    dest = $('destination')
  function validateName() {
    const name = input.value.trim()
    const existing = !!dest?.value
    $('nameField').hidden = existing
    input.disabled = existing
    const duplicate =
      mapGroup &&
      mapsFor(plans, mapGroup).some(
        (r) => r.id !== exclude && mapName(r).toLowerCase() === name.toLowerCase(),
      )
    const exists = !mapGroup && !existing && name && nameInUse(plans, name, exclude)
    input.setCustomValidity(
      existing ? '' : duplicate ? 'Choose a different map name.' : name ? '' : 'Enter a name.',
    )
    hint.textContent = duplicate
      ? 'This map name is already in this project.'
      : exists
        ? dest
          ? 'A shared project already has this name. Choose it under Save to if you want to add a map.'
          : 'Another project already uses this name. They will stay separate.'
        : original
    hint.classList.toggle('duplicate', !!duplicate || !!exists)
  }
  input.addEventListener('input', validateName)
  dest?.addEventListener('change', validateName)
  $('projectForm').addEventListener('submit', (e) => {
    e.preventDefault()
    if (incoming?.scanning) return
    validateName()
    if (e.currentTarget.reportValidity()) submit(input.value.trim()).catch(fail)
  })
  validateName()
  const active = input.disabled ? $('mapName0') : input
  active.focus()
  active.select()
}
function importStatus(text, scanning) {
  const form = $('projectForm')
  if (!form) return
  form.setAttribute('aria-busy', String(scanning))
  for (const field of form.querySelectorAll('input,select,button')) field.disabled = scanning
  if (!scanning) $('projectName').disabled = !!$('destination')?.value
  const hint = $('nameHint')
  hint.textContent = text
  hint.classList.toggle('duplicate', !scanning)
}
function releaseImport() {
  const job = incoming
  incoming = null
  job?.ocr?.abort()
  for (const f of job?.files || []) f.doc?.loadingTask.destroy().catch(() => {})
}
async function intake(files, group = '') {
  if (!files.length || !account || switching || managing || activeScan || incoming || !(await flushed()))
    return
  if (group && !mapsFor(plans, group).length) return projects(true, 'Choose an active project to add maps.')
  const job = { files: [], user: account }
  incoming = job
  busy('Reading floor plans')
  try {
    const used = mapsFor(plans, group).map((r) => ({ name: mapName(r) }))
    for (const f of files) {
      if (f.size > 90 * 1024 * 1024) throw Error('Choose files under 90 MB each.')
      const source = { file: f, count: 1 }
      job.files.push(source)
      if (/\.json$/i.test(f.name)) {
        source.copy = validate(JSON.parse(await f.text()))
        // Backups already include the displayed pixels.
        delete source.copy.displayTurns
        source.copy.drawingTurns = 0
        source.copy.key = crypto.randomUUID()
      } else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        source.doc = await openPdf(f)
        source.count = source.doc.numPages
      } else if (!/\.(png|jpe?g|webp)$/i.test(f.name))
        throw Error('Choose a PDF, JPG, PNG, WebP or SignalPlan project file.')
      if (job !== incoming || !modal.open || job.user !== account) {
        await source.doc?.loadingTask.destroy()
        return
      }
      const fromFile = suggestedName([], f.name, source.copy?.mapName).slice(0, 105)
      source.label = suggestedName(used, f.name, fromFile)
      used.push({ name: source.label })
    }
    const first = job.files[0]
    const title = suggestedName(plans, first.file.name, first.copy?.name)
    dialog(
      group ? 'Add maps' : 'Import floor plans',
      nameForm(title, { files: job.files, groups: projectGroups(plans), destination: group }),
    )
    prepareName(null, (name) => createImport(job, name))
  } catch (e) {
    if (incoming !== job) return
    releaseImport()
    throw e
  }
}

async function createImport(job, name) {
  if (!account || job !== incoming || job.scanning) return
  let group = $('destination').value
  const existing = mapsFor(plans, group)
  if (group && !existing.length)
    return importStatus('That project is no longer available. Choose another project.', false)
  if (group) name = existing[0].name
  let entries
  try {
    entries = importEntries(
      job.files.map((f, i) => ({ ...f, label: $('mapName' + i).value, pages: $('pages' + i)?.value })),
      existing,
    )
  } catch (e) {
    return importStatus(e.message, false)
  }
  job.scanning = true
  const current = () => job === incoming && job.user === account && modal.open
  const progress = document.createElement('div')
  progress.className = 'importProgress'
  $('projectForm').after(progress)
  const saved = []
  let first,
    problem = ''
  const pref = savedPreferences(limits)
  try {
    for (const { file, page, label } of entries) {
      if (!current()) return
      const status = (text) => {
        if (current())
          importStatus(saved.length + 1 + ' of ' + entries.length + ' · ' + label + ' · ' + text, true)
      }
      status('Checking measurements on this device…')
      const scanDetails = async (canvas, legendOnly = false, totals) => {
        if (!current()) return
        job.ocr = new AbortController()
        progress.innerHTML = btn('skipScan', 'ArrowRight', 'Skip height scan', 'link')
        try {
          const readings = await scanSheetHeights(canvas, status, job.ocr.signal, legendOnly, totals)
          if (!job.ocr.signal.aborted) return readings || null
        } catch {
          // The original can be checked again from Drawing after import.
        } finally {
          job.ocr = null
          progress.innerHTML = ''
        }
      }
      const scanPerimeter = async (pdfPage, canvas, ratio, rotation) => {
        if (!current()) return
        job.ocr = new AbortController()
        progress.innerHTML = btn('skipScan', 'ArrowRight', 'Skip dimension scan', 'link')
        try {
          return await scanExterior(pdfPage, canvas, ratio, status, job.ocr.signal, rotation)
        } catch {
          // A PDF renderer can reject a detail window. Keep the normal scan available.
          return []
        } finally {
          job.ocr = null
          progress.innerHTML = ''
        }
      }
      const plan = file.copy || (await mapFile(file.file, file.doc, page, scanDetails, scanPerimeter))
      if (!current()) return
      assignMap(plan, name, label, group)
      if (!file.copy) {
        if (pref) applyDesign(plan, pref, '')
        plan.cfg.heights = heightSettings(plan.cfg)
        if (!readyForPreview(plan) && !plan.scaleHint?.ratio) {
          job.ocr = new AbortController()
          progress.innerHTML = btn('skipScan', 'ArrowRight', 'Skip label scan', 'link')
          const scan = await readLocal(plan, status, job.ocr.signal).catch(() => null)
          if (!current()) return
          if (scan && !job.ocr.signal.aborted) mergeMeasurements(plan, scan, true)
          job.ocr = null
          progress.innerHTML = ''
        }
      }
      status('Saving to the team…')
      const version = await sharedWrite(plan)
      if (!current()) return
      first ??= { plan, version }
      saved.push(plan.key)
      group = plan.projectId
    }
  } catch (e) {
    problem = e.message || 'Could not read this drawing. Check the file.'
  } finally {
    job.scanning = false
    progress.remove()
  }
  if (!current()) return
  if (!first) return importStatus(problem, false)
  releaseImport()
  openPlan(first.plan, false, first.version)
  if (problem)
    dialog(
      'Some maps were saved',
      note(saved.length + ' of ' + entries.length + ' saved. ' + esc(problem), 'warn') +
        btn('maps', 'Layers', 'View saved maps', 'wide'),
    )
  else
    notify(
      (saved.length === 1 ? 'Map saved.' : saved.length + ' maps saved.') +
        ' Mark your rooms when ready. AI has not run.',
    )
}

function mergeMeasurements(plan, result, local) {
  if (result.floorTotal && !plan.floorTotal && !plan.planPanel) plan.floorTotal = result.floorTotal
  if (result.legendScanned) plan.legendScanned = true
  if (!plan.sheetHeights && result.sheetHeights?.source === 'OCR') plan.sheetHeights = result.sheetHeights
  else if (result.sheetHeights?.legend && !result.sheetHeights.multi && !plan.sheetHeights?.legend)
    plan.rackLegend = mergeLegends(result.sheetHeights.legend, plan.rackLegend)
  plan.references = mergeReferences(plan.references || [], result.references)
  if (result.boundary && !plan.manualBoundary)
    plan.suggestions = { walls: [], racks: [], ...plan.suggestions, boundary: result.boundary }
  if (local && !plan.ppm && plan.suggestions && !plan.suggestions.ai) {
    const old = plan.suggestions
    plan.suggestions = omitDimensionLines(old, plan.references, plan.w, plan.h)
    if (plan.suggestions.outline && JSON.stringify(plan.outline) === JSON.stringify(old.outline))
      plan.outline = plan.suggestions.outline
  }
  plan.dimensionLabels = [
    ...new Set([
      ...(plan.dimensionLabels || []),
      ...(result.labels || []),
      ...result.references.filter((r) => !r.assumed).map((r) => r.label),
    ]),
  ].slice(0, 40)
}
let activeScan
// Recover evidence from an old source file without replacing the saved crop,
// its coordinate system, the applied layout or any manually entered heights.
let heightImport
function closeHeightImport() {
  const job = heightImport
  heightImport = null
  job?.controller.abort()
  job?.doc?.loadingTask.destroy().catch(() => {})
}
async function checkHeightPdf(file, job) {
  busy('Opening the original PDF')
  const doc = await openPdf(file)
  if (heightImport !== job || job.plan !== p || !modal.open) {
    await doc.loadingTask.destroy()
    return
  }
  job.doc = doc
  if (doc.numPages === 1) return readHeightPage(1)
  dialog('Which sheet shows the heights?',
    '<label class="field">PDF page (1–' + doc.numPages + ')<input type="number" min="1" max="' +
    doc.numPages + '" required id="heightPage" value="1"></label>' +
    btn('heightPage', 'ScanSearch', 'Check this page', 'primary wide'))
}
async function readHeightPage(number) {
  const job = heightImport
  if (!job || job.plan !== p || !Number.isInteger(number) || number < 1 || number > job.doc.numPages) return
  const current = () => job === heightImport && job.plan === p && modal.open
  busy('Reading height labels')
  const page = await job.doc.getPage(number)
  const { items } = await page.getTextContent()
  if (!current()) return
  let readings = readSheetHeights(items)
  if (!readings) {
    const canvas = document.createElement('canvas')
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: 3200 / Math.max(base.width, base.height) })
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise
    if (!current()) return
    readings = await scanSheetHeights(canvas, (text) => {
      if (current()) modal.querySelector('h2').textContent = text
    }, job.controller.signal)
  }
  if (!current()) return
  if (!readings) return dialog('No clear heights found',
    '<p>Check the sheet for a labeled rack, ceiling or AP height. You can enter a known value in Edit heights.</p>' +
    btn('close', 'ArrowLeft', 'Back to map', 'wide'))
  const next = withSheetReadings(p, readings)
  job.readings = next.sheetHeights
  const profile = mountProfile(next)
  dialog('Review sheet heights', '<div class="heightEditor"><h3>' + esc(mapTitle(p)) + '</h3>' +
    '<p>Page ' + number + ' · Confirm this sheet belongs to the open map.</p>' + sheetNotes(next, true) +
    '<p>Warehouse APs · ' + inFeet(profile.warehouse.height) + ' ft · ' + profile.warehouse.source +
    '<br>Office APs · ' + inFeet(profile.office.height) + ' ft · ' + profile.office.source + '</p>' +
    profile.warnings.map((s) => '<p class="heightWarn">' + esc(s) + '</p>').join('') +
    (p.sheetHeights ? '<p>Saving replaces the previous readings with the values shown above.</p>' : '') +
    '<p>Keep the drawing, scale, AP positions, routes and manual overrides. Automatic heights, signal and cable estimates may change. Mixed or unconfirmed readings need a manual choice.</p></div>' +
    '<div class="split">' + btn('close', '', 'Cancel') + btn('acceptHeights', 'Check', 'Save heights', 'primary') + '</div>')
}
function heightError(error, job) {
  if (heightImport !== job || !modal.open) return
  closeHeightImport()
  fail(error)
}
function aiDialog(message = '') {
  dialog('Analyze with OpenAI', connectionPanel(p || emptyDesign, message))
}
function editHeights(floor, message = '') {
  dialog(
    'Check heights',
    '<div class="heightDialog">' +
      (message ? note(message, 'warn') : '') +
      heightForm(floor) +
      '<div class="split">' +
      btn('backHeights', 'ArrowLeft', 'Back') +
      btn('previewHeights', 'Check', 'Update preview', 'primary') +
      '</div></div>',
  )
}
function showDesign() {
  if (!p) return
  dialog('Design & AI', designForm(p))
  designChanged()
}
async function handoff(id) {
  const owner = account, base = p
  if (id === 'vendorGuides' ? !admin : !base || !(await flushed())) return
  if (owner !== account || base !== p) return
  busy('Opening cabling handoff')
  const loader = modal.querySelector('.loader')
  const { reviewHandoff, installGuides } = await import('./handoff.mjs')
  if (owner !== account || base !== p || !modal.open || !loader.isConnected) return
  const context = { modal, dialog, busy, fail, current: () => owner === account && p === base && modal.open }
  if (id === 'vendorGuides') return installGuides(context)
  const version = revision
  return reviewHandoff(context, base, version, () => ({
    maps: mapsFor(plans, projectId(base)), revision, pending: !!(failure || pendingWrite || writing),
  }))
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
        ? '<details><summary>Always-on AI service</summary><p>Keep AI available when your computer is off. <a href="./signalplan-cloud.zip?v=21" download>Download Windows setup</a>, extract all files and run <b>Set up hosted AI.cmd</b> as the Firebase project administrator. Enter your OpenAI key at the Firebase secret prompt. Hosting and API charges may apply.</p><p>After setup, check the service below. This check does not submit a drawing.</p>' +
          btn(
            'toggleCloud',
            'Server',
            hosted ? 'Use the Windows helper' : 'Check and enable cloud AI',
            'wide',
          ) +
          '</details>'
        : '') +
      (admin ? btn('vendorGuides', 'FileText', 'Cabling standards', 'wide') : '') +
      btn('signout', '', 'Sign out', 'wide') +
      '</div>',
  )
}
async function analyzePlan(ai) {
  if (!p.image || activeScan) return
  if (ai && !paired()) return aiDialog('The team connection changed. Reconnect and try again.')
  const start = p
  const initiatingUser = account
  const wasOpen = modal.open
  if (ai && !(await flushed())) return
  if (
    !account ||
    account !== initiatingUser ||
    start !== p ||
    activeScan ||
    switching ||
    incoming ||
    wasOpen !== modal.open
  )
    return
  const controller = new AbortController()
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
    if (
      ai &&
      !p.ppm &&
      !result.variableScale &&
      !readyForPreview(p) &&
      (p.suggestions?.enclosed ||
        result.references.some((r) => r.assumed) ||
        !readyForPreview({ ...p, references: mergeReferences(p.references || [], result.references),
          suggestions: result.suggestions }))
    ) {
      progress('Cross-checking printed lengths on this device…')
      const hasRead = p.references?.some((r) => r.origin === 'OCR')
      const scan = await readLocal(p, progress, controller.signal, hasRead).catch(() => null)
      if (p !== start || controller.signal.aborted || !$('scanStatus') || !modal.open) return
      if (scan) {
        if (scan.floorTotal) result.floorTotal = scan.floorTotal
        if (scan.legendScanned) result.legendScanned = true
        if (scan.sheetHeights) result.sheetHeights = scan.sheetHeights
        result.references = mergeReferences(scan.references, result.references)
        if (scan.boundary && !result.suggestions.boundary) result.suggestions.boundary = scan.boundary
        result.labels = [...scan.labels, ...(result.labels || [])]
      }
    }
    const rows = result.suggestions?.racks?.length ? result.suggestions.racks : p.racks
    if (ai && !p.legendScanned && !result.legendScanned && !result.sheetHeights?.legend && rows.length &&
        !p.sheetHeights?.groups.rack && !p.sheetHeights?.legend) {
      const recovered = await recoverRackLegend(p, progress, controller.signal).catch(() => p)
      if (p !== start || controller.signal.aborted || !$('scanStatus') || !modal.open) return
      if (recovered.legendScanned) {
        result.legendScanned = true
        if (recovered.rackLegend) result.rackLegend = mergeLegends(recovered.rackLegend, result.rackLegend)
      }
    }
    const props = result.suggestions
    if (ai && result.variableScale && !p.ppm && !p.aps.length) {
      const candidate = { ...p, variableScale: true, suggestions: props, review: result.review,
        references: mergeReferences(p.references || [], result.references) }
      const checked = await verifyDimensionLines(candidate).catch(() => candidate)
      if (controller.signal.aborted || p !== start || !modal.open || !$('scanStatus')) return
      result.references = checked.references
    }
    modal.close()
    if (ai && props && p.suggestions?.enclosed) {
      const measured = omitDimensionLines(p.suggestions, result.references, p.w, p.h)
      if (!props.walls.length) props.walls = measured.walls
      if (!props.racks.length) props.racks = measured.racks
    }
    const geometry = !!(
      props &&
      (props.walls.length ||
        props.racks.length ||
        props.rooms.length ||
        props.spaces?.length ||
        props.zones?.length ||
        props.omit?.length ||
        props.boundary)
    )
    if (
      !result.variableScale &&
      !result.references.length &&
      !geometry &&
      !result.review?.length &&
      !result.labels?.length &&
      !result.floorTotal &&
      !result.sheetHeights
    ) {
      if (ai)
        change(() => {
          applyHeightReadings(p, result)
          p.analyzedAt = Date.now()
        })
      if (readyForPreview(p)) {
        if (ai || pendingLayout(p)) return await autoPlan().catch(fail)
        return notify('No new dimensions. Your existing measurements are available.')
      }
      setTool('scale')
      s.readNote =
        'No reliable length and endpoints found. Use a marked length, a known area or a clearer crop.'
      render()
      return
    }
    change(() => {
      reset()
      mergeMeasurements(p, result, !ai)
      if (ai && result.variableScale && result.references.some(r => r.lineChecked)) p.references = result.references
      if (ai) {
        applyHeightReadings(p, result)
        p.variableScale = !!result.variableScale
        p.review = result.review || []
        p.analyzedAt = Date.now()
      }
      if (geometry) {
        p.suggestions = props
      }
      s.view = 'drawing'
      if (readyForPreview(p)) {
        if (p.suggestions) suggestions()
        else s.view = 'coverage'
      } else {
        s.tool = 'scale'
        fitPlan(true)
      }
      s.readNote = result.references.length
        ? readyForPreview(p)
          ? 'Select a dimension to inspect its endpoints before applying the layout.'
          : 'Select a dimension to inspect its endpoints. Confirm the scale before planning.'
        : 'Choose a printed length or mark a reference on the drawing.'
    })
    if ((ai && readyForPreview(p)) || pendingLayout(p)) {
      await autoPlan().catch(fail)
    } else
      notify(
        readyForPreview(p)
          ? 'Measurements found. Preview AP placement.'
          : ai
            ? 'AI finished. Confirm one distance to preview APs.'
            : 'Confirm a printed distance to continue.',
      )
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
    'Quick guide',
    `<ol class="quickGuide">
  <li><b>Choose the drawings.</b> Use Import plan or drop files on the workspace. Name the project or select an existing one. Give each floor or building a map name. Choose Save &amp; measure to read dimensions on this device. AI stays off.</li>
  <li><b>Mark your rooms.</b> Choose Add MDF or Add IDF and click the map. Repeat for each room. Use Maps to switch floors or Add map to bring in another drawing. You can leave and return at any time after Shared · Saved.</li>
  <li><b>Analyze a map.</b> Analyze with AI sends this drawing, settings and instructions to OpenAI and can incur charges. A layout opens as soon as measurements are ready. Use Design & AI to run a new analysis if needed.</li>
  <li><b>Check the scale.</b> D1, D2 and similar tags identify measurements. When enough agree, a preview opens automatically after AI analysis. If asked for a distance, select a printed length and check the two endpoints, or click two points and enter the distance in feet.</li>
  <li><b>Check heights.</b> AI looks for AP, ceiling and rack heights. Choose Edit heights to set the warehouse and office separately. “I don’t know” shows how coverage changes at different heights with the same APs. An estimated warehouse mount can be 3 ft above the tallest rack. Select a rack on the drawing to set its height and contents. Confirm mounting heights and vertical cable travel on site.</li>
  <li><b>Compare layouts.</b> ${layoutNames.balanced} is our default. It aims to use fewer APs. ${layoutNames.standard} may use extra APs to fill more gaps. Mark priority areas to protect them and check the map before applying. Choose a goal of one or two APs at each location. The 2+ APs figure shows the estimated area served by two or more APs at your signal target. Compare layouts reopens these controls without an AI request.</li>
  <li><b>Check the preview.</b> Click an AP or open AP list. Blue means office and purple means warehouse. For a hazardous location, choose <b>HazLoc · AP-565EX</b> under Model on the individual AP. It becomes an orange hexagon. Changing area or model pins the AP. In Cabling, the ring keeps the marker color and the center shows cable status. Use Drawing to inspect walls and rack rows. Choose Add MDF or Add IDF and click its location on the map. Repeat for additional rooms. The preview recalculates APs and cable runs.</li>
  <li><b>Save the layout.</b> Choose Apply estimate or Apply layout. Coverage shows estimated signal. Cabling lists runs in feet. Click a run to trace tray bends and check allowances. Verify scale, mount heights, coverage and routes on site.</li>
  <li><b>Make changes.</b> After applying, choose Add IDF to mark another room. Cable lengths update and AP locations stay put. Use Compare layouts to review a new placement. Add one AP manually waits for a map click. Manually placed or moved APs stay pinned until you unpin them.</li></ol>
  <details><summary>Why are there no APs yet?</summary><p>Wait for the scan to finish. After AI analysis the preview opens automatically. If you closed it, choose Review layout. Check the estimated size and the building outline before applying. If the scale is uncertain, zoom to a long printed distance, click its two endpoints, enter the length in feet and choose Use distance. Adding an MDF locates the cable origin. Apply the preview to see the APs in Coverage and runs in Cabling.</p></details>
  <details><summary>What the measurements mean</summary><p>Top and bottom lines show the overall width of the coverage outline. Side lines show its overall depth. These measurements span the outermost corners, including any recesses. The ≈ symbol marks a suggested boundary or estimated scale.</p><p>On drawings without units, several spans in both directions can support a preview assuming millimeters. Verify the units and a known distance first. The spread compares the largest and smallest scale estimates in a matching group. It does not measure real-world accuracy. Printed dimensions can differ from a drawing marked NTS (not to scale). Verify a long reference on site. Selecting a numbered length zooms to its endpoints.</p></details>
  <details><summary>How signal estimates work</summary><p>A 5.2 GHz log-distance model uses the lower of AP transmit power and client EIRP, plus AP gain, minus reserve, 46.77 dB at 3.28 ft, distance loss and barrier losses. Distance includes the height difference. Path loss grows by 10 × n × log₁₀(distance in feet / 3.28084).</p>
  <p>AP-635 and AP-565EX use published 5 GHz peak gains. AP-634 assumes a direct-mounted AP-ANT-311 at 5 dBi net on 5 GHz. Check the installed antenna and adjust net gain in Design &amp; AI if needed. Peak gain in every direction is optimistic. This model has no 3D antenna patterns, stock database, interference or capacity simulation.</p>
  <p>A rack adds its selected loss if the straight signal path crosses below its top. Unknown heights use the full rack loss. Samples exclude racks and omitted areas. The planner tests a grid against clearance, spacing, signal and reach. It favors new coverage and lower cable lengths. An AP left pinned may violate limits.</p></details>
  <details><summary>What the cable checks mean</summary><p>A green run is within both the permanent link and full channel limits. Red means at least one limit is exceeded. Select an AP to check each length and see the spare distance or required reduction.</p><p>Automatic routes use the nearest marked room by horizontal plus vertical map distance. The two right-angle paths have the same length. The planner prefers an indoor path where available, then fewer obstructions. Trace bends for tray routes. Review crossings and verify both limits on site.</p></details>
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
      placement?.abort()
      activeScan?.abort()
      modal.close()
      return
    case 'ai':
      return aiDialog()
    case 'design':
      return showDesign()
    case 'saveRackLegend':
      if (!s.recoveredLegend || !p?.rackLegend || !account || switching || writing || pendingWrite || failure) return
      persist()
      if (await flushed()) notify('Rack readings saved. AP positions and entered heights kept.')
      return
    case 'sheetHeights':
      if (p && !modal.open) $('heightPdf').click()
      return
    case 'enterUpright':
      if (p && !modal.open && canEnterUpright(p)) {
        dialog('Rack uprights · ' + esc(mapTitle(p)), uprightForm(p))
        $('uprightFeet').focus()
      }
      return
    case 'saveUpright': {
      if (!p || !account || !modal.open || !canEnterUpright(p) ||
          !$('uprightFeet')?.reportValidity() || !$('uprightCount')?.reportValidity()) return
      const reading = enteredUpright(fromFeet($('uprightFeet').valueAsNumber), $('uprightCount').valueAsNumber)
      modal.close()
      change(() => { p.sheetHeights = reading })
      return notify('Upright height entered. Check clearance in Coverage.')
    }
    case 'heightPage': {
      const job = heightImport
      if ($('heightPage')?.reportValidity())
        return readHeightPage($('heightPage').valueAsNumber).catch((e) => heightError(e, job))
      return
    }
    case 'acceptHeights': {
      if (!heightImport?.readings || heightImport.plan !== p || !account) return
      const readings = heightImport.readings
      closeHeightImport()
      modal.close()
      change(() => { p.sheetHeights = readings })
      return notify('Sheet heights added. AP positions kept. Check the estimates in Edit heights.')
    }
    case 'designHeights':
      showDesign()
      $('height-warehouse')?.focus()
      return
    case 'editHeights':
      if (preview?.base === p) editHeights(preview.floor)
      return
    case 'backHeights':
      if (preview?.base === p) drawPreview()
      return
    case 'previewHeights': {
      if (preview?.base !== p) return
      const h = readHeights(modal)
      if (h) return autoPlan(preview.extraRooms, preview.view, undefined, preview.density, h)
      return
    }
    case 'analyzeMap':
      if (!p?.image || activeScan || modal.open || switching || managing) return
      if (!s.aiConnected) return aiDialog()
      return analyzePlan(true)
    case 'setup':
      home()
      break
    case 'maps':
      if (await flushed()) return showMaps(arg || projectId(p))
      return
    case 'addMap':
      return chooseMaps(arg || projectId(p))
    case 'loadDesign':
    case 'forgetDesign':
    case 'phrase':
      return designHelper(id, arg, p)
    case 'designConnection':
    case 'previewDesign':
    case 'saveDesign':
    case 'analyzeDesign': {
      const design = readDesign(p || emptyDesign)
      if (!design) return
      if (design.changed) change(() => design.apply(p), true)
      if (id === 'designConnection') return aiDialog()
      if (id === 'analyzeDesign') return analyzePlan(true)
      modal.close()
      if (id === 'previewDesign' || pendingLayout(p)) return autoPlan()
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
      const url = new URL(location.href)
      url.searchParams.delete('project')
      location.replace(url)
      return
    }
    case 'saveStatus':
      if (failure) return saveProblem()
      if (writing || pendingWrite || connected === false) {
        return dialog('Team save status',
          note(connected === false ? 'Offline. Keep this tab open and reconnect before refreshing.' :
            'Keep this tab open until Shared · Saved appears. You can export a recovery file now.') +
          btn('json', 'Download', 'Export recovery file', 'wide') + btn('close', 'ArrowLeft', 'Back to map', 'wide'))
      }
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
      return openPlan(
        {
          ...p,
          key: crypto.randomUUID(),
          drawingTurns: 0,
          projectId: undefined,
          name: p.name.slice(0, 90) + ' · Shared copy',
        },
        true,
      )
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
      const data = await readFloor(p.key)
      pendingWrite = null
      failure = null
      return openPlan(data.plan, false, data.revision, data.recovered)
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
      if (s.tool !== 'scale') {
        reset()
        s.tool = 'scale'
        s.view = 'drawing'
      }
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
      if (evidence?.areaEstimate) return setScale(evidence.ppm, evidence.source)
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
        (evidence.blocked ? ' · NTS estimate' : evidence.scanEstimate ? ' · estimate' : '')
      return setScale(
        one ? ref.ppm : evidence.ppm,
        group.some((r) => r.assumed) ? source + ' · estimate · assumes millimeters' : source,
      )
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
    case 'renameMap':
    case 'trashMap':
    case 'rename':
    case 'trash':
      return promptProject(id, arg, n)
    case 'moveToTrash':
      return manageProject('trash', arg, n)
    case 'restore':
      return manageProject('restore', arg, n)
    case 'import':
      return chooseMaps()
    case 'skipScan':
      incoming?.ocr?.abort()
      return
    case 'open':
      return openShared(arg)
    case 'sample':
      if (await flushed()) return openPlan(sample(), true)
      return
    case 'export':
      return dialog(
        'Export',
        menu('cablerPdf', 'Cable', 'Cabling handoff · PDF', 'Avantor cabling standards, AP maps, all cable paths and lengths, and installation records') +
          menu('materialsXlsx', 'Sheet', 'AP materials · Excel', 'Printable parts, licenses, antennas, mounts and AP list') +
          menu('print', 'Printer', 'Print coverage report', 'Internal RF review only. For vendor standards, choose Cabling handoff.') +
          note('Files include floor plan details. Share only with the intended team.'),
      )
    case 'vendorGuides':
    case 'cablerPdf':
      return handoff(id)
    case 'materialsXlsx': {
      const plan = p
      busy('Preparing AP materials')
      const { takeoff } = await import('./takeoff.mjs')
      const data = takeoff(plan, { cablingView: false })
      const bytes = (await import('./materials.mjs')).materialsXlsx(data)
      download({ name: data.title.slice(0, 140) }, 'materials.xlsx', bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      modal.close()
      return
    }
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
    case 'rotateDrawing': {
      if (!p?.image || switching || activeScan || drag) return
      if (s.pending.length) return notify('Finish the current edit or press Escape before rotating.')
      const original = p
      busy('Turning drawing and floor features')
      const loader = modal.querySelector('.loader')
      const turned = validate(await turnPlan(original, 3))
      if (p !== original || !modal.open || !loader?.isConnected) return
      modal.close()
      change(() => {
        p = turned
        s.reviewFor = s.previewFor = preview = null
        home()
        fitPlan()
      })
      return notify('Rotated 90° left. Undo restores the previous direction.')
    }
    case 'redo':
      return step(false)
    case 'in':
    case 'out':
      return zoom(id === 'in' ? 1.25 : 0.8)
    case 'fit':
      fit()
      break
    case 'layoutMode':
      return autoPlan(undefined, 'coverage', undefined, arg)
    case 'layoutGoal':
      return autoPlan(undefined, 'coverage', arg)
    case 'apList': {
      if (s.panel === 'apList') home()
      else {
        reset()
        s.panel = 'apList'
        s.showPins = true
      }
      break
    }
    case 'previewList':
      if (preview?.base !== p) return
      preview.listOpen = !preview.listOpen
      preview.marking = null
      preview.selection = null
      return drawPreview()
    case 'previewPick':
      if (preview?.base !== p || !preview.floor.aps[+arg]) return
      preview.selection = { kind: 'aps', index: +arg }
      preview.marking = null
      return drawPreview(true)
    case 'layouts':
    case 'auto':
      return autoPlan()
    case 'goal':
      if (!preview || preview.base !== p || !['single', 'dual'].includes(arg)) return
      if ((preview.floor.cfg.redundancy || 'single') === arg) return
      await autoPlan(preview.extraRooms, preview.view, arg)
      modal.querySelector('[data-act="goal:' + arg + '"]')?.focus({ preventScroll: true })
      return
    case 'density':
      if (!preview || preview.base !== p || !['balanced', 'standard'].includes(arg)) return
      showDensity({ ...preview, selection: null, marking: null }, arg)
      modal.querySelector('[data-act="density:' + arg + '"]')?.focus({ preventScroll: true })
      return
    case 'previewView':
    case 'previewRoom':
    case 'previewRoomStop':
      if (!preview || preview.base !== p) return
      preview.error = ''
      preview.marking = id === 'previewRoom' && preview.marking !== arg ? arg : null
      preview.selection = null
      preview.view = id === 'previewView' ? arg : 'cabling'
      return drawPreview()
    case 'undoPreviewRoom':
      if (preview?.base === p) return autoPlan(preview.extraRooms.slice(0, -1), 'cabling')
      return
    case 'reviewFeatures':
    case 'reviewScale':
      if (preview?.base === p) {
        s.previewFor = p
        s.previewOptions = {
          rooms: preview.extraRooms,
          pins: preview.floor.aps.filter((a) => a.locked),
          goal: preview.floor.cfg.redundancy,
          heights: preview.floor.cfg.heights,
          density: preview.density,
        }
        if (preview.extraRooms.length) notify('Your room will be included in the next preview.')
      }
      modal.close()
      if (id === 'reviewScale') return setTool('scale')
      if (!s.proposals && p.suggestions) {
        reset()
        suggestions()
      }
      return render()
    case 'apply': {
      if (!preview || preview.marking || preview.base !== p) return
      const { floor, view } = preview
      validate(floor)
      modal.close()
      side.classList.add('animate')
      change(() => {
        p = floor
        reset()
        fitPlan()
        s.showPins = true
        s.view = view === 'cabling' && p.rooms.length ? 'cabling' : 'coverage'
        s.layer = 'all'
        map.classList.remove('reveal')
        void map.getBoundingClientRect()
        map.classList.add('reveal')
      })
      return notify(
        p.aps.length +
          ' APs applied. ' +
          (p.rooms.length
            ? 'Use Add IDF to mark another room.'
            : 'Choose Add MDF or Add IDF to check cable lengths.'),
      )
    }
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
        const squarePixels = r ? r.w * r.h : area(p.suggestions?.boundary || p.outline)
        if (squarePixels < 1) return notify('Select opposite corners of the room.')
        return setScale(Math.sqrt(squarePixels / (s.unit === 'sqft' ? d * 0.09290304 : d)), 'Area reference')
      }
      const span =
        s.pending.length === 2 ? distance(...s.pending) : bounds(p.suggestions?.boundary || p.outline).w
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
    case 'featuresOnly':
    case 'skipDetect':
      change(() => {
        if (id !== 'skipDetect') p = withFeatures(p, s)
        else delete p.suggestions
        reset()
        if (!p.ppm) s.tool = 'scale'
        else if (!p.rooms.length) {
          s.view = 'cabling'
          s.tool = 'MDF'
        } else s.view = 'coverage'
      })
      if (p.image && !p.aps.length) {
        home()
        render()
      }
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
  const drawing = e.target.closest('#proposalMap')
  const marker = e.target.closest('[data-review-ap]')
  if (drawing && marker && !preview?.marking) return openPreviewAP(+marker.dataset.reviewAp)
  if (drawing) return markPreview(e, drawing)
  const actionId = e.target.closest('[data-act]')?.dataset.act
  if (actionId) action(actionId).catch(fail)
})
bindBackdrop(modal, () => editingProject() || placement || preview || managing || activeScan || $('design'))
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
  if (e.target.closest('#heightEditor')) return refreshHeights(modal, preview?.floor || p, e.target)
  const { apField, apIndex } = e.target.dataset
  if (apField && preview?.base === p) {
    const updated = editProposal(preview, +apIndex, apField, e.target.value)
    showDensity(
      { ...updated, selection: { kind: 'aps', index: +apIndex }, marking: null },
      updated.density,
      true,
    )
    return modal
      .querySelector('[data-ap-index="' + apIndex + '"][data-ap-field="' + apField + '"]')
      ?.focus({ preventScroll: true })
  }
  if (e.target.id.startsWith('pref-')) designChanged(e.target.id.slice(5))
})
modal.addEventListener('input', (e) => {
  if (e.target.closest('#heightEditor') && e.target.tagName === 'INPUT')
    refreshHeights(modal, preview?.floor || p, e.target)
  if (e.target.id === 'siteNotes') designChanged()
  if (e.target.id === 'teamUrl') e.target.setCustomValidity('')
})
modal.addEventListener('close', () => {
  if (modal.open) return
  closeHeightImport()
  placement?.abort()
  const returnToSetup = preview?.base === p && !!p?.image && !p?.aps.length && s.proposals
  preview = null
  activeScan?.abort()
  releaseImport()
  if (returnToSetup) {
    home()
    render()
  }
})
$('heightPdf').addEventListener('change', (e) => {
  const [file] = e.target.files
  e.target.value = ''
  if (!file || !p || !account || incoming || activeScan || switching || managing || modal.open) return
  if (file.size > 90 * 1024 * 1024) return notify('Choose a PDF under 90 MB.')
  const job = { plan: p, controller: new AbortController() }
  heightImport = job
  checkHeightPdf(file, job).catch((e) => heightError(e, job))
})
$('file').addEventListener('change', (e) => {
  const files = [...e.target.files]
  e.target.value = ''
  intake(files, destination).catch(fail)
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  if (!e.dataTransfer.types.includes('Files')) return
  if (editingProject() || heightImport || preview || placement || activeScan) {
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
  if (editingProject() || heightImport || preview || placement || activeScan) return
  intake([...e.dataTransfer.files]).catch(fail)
})
side.addEventListener('change', (e) => {
  const input = e.target,
    key = input.id,
    sel = s.selection,
    q = sel && p[sel.kind][sel.index]
  const { apField, apIndex } = input.dataset
  if (apField && p.aps[+apIndex]) {
    change(() => editEquipment(p.aps[+apIndex], apField, input.value), true)
    return side
      .querySelector('[data-ap-index="' + apIndex + '"][data-ap-field="' + apField + '"]')
      ?.focus({ preventScroll: true })
  }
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
  if (key === 'extraRise' && p.cfg.heights) {
    if (!input.reportValidity()) return
    return change(() => {
      p.cfg.heights.extra = fromFeet(input.valueAsNumber)
    }, true)
  }
  if (key === 'rowHeight' || key === 'rowHeightUnknown') {
    if (!input.reportValidity()) return
    const dest = q || s
    const edit = () => {
      if (key === 'rowHeightUnknown') {
        if (input.checked) dest.rackHeight = 'unknown'
        else delete dest.rackHeight
      } else if (input.value === '') delete dest.rackHeight
      else dest.rackHeight = fromFeet(input.valueAsNumber)
    }
    if (q) return change(edit, true)
    edit()
    return render(false, true)
  }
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
    } else if (key === 'model') {
      p.cfg.byArea = input.value === 'auto'
      p.cfg.model = p.cfg.byArea ? 'AP-635' : input.value
    } else p.cfg[key] = key === 'gain' && !input.value ? null : input.valueAsNumber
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
  if ((e.key === 'Enter' || e.key === ' ') && e.target.hasAttribute('data-review-ap')) {
    e.preventDefault()
    return openPreviewAP(+e.target.dataset.reviewAp)
  }
  if (e.key === 'Escape') {
    const hint = [...(modal.open ? modal : $('layoutBar')).querySelectorAll('.modeHint')].find(
      (el) => !el.hidden && getComputedStyle(el).visibility === 'visible',
    )
    if (hint) {
      e.preventDefault()
      hint.hidden = true
      const resetHint = () => {
        hint.hidden = false
      }
      hint.parentElement.addEventListener('mouseleave', resetHint, { once: true })
      hint.parentElement.addEventListener('focusout', resetHint, { once: true })
      return
    }
  }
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
  closeHeightImport()
  connected = undefined
  writing = null
  s.reviewFor = s.previewFor = null
  placement?.abort()
  preview = null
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
  $('layoutBar').innerHTML = ''
  $('paper').innerHTML = ''
  modal.innerHTML = ''
  welcome(warning)
}
async function init(warning, user) {
  if (!user) return endSession(warning)
  openingWorkspace()
  try {
    const requested = new URL(location.href).searchParams.get('project')
    let initial = await sharedList()
    if (user !== account) return
    if (!initial.length) {
      await seedLegacy()
      initial = await sharedList()
    }
    if (user !== account) return
    const drafts = admin ? await previousDrafts().catch(() => []) : []
    if (user !== account) return
    plans = initial
    previous = drafts
    const old = previous.filter((x) => !alreadyShared(x))
    $('login').hidden = true
    $('top').hidden = false
    document.querySelector('main').hidden = false
    observeHost()
    stopHosted = watch('hosted', (v) => {
      setHosted(v)
      if (p && account && !modal.open && !drag && !s.pending.length && ['main', 'setup'].includes(s.panel))
        render(false, true)
    })
    const current = activePlans()
    const deletedLink = plans.some((r) => r.id === requested && r.trashed)
    const missingLink = requested && !plans.some((r) => r.id === requested)
    if (current.length && !missingLink && !deletedLink) {
      const rec = current.find((r) => r.id === requested) || current[0]
      await openShared(rec.id, true)
    } else emptyWorkspace()
    if (user !== account) return
    if (missingLink) await projects(false, 'This map link is unavailable. Choose a shared map or check Trash.')
    else if (deletedLink) await projects(false, 'This project is in Trash. Restore it to open it.', true)
    else if (!current.length || old.length) await projects()
    unsubscribeList = watchList(
      (items) => {
        if (user !== account) return
        plans = items
        if (p && account && s.mapCount !== (mapsFor(plans, projectId(p)).length || 1)) {
          mapInfo()
          $('top').innerHTML = top(p, s)
          if (s.panel === 'setup') side.innerHTML = panel(p, s)
        }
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
            updateStatus()
            return
          }
          const key = p.key, base = p, generation = loadGeneration
          updateStatus()
          readFloor(key)
            .then((item) => {
              if (
                p === base && generation === loadGeneration &&
                !switching &&
                !managing &&
                !writing &&
                !pendingWrite &&
                !modal.open &&
                !drag &&
                !s.selection && s.tool === 'select' &&
                !s.pending.length &&
                item.revision >= (plans.find((r) => r.id === key)?.revision || 0) &&
                item.revision > revision
              ) {
                const view = s.view,
                  pan = s.pan,
                  zoom = s.zoom
                openPlan(item.plan, false, item.revision, item.recovered)
                if (base.drawingTurns === p.drawingTurns) Object.assign(s, { view, pan, zoom })
                render()
                notify('Updated from the team.')
              }
            })
            .catch(() => {
              if (p === base && generation === loadGeneration) updateStatus()
            })
        }
      },
      () => { if (user === account) endSession('Workspace access changed. Please sign in again.') },
    )
    stopAccess = watchConnectivity()
  } catch (e) {
    if (user === account) endSession('Could not open the shared workspace. ' + e.message)
  }
}
function watchConnectivity() {
  return sdk.onValue(sdk.ref(db, '.info/connected'), (snapshot) => {
    connected = snapshot.val()
    if (p) updateStatus()
  })
}
listen(init).catch(() => showSignIn('Sign-in is unavailable. Check your connection and reload.', false))

// Long-running bid sessions may span multiple deployments. Poll only the
// public shell, without the project URL. Never reload a working tab.
const release = $('release')
const build = Number(new URL(import.meta.url).searchParams.get('v'))
let lastCheck = 0, dismissed = false, available = 0
async function checkRelease() {
  if (!build || !release || dismissed || document.hidden || !account ||
      Date.now() - lastCheck < 300000 || !navigator.onLine) return
  lastCheck = Date.now()
  try {
    const response = await fetch('./index.html', { cache: 'no-store', referrerPolicy: 'no-referrer' })
    if (!response.ok) return
    const version = Number((await response.text()).match(/src="\.\/studio\/app\.mjs\?v=(\d+)"/)?.[1])
    if (version <= build || !Number.isSafeInteger(version) || dismissed) return
    available = version
    release.hidden = false
    release.querySelector('a').href = latestLink()
  } catch { /* A version check never affects drawing or team sync. */ }
}
function latestLink() {
  const link = new URL(location.href)
  link.searchParams.set('v', String(available))
  return link.href
}
if (release) {
  release.querySelector('button').onclick = () => { dismissed = release.hidden = true }
  release.querySelector('a').onclick = e => {
    if (writing || pendingWrite || failure || switching || s.pending.length || activeScan || drag) {
      e.preventDefault()
      notify('Finish the edit and check the shared save before opening the update.')
    } else e.currentTarget.href = latestLink()
  }
  document.addEventListener('visibilitychange', checkRelease)
  setInterval(checkRelease, 300000)
}
