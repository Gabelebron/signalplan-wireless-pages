import { heightSummary, rackField, canEnterUpright, rackNotes } from './height-ui.mjs'
import { mapName } from './maps.mjs'
import { icons } from './icons.mjs'
import { teamMode } from './team.mjs'
import { choices, rackStyle } from './preferences.mjs'
import { hazlocModel, hazlocNote, isHazloc, markerColor, markerColors, markerNames, markerType, modelLabel } from './markers.mjs'
import {
  equipment,
  areaNames,
  useArea,
  models,
  materials,
  percent,
  area,
  bounds,
  distance,
  channelLimit,
  draftCable,
} from './engine.mjs'
import { limits } from './imports.mjs'
import { roomLabel, apLabel } from './map.mjs'
import { ft, inFeet, squareFeet } from './units.mjs'
import { scaleEvidence } from './dimensions.mjs'
import { readyForPreview, hasAnalysis, pendingLayout } from './planning.mjs'

// A text selection released beyond a dialog can generate a click on its backdrop.
// Only a gesture that starts and ends on the backdrop can dismiss a passive dialog.
export function bindBackdrop(dialog, protectedDialog) {
  let pointer = null
  function outside(e) {
    if (!dialog.open || e.target !== dialog) return false
    const b = dialog.getBoundingClientRect()
    return e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom
  }
  dialog.addEventListener('pointerdown', (e) => {
    pointer = null
    if (!e.isPrimary || e.button !== 0 || !outside(e)) return
    if (protectedDialog()) e.preventDefault()
    else pointer = e.pointerId
  })
  dialog.addEventListener('click', (e) => {
    const startedOutside = pointer !== null && (e.pointerId == null || e.pointerId === pointer)
    pointer = null
    if (startedOutside && outside(e) && !protectedDialog()) dialog.close()
  })
  const reset = () => {
    pointer = null
  }
  dialog.addEventListener('pointercancel', reset)
  dialog.addEventListener('close', reset)
}

export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
export const avantorLogo =
  '<img class="avantor" src="./avantor-logo.png" alt="Avantor" width="896" height="242">'
export const icon = (name, size = 17) =>
  `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`
export const btn = (action, ico, label, css = '', more = '') =>
  `<button data-act="${action}" class="${css}" ${more}>${ico ? icon(ico) : ''}${label}</button>`
export const tiny = (action, ico, label, active = false, disabled = false) =>
  btn(
    action,
    ico,
    '',
    'tiny' + (active ? ' on' : ''),
    `title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}`,
  )
export const row = (name, value, style = '') =>
  `<div class="row"><span>${name}</span><b class="${style}">${value}</b></div>`
export const note = (text, style = '') =>
  `<div class="note ${style}">${icon(style === 'warn' || style === 'over' ? 'TriangleAlert' : style === 'ok' ? 'CircleCheck' : 'Info', 16)}<span>${text}</span></div>`
export const head = (title, back = true, right = '') =>
  `<div class="phead">${back ? tiny('home', 'ArrowLeft', 'Back to overview') : ''}<h2>${title}</h2>${right}</div>`
export const num = (key, title, val, unit, min, max, step = 'any', extra = '') =>
  `<label class="field">${title}<span><input type="number" id="${key}" name="${key}" min="${min}" max="${max}" step="${step}" value="${val ?? ''}" ${extra}><small>${unit}</small></span></label>`
const setting = (c, k, title, unit) => {
  if (unit === 'ft') {
    const [min, max] = limits[k]
    return num(k, title, inFeet(c[k]), unit, inFeet(min), inFeet(max), 'any', 'data-cfg data-feet required')
  }
  return num(k, title, c[k], unit, ...limits[k], 'any', 'data-cfg required')
}
export const select = (key, title, items, val, extra = '') =>
  `<label class="field">${title}<select name="${key}" id="${key}" ${extra}>${Object.entries(items)
    .map(([k, label]) => `<option value="${esc(k)}" ${val === k ? 'selected' : ''}>${esc(label)}</option>`)
    .join('')}</select></label>`
const sect = (title, content, action = '') =>
  `<section class="part"><div class="stitle"><h3>${title}</h3>${action}</div>${content}</section>`
const primary = (action, title, ico = 'ArrowRight', disabled = false) =>
  btn(action, ico, title, 'primary wide', disabled ? 'disabled' : '')
const foot = (html) => `<div class="foot">${html}</div>`
const content = (html) => `<div class="body">${html}</div>`
const tabButton = (action, label) => btn(action, '', label, 'link')
export const toolDefs = [
  ['select', 'MousePointer2', 'Select or move (V)'],
  ['pan', 'Hand', 'Pan (H)'],
  ['scale', 'Ruler', 'Set scale (S)'],
  ['outline', 'Pentagon', 'Coverage boundary (B)'],
  ['walls', 'BrickWall', 'Draw wall (W)'],
  ['racks', 'Columns3', 'Mark rack (R)'],
  ['omit', 'SquareDashed', 'Exclude area (E)'],
  ['MDF', 'Server', 'Place MDF (M)'],
  ['IDF', 'Network', 'Place IDF (I)'],
  ['aps', 'Wifi', 'Add one AP manually (A)'],
]
export function top(p, state) {
  return `<button class="brand" data-act="projects" title="Open plans">${avantorLogo}<span>SignalPlan</span></button>
  <div class="crumb">${btn('projects', 'Folder', `<span><small>Projects</small>${esc(p.name)}</span>${icon('ChevronDown', 14)}`, 'ghost name', 'aria-label="Projects" aria-haspopup="dialog"')}
  <button data-act="maps" class="ghost name mapName" aria-label="Maps in this project" title="Switch floors or buildings"><span><small>Maps · ${state.mapCount || 1}</small>${esc(mapName(p))}</span>${icon('ChevronDown', 14)}</button>
  ${p.demo ? '<span class="badge">Sample</span>' : ''}</div>
  <div class="actions"><button data-act="saveStatus" id="saved" aria-live="polite" title="${esc(state.saved)}" class="link ${/Offline|failed|New team/.test(state.saved) ? 'error' : state.saved?.startsWith('Saving') ? 'saving' : ''}">${icon(/Offline|failed|New team/.test(state.saved) ? 'TriangleAlert' : state.saved?.startsWith('Saving') ? 'RotateCcw' : 'CheckCheck', 16)}${esc(state.saved)}</button>
  ${btn('help', 'CircleHelp', '<span>Quick guide</span>', 'guideBtn', 'aria-label="Quick guide" title="How to plan a floor"')}
  ${teamMode ? btn('team', 'Network', '<span>Team</span>', 'outline', 'aria-label="Team"') : ''}
  ${btn('design', 'Sparkles', '<span>Design &amp; AI</span>', 'designLink', 'aria-label="Design &amp; AI" title="Design preferences and OpenAI"')}
  ${btn('import', 'Upload', '<span>Import plan</span>', 'outline', 'aria-label="Import plan" title="Choose files for a new or existing project"')}
  ${btn('export', 'Download', '<span>Export</span>' + icon('ChevronDown', 14), 'dark', 'aria-label="Export"')}</div>`
}
export function bars(p, state) {
  const { tool, view, zoom, layer } = state
  return {
    layoutBar: layoutTools(p, state),
    tools: toolDefs
      .map(([id, s, t], i) =>
        [2, 7].includes(i) ? '<div class="sep"></div>' + toolButton(id, s, t) : toolButton(id, s, t),
      )
      .join(''),
    views: [
      ['coverage', 'Radio', 'Coverage'],
      ['cabling', 'Cable', 'Cabling'],
      ['drawing', 'Layers', 'Drawing'],
    ]
      .map(([id, ico, label]) =>
        btn('view:' + id, ico, label, view === id ? 'on' : '', `aria-pressed="${view === id}"`),
      )
      .join(''),
    history:
      tiny('undo', 'Undo2', 'Undo (Ctrl+Z)', false, !state.canUndo) +
      tiny('redo', 'Redo2', 'Redo (Ctrl+Y)', false, !state.canRedo),
    zoom:
      tiny('out', 'Minus', 'Zoom out') +
      btn('fit', '', Math.round(zoom * 100) + '%', 'scale', 'title="Fit drawing"') +
      tiny('in', 'Plus', 'Zoom in') +
      '<div class="sep"></div>' +
      (p.image ? tiny('rotateDrawing', 'RotateCcw', 'Rotate drawing 90° left') : '') +
      tiny('fit', 'Maximize', 'Fit drawing'),
    legend:
      view === 'coverage' && state.stats
        ? `<button data-act="layer" class="legendKey" title="Toggle coverage and gaps">${layer === 'gaps' ? '<i class="dot over"></i>Gaps only · Show signal' : `<span>Signal <small>dBm</small></span><span class="spectrum">${p.cfg.target - 5}<i></i>${p.cfg.target + 14}</span>`}</button>`
        : tool === 'scale' && p.references?.length
          ? '<span class="dimLegend">D = dimension · select a length to zoom</span>'
          : view === 'cabling' && (!p.aps.length || !p.rooms.length || !p.ppm)
            ? '<span>Waiting for ' +
              (!p.rooms.length ? 'an MDF or IDF' : !p.ppm ? 'scale approval' : 'AP placement') +
              '</span>'
            : view === 'cabling'
              ? '<span><i class="dot ok"></i>Within limits</span><span><i class="dot over"></i>Over limit</span>'
              : `<span>${icon('Ruler', 15)}${sizeText(p)}</span>`,
  }
  function toolButton(id, s, t) {
    const inner = id === 'MDF' || id === 'IDF' ? `<span class="mini">${id}</span>` : ''
    return btn(
      'tool:' + id,
      s,
      inner,
      'tool' + (tool === id ? ' on' : ''),
      `title="${t}" aria-label="${t}" aria-pressed="${tool === id}"`,
    )
  }
}
export function sizeText(p) {
  const b = bounds(p.outline)
  return p.ppm
    ? `${inFeet(b.w / p.ppm, 1)} × ${inFeet(b.h / p.ppm, 1)} ft`
    : readyForPreview(p)
      ? 'Scale estimate ready'
      : 'Distance needed'
}

