import {
  clamp,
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
import { openPdf, mapFile, fromShared, sharedFloors, validate, scan, limits } from './imports.mjs'
import { sample } from './sample.mjs'
import { fitBox, svgContents, heatImage, apLabel, roomLabel } from './map.mjs'
import { panel, top, bars, esc, btn, tiny, note, head, icon, row, num, toolDefs } from './ui.mjs'
import { inFeet, fromFeet } from './units.mjs'
import { download, report, csv, save, load, list, remove } from './storage.mjs'

const $ = (key) => document.getElementById(key)
const map = $('map'),
  stage = $('stage'),
  modal = $('modal'),
  side = $('panel')
const lastKey = 'signalplan.studio.active'
const original = 'https://gabelebron.github.io/signalplan-wireless-pages/shared.html'
let p,
  frame,
  drag,
  history = [],
  future = [],
  preview,
  shared,
  pendingCatalog,
  pdf,
  file,
  notifyId,
  serial = 0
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
  saved: 'Local draft',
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
    head(title, false, tiny('close', 'X', 'Close')) + '<div class="modalBody">' + html + '</div>'
  if (!modal.open) modal.showModal()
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
function rememberPlan(slug) {
  const url = new URL(location.href)
  if (slug) url.searchParams.set('project', slug)
  else url.searchParams.delete('project')
  if (url.href !== location.href && location.protocol !== 'file:') window.history.replaceState(null, '', url)
  localStorage.setItem(lastKey, slug ? 'shared/' + slug : p.key)
}
async function persist() {
  const current = ++serial
  const wasOriginal = s.original
  s.original = null
  s.saved = 'Saving…'
  try {
    rememberPlan()
    await save(p)
    if (current !== serial) return
    s.saved = 'Saved locally'
    if (wasOriginal) notify('Saved a local draft. The shared original is unchanged.')
  } catch {
    if (current !== serial) return
    s.saved = 'Unsaved · Export'
    notify('Storage unavailable. Export a project file to keep your changes.')
  }
  $('top').innerHTML = top(p, s)
}
function reset() {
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
}
function openPlan(plan, fresh = false, slug = null, rememberSelection = true) {
  serial++
  s.original = slug
  p = plan
  reset()
  fit()
  history = []
  future = []
  s.layer = 'all'
  s.view = 'coverage'
  s.showPins = true
  if (!p.ppm) {
    s.view = 'drawing'
    s.tool = 'scale'
  }
  s.saved = slug ? 'Shared original' : fresh ? 'Saving…' : p.demo ? 'Local sample' : 'Saved locally'
  if (fresh) persist()
  else if (rememberSelection)
    try {
      rememberPlan(slug)
    } catch {}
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
      s.pending.length === 2
        ? 'Enter the distance in the side panel'
        : s.pending.length
          ? 'Click the second reference point'
          : 'Click two points or enter the outlined width',
    outline: 'Click corners · Select the first point to close',
    walls: s.pending.length ? 'Click the wall end' : 'Click the start of a wall',
    racks: s.pending.length ? 'Click the opposite corner' : 'Click one corner of a rack',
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
  s.mountOnly = false
  if (['racks', 'omit', 'walls', 'outline', 'scale'].includes(id)) s.view = 'drawing'
  if (['MDF', 'IDF'].includes(id)) s.view = 'cabling'
  if (id === 'aps') s.view = 'coverage'
  if (id === 'walls' || id === 'racks') {
    s.material = id === 'walls' ? 'Drywall' : 'Stocked rack'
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
}
function afterScale() {
  reset()
  if (p.suggestions && (p.suggestions.walls.length || p.suggestions.racks.length)) {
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
  if (['walls', 'racks', 'omit'].includes(t) && a) {
    const r = box(a, q)
    if (t !== 'walls' && Math.min(r.w, r.h) < 1 * frame.unit) return notify('Choose two opposite corners.')
    const mat = { material: s.material, loss: s.loss }
    change(() => {
      p[t].push(
        t === 'walls'
          ? { a, b: q, ...mat }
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
  dialog(
    'Review proposed layout',
    `<p>${preview.length} Aruba ${p.cfg.model} access points · ${preview.filter((a) => a.locked).length} pinned</p>` +
      row('Access points', p.aps.length + ' → ' + preview.length) +
      row(
        'Estimated coverage',
        (before ? percent(before.primary, before.n) + ' → ' : '') +
          (stats ? percent(stats.primary, stats.n) : '—'),
      ) +
      row('Gap samples', (before ? before.gaps + ' → ' : '') + (stats ? stats.gaps : '—')) +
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
async function catalog(refresh = false) {
  if (shared && !refresh) return shared
  pendingCatalog ??= sharedFloors().finally(() => {
    pendingCatalog = null
  })
  shared = await pendingCatalog
  return shared
}
function openOriginal(record) {
  if (!record) throw Error('This floor could not be found. Choose another project or refresh the list.')
  openPlan(fromShared(record.f, record.name), false, record.slug)
}
function showOriginals(container, records) {
  container.innerHTML =
    records
      .map((r, i) =>
        menu(
          'original:' + i,
          'Folder',
          esc(r.name),
          (r.f.aps?.length || 0) +
            ' APs · ' +
            (r.f.walls?.length || 0) +
            ' walls' +
            (r.slug === s.original ? ' · Open' : ''),
        ),
      )
      .join('') || '<p>No shared floor plans found.</p>'
}
async function projects(refresh = false, warning = '') {
  let all = []
  try {
    all = (await list()).sort((a, b) => b.updated - a.updated)
  } catch {}
  dialog(
    'Projects',
    (warning ? note(esc(warning), 'warn') : '') +
      `<div class="stitle"><h3>Shared originals</h3>${btn('refresh', 'RotateCcw', 'Refresh', 'link')}</div>
    <div id="originals" aria-live="polite"><p class="muted">Loading projects…</p></div>
    <p class="muted">Editing an original creates a draft in this browser. Export a project file to keep a backup.</p>
    <div class="split">${btn('import', 'Upload', 'Import plan', 'primary')}${btn('rename', 'Pencil', 'Rename')}</div>
    <h3>On this device</h3>` +
      (all
        .map(
          (d) =>
            `<div class="project">${menu('open:' + d.key, 'FileImage', esc(d.name), d.aps.length + ' APs · ' + new Date(d.updated).toLocaleDateString())}${tiny('remove:' + d.key, 'Trash2', 'Remove local draft')}</div>`,
        )
        .join('') || '<p class="muted">Edited plans will appear here.</p>') +
      menu('sample', 'Warehouse', 'Try the sample', 'Open a fresh distribution center') +
      `<a class="legacy" href="${original}" target="_blank" rel="noopener">Open original shared planner ${icon('ExternalLink', 14)}</a>`,
  )
  const container = $('originals')
  if (warning && !shared) {
    container.innerHTML =
      '<p class="muted">Shared projects are unavailable. Check your connection and select Refresh.</p>'
    return
  }
  try {
    showOriginals(container, await catalog(refresh))
  } catch {
    container.innerHTML = note(
      'Could not reach the shared workspace. Check your connection and select Refresh.',
      'warn',
    )
    if (shared?.length) {
      const cached = document.createElement('div')
      container.append(cached)
      showOriginals(cached, shared)
    }
  }
}
function importing() {
  dialog(
    'Import floor plan',
    `<button class="dropzone" data-act="choose">${icon('ImagePlus', 32)}<strong>Choose a file or drop it here</strong><span>PDF, PNG, JPG, WebP or SignalPlan JSON</span></button>` +
      note('This creates a new local draft. PDFs with a single printed scale can skip manual measurement.') +
      menu('shared', 'FolderInput', 'Copy a shared floor', 'Open a local copy from the original workspace'),
  )
}
async function intake(f) {
  if (!f) return
  if (f.size > 90 * 1024 * 1024) throw Error('Choose a file under 90 MB.')
  busy('Reading floor plan')
  file = f
  if (/\.json$/i.test(f.name)) {
    const copy = validate(JSON.parse(await f.text()))
    copy.key = crypto.randomUUID()
    return openPlan(copy, true)
  }
  if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
    pdf = await openPdf(f)
    if (pdf.numPages > 1)
      return dialog(
        'Choose a drawing',
        esc(f.name) +
          num('page', 'PDF page', 1, 'of ' + pdf.numPages, 1, pdf.numPages, 1) +
          btn('sheet', 'FileImage', 'Open sheet', 'wide primary'),
      )
  } else if (!/\.(png|jpe?g|webp)$/i.test(f.name))
    throw Error('Choose a PDF, JPG, PNG, WebP or SignalPlan project file.')
  await sheet(1)
}
async function sheet(n) {
  if (!n) return
  busy('Scanning the drawing')
  const doc = pdf
  pdf = null
  try {
    openPlan(await mapFile(file, doc, n), true)
  } finally {
    await doc?.loadingTask.destroy()
  }
}
function help() {
  dialog(
    'Planning a floor',
    `<ol><li><b>Import a map.</b> Confirm a PDF ratio, enter the width of the dotted boundary or click two points with a known distance.</li>
  <li><b>Review the drawing.</b> Trace a boundary if needed. Check detected lines, materials, racks and excluded areas.</li>
  <li><b>Mark MDFs and IDFs.</b> Click a room tool and then the map. Set rise, slack and patch lengths in Cabling.</li>
  <li><b>Choose an AP.</b> Check power, gain, target and mounting height. Run auto-placement. Drag or pin APs to refine.</li>
  <li><b>Check the result.</b> Click gaps or a cable run. Trace real bends and export a schedule and site report.</li></ol>
  <details><summary>How signal estimates work</summary><p>A 5.2 GHz log-distance model uses the lower of AP transmit power and client EIRP, plus AP gain, minus reserve, 46.77 dB at 3.28 ft, distance loss and barrier losses. Distance includes the height difference. Path loss grows by 10 × n × log₁₀(distance in feet / 3.28084).</p>
  <p>AP-635 and AP-565EX use published 5 GHz peak gains. AP-634 needs an external gain after cable loss. Peak gain in every direction is optimistic. This model has no 3D antenna patterns, stock database, interference or capacity simulation.</p>
  <p>Walls and racks use editable assumptions. Samples exclude racks and omitted areas. The planner tests a grid against clearance, spacing, signal and reach. It favors new coverage and lower cable lengths. An AP left pinned may violate limits.</p></details>
  <details><summary>What the cable checks mean</summary><p>Automatic routes use the nearest marked room by horizontal plus vertical map distance. The two right-angle paths have the same length. We prefer fewer obstructions. Trace bends for tray routes. Review crossings and verify both limits on site.</p></details>
  <p class="muted">Scroll to zoom. Drag empty space to pan. Esc cancels a tool. Ctrl+Z undoes edits. Changes save on this device. Export a project file before clearing browser data.</p>
  <p class="muted">SignalPlan · Avantor wireless lab</p>`,
  )
}
async function action(cmd) {
  const [id, arg, n] = cmd.split(':'),
    sel = s.selection,
    entry = sel && p[sel.kind][sel.index]
  switch (id) {
    case 'close':
      modal.close()
      return
    case 'help':
      help()
      return
    case 'projects':
      return projects()
    case 'refresh':
      return projects(true)
    case 'original':
      return openOriginal(shared[arg])
    case 'import':
      return importing()
    case 'choose':
      $('file').click()
      return
    case 'sheet':
      return sheet(checkInput('page'))
    case 'open':
      return openPlan(await load(arg))
    case 'sample':
      return openPlan(sample())
    case 'rename':
      return dialog(
        'Rename plan',
        `<label class="field">Plan name<input type="text" id="rename" maxlength="110" required value="${esc(p.name)}"></label>` +
          btn('saveName', 'Check', 'Save name', 'primary wide'),
      )
    case 'saveName': {
      const name = $('rename').value.trim()
      if (!name) return
      modal.close()
      return change(() => {
        p.name = name
      })
    }
    case 'remove':
      return dialog(
        'Remove local draft?',
        `<p>This deletes the local copy of <b>${esc((await load(arg)).name)}</b> from this browser.</p>` +
          btn('erase:' + arg, 'Trash2', 'Remove draft', 'danger wide'),
      )
    case 'erase':
      await remove(arg)
      if (arg === p.key) openPlan(sample())
      return projects()
    case 'shared': {
      busy('Reading shared floors')
      await catalog()
      dialog(
        'Copy a shared floor',
        note('Your copy will save locally. Changes won’t affect the original.') +
          (shared
            .map((r, i) => menu('copy:' + i, 'Folder', esc(r.name), (r.f.aps?.length || 0) + ' APs'))
            .join('') || '<p>No uploaded floors found.</p>'),
      )
      return
    }
    case 'copy':
      return openPlan(fromShared(shared[arg].f, shared[arg].name), true)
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
      }
      reset()
      suggestions()
      break
    }
    case 'acceptDetect':
    case 'skipDetect':
      return change(() => {
        if (id === 'acceptDetect') {
          if (s.useWalls) p.walls.push(...p.suggestions.walls.filter((_, i) => !s.rejected.has('walls' + i)))
          if (s.useRacks) p.racks.push(...p.suggestions.racks.filter((_, i) => !s.rejected.has('racks' + i)))
        }
        delete p.suggestions
        reset()
        if (!p.ppm) s.tool = 'scale'
        else if (!p.rooms.length) {
          s.view = 'cabling'
          s.tool = 'MDF'
        } else s.view = 'coverage'
      })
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
  if (e.target === modal && e.clientX !== 0) {
    const b = modal.getBoundingClientRect()
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) modal.close()
  }
})
modal.addEventListener('close', () => {
  pdf?.loadingTask.destroy()
  pdf = null
})
$('file').addEventListener('change', (e) => {
  const f = e.target.files[0]
  e.target.value = ''
  intake(f).catch(fail)
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  stage.classList.add('dragover')
})
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) stage.classList.remove('dragover')
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  stage.classList.remove('dragover')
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
  if (key === 'useWalls' || key === 'useRacks') {
    s[key] = input.checked
    paint()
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
        ['racks', 'omit'].includes(s.tool) || (s.tool === 'scale' && ['sqft', 'sqm'].includes(s.unit))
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
async function init() {
  const requested = new URL(location.href).searchParams.get('project')?.toLowerCase()
  let saved, id
  try {
    id = localStorage.getItem(lastKey)
    if (id && !id.startsWith('shared/')) saved = await load(id)
  } catch {}
  if (!requested && saved) return openPlan(saved)
  const slug = requested || (id?.startsWith('shared/') ? id.slice(7) : '')
  try {
    const records = await catalog()
    if (p) return
    if (!records.length && !slug) return openPlan(sample())
    const record = slug ? records.find((r) => r.slug === slug) : records.find((r) => r.active) || records[0]
    return openOriginal(record)
  } catch {
    if (p) return
    openPlan(saved || sample(), false, null, false)
    return projects(
      false,
      'The requested project could not be opened. Choose a floor below or refresh the shared list.',
    )
  }
}
init().catch(fail)