// Team projects store these keys, so a label change must preserve their meaning.
export const layoutNames = { balanced: 'Avantor Standard', standard: 'Full Coverage' }

export function layoutTools(p, s, review = false) {
  const density = review ? s.density : p.layoutDensity
  const active = review ? s.marking : s.tool
  const goal = p.cfg.redundancy === 'dual' ? 'dual' : 'single'
  const ready = review || readyForPreview(p)
  const state = (on) =>
    `aria-pressed="${!!on}"${!ready ? ' disabled title="Confirm a distance to preview layouts"' : ''}`
  const mode = (key) => {
    const id = `${review ? 'review' : 'map'}-${key}-hint`
    const help =
      key === 'balanced'
        ? 'Our default. Uses fewer APs when possible.'
        : 'May use extra APs to fill more gaps.'
    const count = review && s.choices?.[key] ? ` <strong>${s.choices[key].aps.length}</strong>` : ''
    const button = btn(
      (review ? 'density:' : 'layoutMode:') + key,
      '',
      `<span class="modeName">${layoutNames[key]}</span>${count}`,
      '',
      `aria-pressed="${density === key}" aria-describedby="${id}"${ready ? '' : ' disabled'}`,
    )
    return `<span class="modeChoice">${button}<span class="modeHint" id="${id}" role="tooltip">${help}${ready ? '' : ' Confirm a distance first.'}</span></span>`
  }
  const target = (key, label) =>
    btn((review ? 'goal:' : 'layoutGoal:') + key, '', label, '', state(goal === key))
  const room = (type) =>
    btn(
      (review ? 'previewRoom:' : 'tool:') + type,
      type === 'MDF' ? 'Server' : 'Network',
      'Add ' + type,
      'addRoom',
      `aria-pressed="${active === type}"`,
    )
  return `<div class="layoutStrip">
    <div class="stripSet"><span>AP layout</span><div class="stripOptions" role="group" aria-label="AP layout">${mode('balanced')}${mode('standard')}</div></div>
    <div class="stripSet"><span>Coverage goal</span><div class="stripOptions" role="group" aria-label="Coverage goal">${target('single', '1 AP')}${target('dual', '2 APs')}</div></div>
    <div class="stripRooms" role="group" aria-label="Equipment rooms">${room('MDF')}${room('IDF')}</div>
    ${btn(review ? 'previewList' : 'apList', 'Wifi', `AP list <strong>${p.aps.length}</strong>`, 'openInventory', `aria-pressed="${review ? !!s.listOpen : s.panel === 'apList'}"`)}
  </div>`
}

export function areaSummary(p) {
  if (!p.aps.length) return ''
  const all = p.aps.map((a) => equipment(p, a))
  const types = all.map(markerType)
  return `<div class="areaSummary" aria-label="AP markers">${Object.keys(markerNames)
    .filter(key => key !== 'hazloc' || types.includes(key))
    .map(
      (key) =>
        `<span><i class="${key}" style="background:${markerColors[key]}"></i>${markerNames[key]} <b>${types.filter(type => type === key).length}</b></span>`,
    )
    .join('')}</div>`
}
function apFields(p, a, i) {
  const hw = equipment(p, a)
  const detected = a.area ? equipment(p, { ...a, area: undefined }) : hw
  const assigned = a.model ? equipment(p, { ...a, model: undefined }) : hw
  const control = (
    field,
    label,
    options,
    defaultText,
  ) => `<label>${label}<select data-ap-field="${field}" data-ap-index="${i}" aria-label="${apLabel(a)} ${label.toLowerCase()}">
    <option value="">Auto · ${defaultText}</option>${Object.entries(options)
      .map(([key, text]) => `<option value="${key}" ${a[field] === key ? 'selected' : ''}>${text}</option>`)
      .join('')}</select></label>`
  const antenna = hw.assumed
    ? 'AP-ANT-311 estimate'
    : hw.model === 'AP-634'
      ? 'Custom external'
      : 'Integrated'
  return `<div class="apFields">
    ${control('area', 'Area', areaNames, areaNames[detected.area])}
    ${control('model', 'Model', Object.fromEntries(Object.keys(models).map(id => [id, modelLabel(id)])), modelLabel(assigned.model))}
    </div>${isHazloc(hw) ? `<small class="hazlocTag"><b>Hazardous location · ${hw.model}</b> ${hazlocNote}</small>` : ''}
    <small class="apEvidence">${hw.reason}${a.model ? ' · Model selected manually' : ''}<br>${antenna} · ${hw.gain} dBi · ${ft(hw.height)} high${hw.heightEstimated ? ' (est.)' : ''}</small>`
}
export function apInventory(p, s, review = false) {
  if (!p.aps.length)
    return (
      note(
        'No APs on this map yet. Confirm the scale, then choose a layout at the top of this panel or use Analyze with AI.',
      ) + btn('tool:aps', 'Wifi', 'Add one AP manually', 'wide')
    )
  const all = p.aps.map((a) => equipment(p, a))
  const mix = Object.keys(models)
    .map((id) => [id, all.filter((h) => h.model === id).length])
    .filter(([, n]) => n)
    .map(([id, n]) => n + ' × ' + modelLabel(id))
    .join(' · ')
  return `<div class="apInventory">
    <div class="inventoryLead">${review ? '' : modelMenu(p.cfg)}<b>${mix}</b>${areaSummary(p)}
    <p>${useArea(p.cfg) ? 'Auto uses AP-635 in offices and AP-634 in warehouses.' : 'Auto uses ' + p.cfg.model + ' across this map.'} Corrections pin the AP.${review ? ' Edits follow this location when it exists in both layouts. Apply to save.' : ' Select an AP number to see its details or unpin it.'}</p>
    <p>For a hazardous location, choose <b>HazLoc · AP-565EX</b> under Model on that AP. Look for the orange hexagon.</p>
    ${s.view === 'cabling' ? '<p>The ring keeps the marker color. A green center passes both cable limits. Red exceeds a limit.</p>' : ''}
    </div>
    ${p.aps
      .map((a, i) => {
        const h = all[i],
          wire = s.wires?.[i]
        return `<article class="apCard" style="--area-color:${markerColor(h)}">
      <div class="apLine">${btn((review ? 'previewPick:' : 'pick:aps:') + i, '', apLabel(a), 'apNumber', `title="Find ${apLabel(a)} on map"`)}<b>${h.model}</b>${a.locked ? icon('Pin', 13) : ''}
      <span class="${wire?.status || ''}">${wire ? roomLabel(wire.room) + ' · ' + ft(wire.total) : 'No run'}</span></div>
      ${apFields(p, a, i)}</article>`
      })
      .join('')}
  </div>`
}
function modelMenu(c) {
  const selected = useArea(c) ? 'auto' : c.model
  const items = {
    auto: 'By area · 635 / 634',
    ...choices.model,
  }
  return `<label class="model">${icon('Wifi', 20)}
  <span><select aria-label="Access point model" id="model" name="model" data-cfg>${Object.entries(items)
    .map(([id, label]) => `<option ${id === selected ? 'selected' : ''} value="${id}">${label}</option>`)
    .join('')}</select>
  <small>${useArea(c) ? 'AP-635 office · AP-634 warehouse' : c.model === hazlocModel ? 'Hazardous location · whole floor' : models[c.model].label}</small></span>${icon('ChevronDown', 16)}</label>`
}
function gain(c) {
  return `<div class="antennaChoice">${num('gain', 'AP-634 net gain (optional)', c.gain, 'dBi', ...limits.gain, 'any', 'data-cfg placeholder="5"')}<small>Leave blank to use 5 dBi for the AP-ANT-311. Verify the external antenna before installation.</small></div>`
}
function auto(p, s) {
  if (!readyForPreview(p))
    return primary('tool:scale', p.scaleHint?.ratio ? 'Review scale' : 'Confirm a distance', 'Ruler')
  if (hasAnalysis(p)) return primary('layouts', p.aps.length ? 'Compare layouts' : 'Review layout', 'Layers')
  return primary('auto', 'Auto-place APs', 'Radio')
}
function aiStatus(p) {
  if (p.analyzedAt)
    return (
      'Last AI analysis · ' +
      new Date(p.analyzedAt).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    )
  return p.suggestions?.ai || Array.isArray(p.review) ? 'Previous AI analysis' : 'No AI analysis recorded'
}

function findings(p) {
  const a = p.suggestions
  if (!a?.ai) return ''
  const counts = [
    [a.walls?.length, 'wall', 'walls'],
    [a.racks?.length, 'rack row', 'rack rows'],
    [a.spaces?.length, 'area type', 'area types'],
    [a.zones?.length, 'priority area', 'priority areas'],
    [a.omit?.length, 'mount exclusion', 'mount exclusions'],
  ]
  return counts
    .filter(([n]) => n)
    .map(([n, one, many]) => n + ' ' + (n === 1 ? one : many))
    .join(' · ')
}
function planActions(p, s) {
  if (hasAnalysis(p)) return foot(auto(p, s))
  if (!p.image) return foot(auto(p, s))
  const ready = readyForPreview(p)
  const local = ready
    ? btn('auto', 'Radio', 'Auto-place APs <small>No AI</small>', 'wide localAP')
    : auto(p, s)
  const ai = btn('analyzeMap', 'Sparkles', 'Analyze with AI', 'wide ai')
  const disclosure = s.aiConnected
    ? 'OpenAI receives this map, settings and notes. API charges apply.'
    : 'Team AI is offline. Select Analyze with AI to check the connection.'
  return foot(`<div class="planActions">${ai}<small>${disclosure}</small>${local}</div>`)
}

function setupPanel(p, s) {
  const evidence = !p.ppm && scaleEvidence(p)
  const ready = readyForPreview(p)
  const references = evidence?.canPreview ? evidence.group.length : p.references?.length || 0
  const printed = !ready && p.scaleHint?.ratio && !evidence?.conflict
  const suggested = printed ? (p.scaleHint.pxPerPoint * 72) / (0.0254 * p.scaleHint.ratio) : evidence?.ppm
  const size =
    ready || printed
      ? sizeText({ ...p, ppm: p.ppm || suggested, outline: p.suggestions?.boundary || p.outline })
      : ''
  const hint =
    evidence?.areaEstimate
      ? esc(evidence.source) + '. Check that the outline covers the same floor as the printed total.'
      : (evidence?.assumed && ready) || /assumes millimeters/i.test(p.source)
      ? 'Assumes millimeters. Check a printed distance before applying the layout.'
      : printed
        ? 'Printed scale 1:' + p.scaleHint.ratio + ' · Verify the sheet size before using this estimate.'
        : size
          ? p.ppm && !/estimate/i.test(p.source)
            ? esc(p.source)
            : 'Estimated size · verify a known length'
          : hasAnalysis(p)
            ? 'One known distance or the outlined floor area is needed. Choose Set scale to enter either one.'
            : 'You can mark rooms now. Use AI to look for dimensions or enter one known length.'
  const rooms = p.rooms
    .map((r, i) =>
      btn('pick:rooms:' + i, r.id.startsWith('MDF') ? 'Server' : 'Network', roomLabel(r), 'roomTag'),
    )
    .join('')
  const measured = size ? `<strong>${size}</strong>` : '<strong>Scale needs a check</strong>'
  return (
    head('Map setup', false, btn('maps', 'Layers', 'Maps · ' + (s.mapCount || 1), 'link')) +
    content(
      `
    <div class="mapSetup">
      ${hasAnalysis(p) ? `<div class="analysisDone"><strong>${icon('CircleCheck', 16)} AI analysis complete</strong>${findings(p) ? '<p>' + findings(p) + '</p>' : ''}<p>${ready ? 'Review your layout, compare AP counts or add equipment rooms.' : 'Confirm one distance to open the layout automatically.'}</p></div>` : ''}
      <div class="setupMeasure ${ready ? '' : 'pending'}">
        <div>${icon(ready ? 'CircleCheck' : 'Ruler', 16)}<b>${references ? references + (references === 1 ? ' dimension' : ' dimensions') + ' found' : ready ? 'Scale available' : 'Measurement check'}</b>
        ${btn('tool:scale', '', ready ? 'Review' : 'Set scale', 'link')}</div>
        ${measured}<p>${hint}</p>
        ${printed ? btn('useHint', 'Ruler', 'Use printed scale', 'link') : ''}
      </div>
      <div class="setupRooms">
        <h3>Equipment rooms <span>${p.rooms.length}</span></h3>
        <p>${p.rooms.length ? 'Add another room or drag a marker to move it.' : 'Choose Add MDF or Add IDF at the top of this panel, then click the map. Repeat for each room.'}</p>
        ${rooms ? `<div class="roomTags">${rooms}</div>` : ''}
      </div>
      <div class="setupDesign">
        <div><h3>Design</h3>${tabButton('design', 'Edit settings')}</div>
        <p>${useArea(p.cfg) ? 'By area · 635 / 634' : 'Aruba ' + esc(p.cfg.model)} · ${p.cfg.target} dBm</p>
        <p class="aiRecord">${icon('Sparkles', 14)}${esc(aiStatus(p))}</p>
      </div>
      ${heightSummary(p)}
      ${p.suggestions ? tabButton('detect', 'Review detected features') : ''}
      ${btn('addMap', 'Plus', 'Add map', 'link moreMap')}
    </div>` + reviewNotes(p),
    ) +
    planActions(p, s)
  )
}

function nextStep(p, s) {
  const wired = s.view === 'cabling'
  const ready = readyForPreview(p)
  let title,
    text,
    action = ''
  if (!ready) {
    title = hasAnalysis(p) ? 'AI finished · Scale needed' : 'Confirm one distance'
    text = hasAnalysis(p)
      ? (findings(p) ? findings(p) + '. ' : '') +
        'AP placement is paused. Your analysis is saved. Click both ends of a known distance and enter its length, or choose Square feet and enter the outlined floor area.'
      : p.references?.length
        ? 'Choose a printed length and check its endpoints. That gives SignalPlan the distance needed for APs and cable runs.'
        : 'Click both ends of a known distance on the map, enter the length in feet, then choose Use distance.'
  } else if (!p.aps.length) {
    title = hasAnalysis(p)
      ? 'AI analysis complete'
      : p.rooms.length
        ? 'Equipment rooms marked'
        : 'Set up this floor'
    text = hasAnalysis(p)
      ? `Compare ${layoutNames.balanced} and ${layoutNames.standard}, change the coverage goal or add an IDF.`
      : 'Mark all your rooms first. Choose Analyze with AI to read the drawing or Auto-place APs to use existing measurements.'
    if (p.image) action = btn('setup', 'Layers', 'Map setup', 'wide')
  } else if (!p.rooms.length && wired) {
    title = 'Where is your MDF?'
    text = 'Select Add MDF and click its location on the floor. The cable schedule will update for every AP.'
  } else if (!p.ppm) {
    title = 'Review your scale'
    text = 'Check the estimated size to calculate coverage and cable runs for the APs already on the map.'
    action = primary('tool:scale', 'Check scale', 'Ruler')
  } else return ''
  return `<div class="nextStep"><div>${icon('ArrowRight', 15)}${title}</div><p>${text}</p>${action}</div>`
}
const noRoom = () => note('Choose Add MDF or Add IDF at the top of this panel to check cable reach.')
export function cableSummary(p, s) {
  const ok = s.wires.filter((w) => w?.status === 'ok').length
  const longest = Math.max(...s.wires.map((w) => w?.total ?? 0), 0)
  const over = s.wires.filter((w) => w?.status === 'over').length
  return !p.rooms.length
    ? noRoom()
    : !p.aps.length || !p.ppm || !(ok + over)
      ? row('Equipment rooms', p.rooms.length)
      : `<div class="checkline${over ? ' alert' : ''}">${icon(over ? 'TriangleAlert' : 'CircleCheck', 19)}<span>${over ? over + ' over limit' : 'All runs within limits'}</span><b>${ok}/${ok + over}</b></div>` +
        row('Longest channel', ft(longest)) +
        row('Equipment rooms', p.rooms.length)
}
export function reviewNotes(p, open = false) {
  return p.review?.length
    ? `<details class="reviewNotes" ${open ? 'open' : ''}><summary>${icon('Sparkles', 15)} AI site checks · ${p.review.length}</summary><ul>${p.review.map((t) => '<li>' + esc(t) + '</li>').join('')}</ul></details>`
    : ''
}
function overview(p, s) {
  const t = s.stats,
    c = p.cfg,
    warning = s.issues.filter((i) => i.length).length
  const summary = t
    ? `<div class="summary">
    <div class="ring"><svg viewBox="0 0 108 108"><circle cx="54" cy="54" r="48"/><circle class="progress" cx="54" cy="54" r="48" pathLength="100" stroke-dasharray="${(100 * t.primary) / t.n} 100"/></svg>
    <div><strong>${percent(t.primary, t.n)}</strong><small>Coverage</small></div></div>
    <div class="figures">${row('Access points', p.aps.length)}${row('2+ APs', percent(t.secondary, t.n))}
    ${btn('layer', '', `<span>Gap samples</span><b>${t.gaps}</b>`, 'gap' + (t.gaps ? ' hot' : ''), 'title="Toggle gaps only"')}</div></div>`
    : p.aps.length && p.ppm
      ? note('Check the scale and coverage area.')
      : row('Access points', p.aps.length)
  return (
    head('Plan overview', false, tiny('settings', 'SlidersHorizontal', 'Planning settings')) +
    content(
      nextStep(p, s) +
        `<div class="sub">${icon('Scan', 15)}${sizeText(p)}<i></i>${p.ppm ? Math.round(squareFeet(area(p.outline) / p.ppm ** 2)).toLocaleString('en-US') + ' ft²' : readyForPreview(p) ? 'Preview APs' : 'Set scale'}</div>` +
        (p.notice ? note(esc(p.notice), 'warn') : '') +
        (/estimate/i.test(p.source)
          ? note('Estimated scale. Verify a long dimension on site before installation.', 'warn') +
            tabButton('tool:scale', 'Check scale')
          : '') +
        sect(
          'Signal coverage',
          summary +
            (t?.focusTotal
              ? row(
                  'Priority · ' + (c.redundancy === 'dual' ? '2+ APs' : '1+ AP'),
                  percent(t.focusCount, t.focusTotal),
                )
              : '') +
            (c.redundancy === 'dual' ? row('Coverage goal', '2 APs at target') : '') +
            `<button class="detail" data-act="settings">${icon('Activity', 14)}5 GHz · ${c.target} dBm target${icon('ChevronRight', 14)}</button>` +
            (warning
              ? btn(
                  'issues',
                  'TriangleAlert',
                  warning + (warning === 1 ? ' mount to review' : ' mounts to review'),
                  'warning wide',
                )
              : ''),
          t ? tabButton('layer', s.layer === 'gaps' ? 'Show all' : 'View gaps') : '',
        ) +
        sect(
          'Access points',
          areaSummary(p) +
            modelMenu(c) +
            (p.aps.some((a) => equipment(p, a).assumed)
              ? '<small class="apEvidence">AP-634 assumes AP-ANT-311 · 5 dBi net. Check the antenna in settings.</small>'
              : '') +
            heightSummary(p) +
            row('Target spacing', ft(c.spacing)),
          tabButton('settings', 'Edit'),
        ) +
        sect(
          'Cable runs',
          cableSummary(p, s),
          tabButton('view:cabling', 'Details ' + icon('ChevronRight', 13)),
        ) +
        (p.image ? row('OpenAI', esc(aiStatus(p))) : '') +
        reviewNotes(p) +
        sect(
          'Floor plan',
          row('Scale', esc(p.source)) +
            row('Walls / rack rows', p.walls.length + ' / ' + p.racks.length) +
            (p.suggestions ? btn('detect', 'ScanSearch', 'Review detections', 'wide') : '') +
            btn('drawing', 'Layers', 'Edit drawing', 'wide'),
          tabButton('tool:scale', 'Calibrate'),
        ),
    ) +
    planActions(p, s)
  )
}
function cabling(p, s) {
  const list = s.wires.map((w, i) => ({ w, i })).sort((a, b) => (b.w?.total || 0) - (a.w?.total || 0))
  return (
    head('Cable runs', false, tiny('wireFAQs', 'SlidersHorizontal', 'Cable assumptions')) +
    content(
      nextStep(p, s) +
        (/estimate/i.test(p.source)
          ? note('Cable lengths use an estimated scale. Check the drawing and actual pathways.', 'warn')
          : '') +
        sect(
          'Copper limits',
          row('Permanent link', '295.3 ft') +
            row('Channel with cords', ft(channelLimit(p.cfg))) +
            btn('design', 'SlidersHorizontal', 'Design preferences', 'wide') +
            btn('wireFAQs', 'Settings2', 'Route allowances', 'wide'),
        ) +
        sect(
          'Equipment rooms',
          (!p.rooms.length ? noRoom() : '') +
            p.rooms
              .map((r, i) =>
                btn(
                  'pick:rooms:' + i,
                  'Server',
                  roomLabel(r) +
                    `<span class="tail">${s.wires.filter((w) => w?.room === r).length} runs</span>`,
                  'listitem',
                ),
              )
              .join(''),
        ) +
        sect(
          'AP schedule',
          (s.wires.some(Boolean) ? cableSummary(p, s) : row('Access points', p.aps.length)) +
            (s.wires.some(Boolean)
              ? '<p class="muted">Select a run to trace its route. Dashed lines use a right-angle estimate.</p>'
              : '') +
            list
              .map(({ w, i }) =>
                btn(
                  'pick:aps:' + i,
                  '',
                  `<i class="dot ${w?.status || ''}"></i>${apLabel(p.aps[i])}<span class="via">${w ? roomLabel(w.room) : 'Unassigned'}</span><b class="tail ${w?.status || ''}">${ft(w?.total)}</b>${icon('ChevronRight', 14)}`,
                  'listitem',
                ),
              )
              .join(''),
          s.wires.some(Boolean) ? tabButton('csv', 'CSV ' + icon('Download', 13)) : '',
        ),
    ) +
    planActions(p, s)
  )
}
function assumptions(p, s, cableOnly = false) {
  const c = p.cfg
  const group = (fields) =>
    `<div class="pair">${fields.map(([k, title, unit]) => setting(c, k, title, unit)).join('')}</div>`
  return (
    head(cableOnly ? 'Cable settings' : 'Planning settings') +
    content(
      cableOnly
        ? sect(
            'Per cable run',
            group([
              ...(c.heights ? [] : [['rise', 'Total vertical', 'ft']]),
              ['slack', 'Service loops', 'ft'],
              ['cords', 'Patch cords total', 'ft'],
            ]) +
              note(
                'Enter both ends combined per run. Plan distance + vertical + loops must stay within 295.3 ft. Include all cords for the ' +
                  ft(channelLimit(c)) +
                  ' channel check.',
              ) +
              (c.heights
                ? num(
                    'extraRise',
                    'Extra vertical per run',
                    inFeet(c.heights.extra),
                    'ft',
                    0,
                    328.08,
                    'any',
                    'required',
                  )
                : '') +
              `<p class="muted">${c.heights ? 'Each run includes the AP height plus extra vertical cable.' : 'Enter the full rise and drop for each run.'} Review penetrations, tray detours, patching, cable type and site conditions with your installer.</p>`,
          )
        : sect(
            'Access point',
            modelMenu(c) +
              gain(c) +
              heightSummary(p) +
              group([
                ...(c.heights ? [] : [['height', 'Mount height', 'ft']]),
                ['power', 'Radio TX', 'dBm'],
                ['spacing', 'AP spacing', 'ft'],
                ['clearance', 'Wall clearance', 'ft'],
                ['rackClearance', 'Rack clearance', 'ft'],
              ]) +
              `<p class="muted">Open areas use a minimum of ${ft(c.spacing * 0.65)}. Walls and racks can require closer APs. ${layoutNames.balanced} tries to spread these pairs out.</p>`,
          ) +
            sect(
              '5 GHz link budget',
              group([
                ['target', 'Signal target', 'dBm'],
                ['client', 'Client EIRP', 'dBm'],
                ['device', 'Client height', 'ft'],
                ['margin', 'Loss reserve', 'dB'],
                ['exponent', 'Path loss n', ''],
              ]) +
                note(
                  'Use the weakest client you need to serve. Verify antenna orientation, power and stock levels on site.',
                ) +
                btn('help', 'BookOpen', 'How estimates work', 'wide'),
            ),
    ) +
    foot(!cableOnly && pendingLayout(p) ? auto(p, s) : primary('home', 'Done', 'Check'))
  )
}
function drawingPanel(p, s) {
  return (
    head('Floor plan', false) +
    content(
      sect(
        'Map scale',
        nextStep(p, s) +
          row('Drawing', sizeText(p)) +
          row('Source', esc(p.source)) +
          btn('tool:scale', 'Ruler', 'Set scale', 'wide') +
          (p.image ? row('AI', esc(aiStatus(p))) : ''),
      ) +
        (p.image ? sect('Drawing heights',
          rackNotes(p) +
          (s.recoveredLegend ? btn('saveRackLegend', 'Check', 'Save recovered rack heights', 'primary wide') : '') +
          btn('sheetHeights', 'ScanSearch', 'Read heights from PDF', 'wide') +
          (canEnterUpright(p) ? btn('enterUpright', 'Ruler', p.sheetHeights ? 'Edit upright height' : 'Enter upright height', 'wide') : '')) : '') +
        reviewNotes(p) +
        sect(
          'Plan features',
          toolDefs
            .slice(3, 7)
            .map(([id, ico]) =>
              btn(
                'tool:' + id,
                ico,
                { outline: 'Trace boundary', walls: 'Draw walls', racks: 'Mark racks', omit: 'Exclude area' }[
                  id
                ] + `<span class="tail">${p[id].length}${id === 'outline' ? ' points' : ''}</span>`,
                'listitem',
              ),
            )
            .join('') +
            btn(
              'tool:zones',
              'Target',
              'Mark priority area<span class="tail">' + (p.zones?.length || 0) + '</span>',
              'listitem',
            ) +
            (p.image
              ? btn(
                  'detect',
                  'ScanSearch',
                  p.suggestions ? 'Review detections' : 'Scan for walls & racks',
                  'wide',
                )
              : '') +
            btn(
              'togglePins',
              s.showPins ? 'EyeOff' : 'Eye',
              s.showPins ? 'Hide markers' : 'Show markers',
              'wide',
            ),
        ) +
        sect('Place equipment', btn('tool:aps', 'Wifi', 'Add one AP manually', 'wide')) +
        note('Click any wall, rack or marker to inspect it. Drag APs and rooms to move them.'),
    ) +
    planActions(p, s)
  )
}
function scaleCard(p, s) {
  const ev = scaleEvidence(p)
  if (!ev) return ''
  const { refs, group, ppm, conflict, blocked } = ev
  const size = sizeText({ ...p, ppm, outline: p.suggestions?.boundary || p.outline })
  if (ev.areaEstimate) return `<div class="evidence">
    <div class="captionRow">${icon('ScanSearch', 16)} Printed floor area</div>
    <h3>${esc(ev.source)}</h3><strong>${size}</strong>
    <p>Check that the boundary covers the entire stated floor. This estimate assumes the same scale in both directions. Verify a known distance before installation.</p>
    ${btn('adoptScale', 'Ruler', 'Apply area estimate only', 'link')}</div>`
  const multiple = group.length > 1
  const match = multiple
    ? `${group.length} matching ${group.every((r) => r.origin === 'PDF') ? 'PDF ' : ''}dimensions`
    : 'Single dimension'
  const status = conflict ? 'Conflicting scales' : match
  const details =
    ev.checked && ev.canPreview
      ? 'The sheet has no printed ratio. Lines match on both axes. Check a long span and confirm millimeters before applying.'
      : ev.assumed && ev.canPreview
      ? 'The drawing omits units. These spans agree if the numbers are millimeters. Check a long span below before applying.'
      : ev.scanEstimate && ev.canPreview
        ? 'Local scan matched horizontal and vertical lengths inside the floor. Preview APs now, then verify a long distance on site.'
        : conflict
          ? 'The readings disagree. Select a dimension below, check both endpoints, then use that length. You can also mark a known distance.'
          : blocked
            ? ev.canPreview
              ? 'The sheet has a scale warning. Preview with this estimate, then verify a long distance on site.'
              : 'The sheet has a scale warning. Check the endpoints of a printed length before using it.'
            : ev.auto
              ? 'Matched PDF labels to dimension lines. Check the boundary before planning.'
              : 'Check both ends of the highlighted lines before using this estimate.'
  const controls = refs
    .map((r, i) =>
      btn(
        'reference:' + i,
        '',
        `<b>D${i + 1}</b>${esc(r.label)}<small>${r.origin}${r.assumed ? ' · assumed' : ''}</small>`,
        'ref' + (s.refIndex === i ? ' active' : '') + (group.includes(r) ? '' : ' outlier'),
      ),
    )
    .join('')
  return `<div class="evidence"><div class="captionRow">${icon('ScanSearch', 16)}${p.planPanel ? 'Floor plan isolated' : 'Dimension check'}</div>
  <h3>${status}</h3>${conflict && !multiple ? '' : `<strong>${size}</strong><small>Estimated boundary</small>`}
  ${multiple ? `<p>${(ev.spread * 100).toFixed(1)}% spread across ${group.length} readings</p>` : ''}
  <p>${details}</p>
  ${ev.supplemental ? '<p>Excluded ' + ev.supplemental + ' other reading' + (ev.supplemental === 1 ? '' : 's') + ' from this estimate. Check them below.</p>' : ''}
  <details class="measurementList" ${!ev.canPreview || s.refIndex != null ? 'open' : ''}><summary>Check dimensions · D1–D${refs.length}</summary>
  <p>D labels mark lengths. Click one to see its endpoints. Numbered markers show APs after placement.</p>
  <div class="refs">${controls}</div>
  ${s.refIndex != null && refs[s.refIndex] ? btn('allRefs', 'Maximize', 'Show all dimensions', 'link') : ''}
  </details>
  ${!conflict ? (ev.canPreview ? btn('adoptScale', 'Ruler', p.ppm ? 'Use detected scale' : 'Apply scale only', 'link') : primary('adoptScale', p.ppm ? 'Use detected scale' : 'Use estimated scale', 'Check')) : ''}
  ${(conflict || ev.scanEstimate) && s.refIndex != null && refs[s.refIndex] ? primary('singleScale', 'Use only ' + esc(refs[s.refIndex].label), 'Ruler') : ''}</div>`
}
function scalePanel(p, s) {
  const hint = p.scaleHint,
    d = s.pending.length === 2 ? distance(...s.pending) : 0
  const width = bounds(p.suggestions?.boundary || p.outline).w,
    isArea = ['sqft', 'sqm'].includes(s.unit)
  const unit = select(
    'unit',
    'Units',
    { ft: 'Feet', in: 'Inches', sqft: 'Square feet', m: 'Meters', mm: 'Millimeters', sqm: 'Square meters' },
    s.unit || 'ft',
  )
  return (
    head('Scale & dimensions') +
    content(
      (s.pending.length || p.ppm ? '' : nextStep(p, s)) +
        scaleCard(p, s) +
        reviewNotes(p) +
        (p.ppm && p.suggestions?.ai ? primary('keepScale', 'Keep scale & review features', 'Check') : '') +
        (p.image && (!p.suggestions?.ai || (!p.ppm && !scaleEvidence(p)?.canPreview))
          ? `<div class="readPlan">
      ${btn('ocr', 'ScanSearch', 'Read labels on this device', 'wide')}
      <p class="muted">${s.readNote ? esc(s.readNote) : 'Use local scanning for images. AI can also suggest walls, racks and labeled closets.'}</p></div>`
          : '') +
        (p.scaleHint?.ratio || p.ppm || (!p.references?.length && !scaleEvidence(p)?.areaEstimate)
          ? sect(
              'Drawing scale',
              (p.ppm ? row('Current size', sizeText(p)) + row('Source', esc(p.source)) : '') +
                (hint?.ratio
                  ? note(
                      `PDF scale 1:${hint.ratio} · estimated width ${ft(width / hint.ppm)}. Verify the original sheet size and view.`,
                    ) + primary('useHint', 'Use printed scale', 'Check')
                  : p.references?.length
                    ? ''
                    : note(esc(hint?.warning || 'Use a known width, distance or room area.'))) +
                (hint
                  ? `<details><summary>Enter a sheet scale</summary>${num('ratio', 'PDF scale denominator', '', '1 : n', 1, 100000)}${btn('ratio', 'Check', 'Use ratio', 'wide')}</details>`
                  : ''),
            )
          : '') +
        sect(
          isArea ? 'Known area' : d ? 'Known distance' : 'Quick reference',
          (p.dimensionLabels?.length && !isArea
            ? `<details><summary>Use a printed length</summary><p class="muted">Choose a label, then mark its two endpoints.</p><div class="refs">${p.dimensionLabels.map((t, i) => btn('knownLabel:' + i, '', esc(t), 'ref')).join('')}</div></details>`
            : '') +
            `<p class="muted">${isArea ? (d ? 'Enter the area of that rectangle.' : 'Click opposite corners of a rectangular room, or use the whole outlined area.') : d ? 'Enter the actual distance between your two marks.' : s.pending.length ? 'Click the second point on the drawing.' : 'Enter the real width of the dotted boundary, or click two points on any known dimension.'}</p>
    <div class="pair">${num('known', isArea ? (d ? 'Room area' : 'Outlined area') : d ? 'Distance' : 'Boundary width', s.known || '', '', 0.001, 10000000)}${unit}</div>` +
            primary(
              'measure',
              isArea ? 'Use area' : d ? 'Use distance' : 'Use boundary width',
              'Ruler',
              s.pending.length === 1,
            ) +
            (s.pending.length ? btn('resetPoints', 'RotateCcw', 'Start again', 'wide') : '') +
            btn('tool:outline', 'Pentagon', 'Adjust boundary', 'wide'),
        ) +
        note(
          'Know the square footage? Select Square feet and click opposite room corners. Use a long reference to reduce scale error.',
        ),
    ) +
    foot(
      !s.pending.length && pendingLayout(p)
        ? auto(p, s)
        : !s.pending.length && p.image && !p.aps.length
          ? primary('setup', 'Back to map setup', 'ArrowLeft')
          : readyForPreview(p) && !s.pending.length
            ? auto(p, s)
            : btn('home', 'ArrowLeft', 'Back to plan', 'wide'),
    )
  )
}
function detections(p, s) {
  const a = p.suggestions,
    left = (k) => (a[k] || []).filter((_, i) => !s.rejected.has(k + i)).length
  const toggle = (key, title) =>
    `<label class="tick"><input type="checkbox" id="${key}" ${s[key] ? 'checked' : ''}>${title}</label>`
  return (
    head('Review drawing') +
    content(
      (!p.ppm
        ? scaleCard(p, s)
        : p.references?.length
          ? `<div class="evidence"><div class="captionRow">${icon('Ruler', 15)}${esc(p.source)}</div><strong>${sizeText(p)}</strong>${btn('tool:scale', '', 'Review measurements', 'link')}</div>`
          : '') +
        reviewNotes(p) +
        (p.image ? btn('design', 'Sparkles', 'Design &amp; AI', 'wide') : '') +
        sect(
          a.ai ? 'OpenAI suggestions' : 'Suggested features',
          note(
            'Click an orange suggestion to exclude it. Click again to restore. Borders and text can look like walls.',
          ) +
            toggle(
              'useWalls',
              left('walls') + (left('walls') === 1 ? ' wall' : ' walls') + ' · Drywall, 3 dB',
            ) +
            toggle(
              'useRacks',
              left('racks') +
                (left('racks') === 1 ? ' rack' : ' racks') +
                ' · ' +
                rackStyle(p.cfg).material.replace(' rack', '') +
                ', ' +
                rackStyle(p.cfg).loss +
                ' dB',
            ) +
            (a.zones?.length
              ? toggle(
                  'useZones',
                  left('zones') + (left('zones') === 1 ? ' priority area' : ' priority areas'),
                )
              : '') +
            (a.omit?.length
              ? toggle(
                  'useOmit',
                  left('omit') +
                    (left('omit') === 1 ? ' no-mount area' : ' no-mount areas') +
                    ' · keep coverage',
                )
              : '') +
            (a.boundary ? scaleEvidence(p)?.areaEstimate
              ? note('The area estimate uses the proposed perimeter. Set a known distance to use a different outline.')
              : toggle('useBoundary', 'Proposed floor boundary') : '') +
            (a.rooms?.length
              ? toggle(
                  'useRooms',
                  left('rooms') + ' labeled MDF / IDF ' + (left('rooms') === 1 ? 'location' : 'locations'),
                )
              : '') +
            (!p.rooms.length && !a.rooms?.length
              ? note('No confirmed closet. Mark an MDF or IDF to calculate cable runs.')
              : '') +
            `<p class="muted">Apply the marks you want, then select any of them to change the loss or remove it.</p>` +
            btn('tool:outline', 'Pentagon', 'Trace coverage area', 'wide') +
            (readyForPreview(p) && !scaleEvidence(p)?.areaEstimate ? btn('featuresOnly', 'Check', 'Apply features only', 'wide') : '') +
            btn('skipDetect', 'X', 'Skip suggestions', 'wide'),
        ),
    ) +
    foot(readyForPreview(p) ? auto(p, s) : primary('acceptDetect', 'Apply features & set scale', 'Check'))
  )
}
const mountOption = (checked) =>
  `<label class="tick"><input type="checkbox" id="mountOnly" ${checked ? 'checked' : ''}>Keep testing signal in this area</label>`
function toolPanel(p, s) {
  const t = s.tool,
    count = s.pending.length
  const draft = draftCable(p, s)
  const title = {
    MDF: 'Place MDF',
    IDF: 'Place IDF',
    aps: 'Add one AP manually',
    walls: 'Draw walls',
    racks: 'Mark racks',
    zones: 'Mark priority area',
    omit: 'Exclude area',
    outline: 'Trace boundary',
    route: 'Trace cable',
  }[t]
  const barrier = ['walls', 'racks'].includes(t)
  const message = {
    MDF: 'Click the map once to mark the main equipment room. Each AP uses the nearest room by estimated cable length.',
    IDF: 'Click the map to mark an additional equipment room. Unassigned APs use the shortest estimated run.',
    aps: hasAnalysis(p)
      ? 'Click the map to add a pinned AP. It stays in place when you compare layouts.'
      : 'Click the map to add one pinned AP. To plan the whole floor, choose Auto-place APs below.',
    walls: 'Click both ends of each wall segment.',
    racks: 'Click opposite corners of each rack row. APs and coverage samples stay out of racks.',
    zones:
      'Click two opposite corners. The planner gives this area extra weight, while reporting coverage across the full floor.',
    omit: 'Click opposite corners to prevent AP mounts. Check below to keep measuring estimated coverage here.',
    outline:
      'Click opposite corners for a rectangle. For other shapes, click every corner in order and close the boundary.',
    route:
      'Click each bend from the room toward the AP. The final segment connects to the AP when you finish.',
  }[t]
  return (
    head(title) +
    content(
      sect(
        'On the drawing',
        note(message) +
          (t === 'omit' ? mountOption(s.mountOnly) : '') +
          (barrier ? materialForm(t, s.material, s.loss) : '') +
          (t === 'racks' ? rackField(p, s) : '') +
          (t === 'outline' && count === 2 ? primary('rectOutline', 'Use rectangle', 'Square') : '') +
          (t === 'route' ? row('Destination', apLabel(p.aps[s.routeIndex])) : '') +
          (draft ? row('Full channel', ft(draft.total)) + cableResult(draft) : '') +
          (count
            ? btn('backPoint', 'Undo2', 'Undo point', 'wide', count === 1 && t === 'route' ? 'disabled' : '')
            : '') +
          (p[t] ? row('On this floor', p[t].length) : '') +
          (t === 'MDF' || t === 'IDF'
            ? row('Rooms already marked', p.rooms.length) +
              note(
                !readyForPreview(p)
                  ? 'You can mark rooms before setting the scale. Cable lengths need a confirmed distance.'
                  : !p.aps.length
                    ? hasAnalysis(p)
                      ? 'Your layout will use this room when you return to the preview.'
                      : 'Mark all of your rooms first. You control when analysis starts.'
                    : 'Cable runs update as soon as you place the room.',
              )
            : '') +
          (t === 'walls' ? btn('tool:racks', 'Columns3', 'Mark racks', 'wide') : '') +
          (t === 'racks' ? btn('tool:MDF', 'Server', 'Next · Place MDF', 'wide') : ''),
      ),
    ) +
    foot(
      t === 'MDF' || t === 'IDF'
        ? btn('home', 'X', 'Cancel placement', 'wide')
        : t === 'aps'
          ? auto(p, s) + btn('home', '', 'Exit manual placement', 'link wide')
          : t === 'route'
            ? primary('finish', 'Finish route', 'Check')
            : t === 'outline'
              ? primary('finish', 'Close boundary', 'Pentagon', count < 3)
              : primary('home', 'Done', 'Check'),
    )
  )
}
function materialForm(t, material, loss) {
  const choices = Object.keys(materials).filter((m) => m.includes('rack') === (t === 'racks'))
  return (
    select('material', 'Material', Object.fromEntries(choices.map((k) => [k, k])), material) +
    num('loss', 'Loss per crossing', loss, 'dB', 0, 80)
  )
}
function cableResult(w) {
  if (w.status === 'ok')
    return note(`Within limits · ${ft(w.remaining)} spare. ${w.crossing ? 'Check wall or rack crossings.' : 'Confirm the installed route.'}`, 'ok')
  const limit = w.linkOver && w.channelOver ? 'Both cable limits exceeded' : w.linkOver ? 'Permanent link over limit' : 'Full channel over limit'
  // Round up so following the displayed reduction always brings the run into range.
  const reduction = (Math.ceil(inFeet(-w.remaining, 8) * 10) / 10).toFixed(1)
  return note(`${limit}. Shorten the run by ${reduction} ft or more, or add an IDF.`, 'over')
}
function inspect(p, s) {
  const { kind: k, index: i } = s.selection,
    q = p[k][i],
    w = s.wires[i]
  let title, body
  if (k === 'aps') {
    title = apLabel(q)
    body =
      sect(
        'Access point',
        row('Hardware', 'Aruba ' + modelLabel(equipment(p, q).model)) +
          apFields(p, q, i) +
          '<small class="apEvidence">Changing area or model pins this AP for replanning.</small>' +
          row('Mounting height', ft(equipment(p, q).height)) +
          row('Height source', equipment(p, q).heightSource) +
          (s.issues[i]?.length ? note(s.issues[i].join(' · '), 'warn') : '') +
          btn(
            'lock',
            q.locked ? 'PinOff' : 'Pin',
            q.locked ? 'Unpin for auto-placement' : 'Keep position on replan',
            'wide',
          ),
      ) +
      sect(
        'Cable run',
        !p.rooms.length
          ? noRoom()
          : !w
            ? note('Set the scale to calculate a run.')
            : select(
                'assign',
                'Equipment room',
                { '': 'Nearest available', ...Object.fromEntries(p.rooms.map((r) => [r.id, roomLabel(r)])) },
                q.room || '',
              ) +
              row('Connected to', roomLabel(w.room)) +
              row('Straight line', ft(w.direct)) +
              row(w.manual ? 'Traced route' : 'Right-angle route', ft(w.path)) +
              row('Rise + slack', ft(w.rise + p.cfg.slack)) +
              row('Permanent link', ft(w.link) + ' / 295.3 ft', w.linkOver ? 'over' : '') +
              row('Patch cords total', ft(p.cfg.cords)) +
              row('Full channel', ft(w.total) + ' / ' + ft(channelLimit(p.cfg)), w.channelOver ? 'over' : '') +
              cableResult(w) +
              btn('route', 'Route', w.manual ? 'Redraw cable' : 'Trace actual route', 'wide') +
              (w.manual ? btn('clearRoute', 'RotateCcw', 'Reset to estimate', 'wide') : ''),
      )
  } else if (k === 'rooms') {
    title = roomLabel(q)
    body = sect(
      'Assigned runs',
      row('Connected APs', s.wires.filter((w) => w?.room === q).length) +
        s.wires
          .map((w, j) =>
            w?.room === q
              ? btn(
                  'pick:aps:' + j,
                  'Wifi',
                  apLabel(p.aps[j]) + `<b class="tail ${w.status}">${ft(w.total)}</b>`,
                  'listitem',
                )
              : '',
          )
          .join('') +
        (p.aps.length
          ? note('Drag the room to recalculate distances. Traced routes keep their bends.')
          : nextStep(p, s) + auto(p, s)),
    )
  } else {
    title = { zones: 'Priority area', racks: 'Rack row', omit: 'Excluded area', walls: 'Wall segment' }[k]
    body = sect(
      'Properties',
      (p.ppm
        ? k === 'walls'
          ? row('Length', ft(distance(q.a, q.b) / p.ppm))
          : row('Size', ft(q.w / p.ppm) + ' × ' + ft(q.h / p.ppm))
        : '') +
        (k === 'zones'
          ? note('This area carries extra weight during layout planning.')
          : k !== 'omit'
            ? materialForm(k, q.material, q.loss) + (k === 'racks' ? rackField(p, q) : '')
            : mountOption(q.mountOnly)),
    )
  }
  return head(title) + content(body) + foot(btn('delete', 'Trash2', 'Remove ' + title, 'danger wide'))
}
export function panel(p, s) {
  if (s.panel === 'apList')
    return (
      head('Access points') +
      content(apInventory(p, s)) +
      foot(btn('csv', 'Download', 'Download AP list (CSV)', 'wide', p.aps.length ? '' : 'disabled'))
    )
  if (s.proposals && p.suggestions) return detections(p, s)
  if (s.tool === 'scale') return scalePanel(p, s)
  if (!['pan', 'select'].includes(s.tool)) return toolPanel(p, s)
  if (s.selection) return inspect(p, s)
  if (s.probe) {
    const ranked = s.probe.ranked,
      best = ranked[0]
    return (
      head('Signal at this point') +
      content(
        sect(
          'Estimated signal',
          row('Best AP', apLabel(p.aps[best.i])) +
            row('Signal', best.db.toFixed(1) + ' dBm', best.db < p.cfg.target ? 'over' : 'ok') +
            row('Target', p.cfg.target + ' dBm') +
            row('Barrier loss', best.loss + ' dB') +
            row('Horizontal distance', ft(best.d)) +
            row('APs above target', ranked.filter((v) => v.db >= p.cfg.target).length),
        ) +
          sect(
            'Strongest access points',
            ranked
              .slice(0, 5)
              .map((v) =>
                btn(
                  'pick:aps:' + v.i,
                  'Wifi',
                  apLabel(p.aps[v.i]) + `<b class="tail">${v.db.toFixed(1)} dBm</b>`,
                  'listitem',
                ),
              )
              .join(''),
          ) +
          note(
            'Click another point on the floor to compare the estimate. Actual signal depends on antenna direction, stock, client and site conditions.',
          ),
      ) +
      foot(primary('home', 'Done', 'Check'))
    )
  }
  if (s.panel === 'settings' || s.panel === 'wireFAQs') return assumptions(p, s, s.panel === 'wireFAQs')
  if (s.panel === 'issues')
    return (
      head('Mount review') +
      content(
        sect(
          'Check these positions',
          s.issues
            .map((a, i) =>
              a.length
                ? btn('pick:aps:' + i, 'Wifi', apLabel(p.aps[i]) + ' · ' + a.join(', '), 'listitem')
                : '',
            )
            .join('') || 'No placement warnings.',
        ),
      )
    )
  if (s.panel === 'setup' && p.image && !p.aps.length) return setupPanel(p, s)
  if (s.view === 'cabling') return cabling(p, s)
  if (s.view === 'drawing') return drawingPanel(p, s)
  return overview(p, s)
}
