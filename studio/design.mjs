import { heightForm, readHeights } from './height-ui.mjs'
import { select, esc, note, btn, num, icon } from './ui.mjs'
import {
  choices,
  preferences,
  savedPreferences,
  rememberPreferences,
  feetFields,
  profiles,
  clientAssumptions,
  notesOK,
  applyDesign,
  designKeys,
} from './preferences.mjs'
import { limits } from './imports.mjs'
import { paired } from './analysis.mjs'
import { hasAnalysis, readyForPreview } from './planning.mjs'
import { admin, hosted } from './team.mjs'
import { hosting } from './relay.mjs'
import { inFeet, fromFeet } from './units.mjs'
import { clamp, effectiveGain } from './engine.mjs'
import { mapTitle } from './maps.mjs'
import { instructions } from '../backend/engineering.mjs'

const $ = (key) => document.getElementById(key)
const samples = ['Prioritize picking aisles.', 'Check freezer coverage.', 'Keep APs out of mechanical rooms.']
const labels = {
  facility: 'Facility type',
  primaryDevice: 'Primary devices',
  model: 'Access point',
  rackLoad: 'Rack contents',
  priority: 'Coverage priority',
  redundancy: 'Coverage goal',
  target: 'Minimum signal',
  height: 'Mounting height',
  spacing: 'Target spacing',
  channelLimit: 'Maximum channel',
  gain: 'AP-634 net gain override (optional)',
  client: 'Client EIRP',
  device: 'Client height',
  rise: 'Cable rise + drop',
}
const key = (k) => 'pref-' + k
const input = (k) => $(key(k))
export function designForm(p) {
  const saved = savedPreferences(limits)
  const c = preferences(p.cfg)
  const field = (k) => {
    const id = key(k)
    if (k === 'model')
      return select(
        id,
        'AP assignment',
        { auto: 'By area · 635 / 634', ...choices.model },
        c.byArea ? 'auto' : c.model,
      )
    if (choices[k]) return select(id, labels[k], choices[k], c[k])
    const feet = feetFields.includes(k),
      fmt = (v) => (feet ? inFeet(v) : v)
    const [min, max] = k === 'channelLimit' ? [1, 328.1] : limits[k].map(fmt)
    const unit = feet ? 'ft' : k === 'gain' ? 'dBi' : 'dBm'
    return num(
      id,
      labels[k],
      k === 'channelLimit' && c[k] === 100 ? 328.1 : fmt(c[k]),
      unit,
      min,
      max,
      'any',
      k === 'gain' ? 'placeholder="5"' : 'required',
    )
  }
  const notes = p.instructions || ''
  const send = paired() && p.image
  return `<div class="design" id="design">
  <div class="designIntro"><div class="designIcon">${icon('Sparkles', 20)}</div><div><strong>${esc(mapTitle(p))}</strong>
  <p>${paired() ? 'Team AI · GPT-6.3 Astra' : 'Local calculations ready · AI optional'}</p></div>
  ${btn('designConnection', paired() ? 'Settings2' : 'Plus', paired() ? 'Connection' : 'Connect AI', 'link')}</div>
  <div class="designHead"><h3>Design preferences</h3>${saved ? btn('loadDesign', 'RotateCcw', 'Use my defaults', 'link') : ''}</div>
  <div class="designGrid">${['facility', 'primaryDevice', 'model', 'target', 'channelLimit', 'rackLoad', 'priority', 'redundancy'].map(field).join('')}</div>
  <div id="gainField" class="antennaChoice">${field('gain')}<small>AP-634 uses an external antenna. The default AP-ANT-311 estimate is 6 dBi peak less 1 dB internal loss. Leave blank for 5 dBi or enter the installed net gain. AP-635 uses integrated antennas.</small></div>
  <small class="designHint" id="profileHint" role="status">Changing facility or device fills in editable starting values. The fixed cable limit stays at 295.3 ft.</small>
  ${heightForm(p)}
  <details id="advancedDesign"><summary>Client and spacing assumptions</summary>
  <div class="designGrid small">${['client', 'device', 'spacing'].map(field).join('')}</div>
  <p>Verify client settings and vertical cable travel on site. Use planning settings to adjust radio power and clearances.</p></details>
  ${p.racks.length ? `<label class="tick" id="allRacks"><input id="updateRacks" type="checkbox">Apply this load to all ${p.racks.length} existing rack rows</label>` : ''}
  <div class="designHead"><label for="siteNotes">Additional instructions</label><small id="noteCount">${notes.length} / 1400</small></div>
  <textarea id="siteNotes" maxlength="1400" rows="3" placeholder="For example, the freezer needs coverage. Flag the loading dock for roaming checks.">${esc(notes)}</textarea>
  <div class="suggestText">${samples.map((x, i) => btn('phrase:' + i, 'Plus', esc(x), '')).join('')}</div>
  <small class="designHint">Saved with this floor and its JSON export. AI interprets these notes during analysis. Mark hard restrictions on the map. Keep credentials out.</small>
  <details class="master"><summary>${icon('BookOpen', 15)} Wireless engineering prompt</summary><p>${esc(instructions)}</p></details>
  <label class="tick remember"><input type="checkbox" id="saveDefaults">Use these settings for my future imports here</label>
  ${saved ? btn('forgetDesign', '', 'Clear saved defaults', 'link') : ''}
  ${send ? `<p class="disclose">AI analysis sends the current map image, these settings and instructions to OpenAI through the team service. Only send approved plans. API charges apply.</p>` : ''}
  <div class="designFoot">
    ${btn('saveDesign', 'Check', 'Save design', send ? '' : 'primary')}
    ${readyForPreview(p) ? btn('previewDesign', 'Radio', hasAnalysis(p) ? (p.aps.length ? 'Compare layouts' : 'Review layout') : 'Preview without AI', send ? '' : 'outline') : ''}
    ${send ? btn('analyzeDesign', 'Sparkles', hasAnalysis(p) ? 'Analyze again with AI' : 'Analyze with AI', 'ai') : ''}
  </div></div>`
}

function setValues(values, meters = false) {
  for (const [k, v] of Object.entries(values)) {
    if (!input(k)) continue
    if (k === 'model' && values.byArea) {
      input(k).value = 'auto'
      continue
    }
    input(k).value =
      meters && feetFields.includes(k) ? (k === 'channelLimit' && v === 100 ? 328.1 : inFeet(v)) : (v ?? '')
  }
}
export function designChanged(k) {
  if (!$('design')) return
  if (k === 'facility') {
    const selected = profiles[input(k).value]
    setValues(selected)
    $('profileHint').textContent =
      'Updated device, priority, rack contents and spacing. Check AP heights below.'
  }
  if (k === 'facility' || k === 'primaryDevice') {
    const [client, device] = clientAssumptions[input('primaryDevice').value]
    setValues({ client, device })
    if (k === 'primaryDevice')
      $('profileHint').textContent =
        'Client assumption updated to ' +
        client +
        ' dBm at ' +
        device +
        ' ft. Verify the weakest device you use.'
  }
  input('gain').placeholder = String(effectiveGain({ gain: null }, 'AP-634'))
  if (k === 'priority' && input(k).value === 'zones')
    $('profileHint').textContent =
      'Use Drawing → Mark priority area, or describe the area below for AI review.'
  if (k === 'rackLoad' && $('updateRacks'))
    $('profileHint').textContent =
      'New and suggested racks use this loss. Check the box below to update existing rows as well.'
  $('noteCount').textContent = $('siteNotes').value.length + ' / 1400'
  $('siteNotes').setCustomValidity(
    notesOK($('siteNotes').value) ? '' : 'Remove API keys before saving or sending these notes.',
  )
}
export function designHelper(id, arg, plan) {
  if (id === 'phrase') {
    const f = $('siteNotes'),
      s = samples[arg]
    if (!f.value.includes(s)) f.value = (f.value.trim() + ' ' + s).trim().slice(0, 1400)
    f.focus()
  } else if (id === 'loadDesign') {
    const saved = savedPreferences(limits)
    setValues(saved, true)
    $('heightEditor').outerHTML = heightForm({ ...plan, cfg: saved })
    $('profileHint').textContent = 'Your saved preferences are ready. This floor keeps its own notes.'
  } else if (id === 'forgetDesign') {
    rememberPreferences(null)
    $('saveDefaults').checked = false
    for (const t of ['loadDesign', 'forgetDesign']) document.querySelector('[data-act="' + t + '"]')?.remove()
    $('profileHint').textContent = 'Saved defaults cleared for future imports.'
  }
  designChanged()
}
export function readDesign(p) {
  const cfg = preferences(p.cfg)
  for (const k of designKeys) {
    const el = input(k)
    if (k === 'height' || k === 'rise' || el.disabled) continue
    if (!el.checkValidity()) {
      if (el.closest('details')) el.closest('details').open = true
      el.reportValidity()
      return
    }
    const v = el.valueAsNumber
    if (k === 'model') {
      cfg.byArea = el.value === 'auto'
      cfg.model = cfg.byArea ? 'AP-635' : el.value
    } else if (k === 'gain' && el.value === '') cfg.gain = null
    else if (choices[k]) cfg[k] = el.value
    else if (k === 'channelLimit') cfg[k] = Math.min(100, fromFeet(v))
    else {
      const base = feetFields.includes(k) ? inFeet(cfg[k]) : cfg[k]
      if (v !== base) cfg[k] = clamp(feetFields.includes(k) ? fromFeet(v) : v, ...limits[k])
    }
  }
  const heights = readHeights($('heightEditor'))
  if (!heights || !$('siteNotes').reportValidity()) return
  cfg.heights = heights
  const notes = $('siteNotes').value.trim(),
    update = $('updateRacks')?.checked
  if ($('saveDefaults').checked) rememberPreferences(cfg)
  const changed =
    update ||
    JSON.stringify(cfg.heights) !== JSON.stringify(p.cfg.heights) ||
    cfg.byArea !== preferences(p.cfg).byArea ||
    notes !== (p.instructions || '') ||
    designKeys.some((k) => cfg[k] !== preferences(p.cfg)[k])
  return { changed, apply: (plan) => applyDesign(plan, cfg, notes, update) }
}
export function connectionPanel(p, warning = '') {
  const status = warning ? note(esc(warning), 'warn') : ''
  const local = `<p>Pair once to make your computer the team’s AI host. Leave this tab and the helper open. Only signed-in teammates can request analysis.</p>
    <ol><li><a href="./signalplan-ai.zip?v=21" download>Download the Windows helper</a> and extract the files.</li>
    <li>Run <b>Start SignalPlan AI.cmd</b> with Node.js 22 or later. Enter the key only in that window. You can save it encrypted for your Windows account.</li>
    <li>Enter its eight digits here. Allow the local connection if prompted.</li></ol>
    <label class="field">Pairing code<input id="pairCode" type="text" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="00000000"></label>
    ${btn('pair', 'Check', 'Connect team helper', 'primary wide')}`
  const connected = `<div class="designIntro"><div class="designIcon">${icon('CircleCheck', 20)}</div><div><strong>${hosted ? 'Hosted AI' : hosting() ? 'Hosting team AI' : 'Team AI connected'}</strong><p>GPT-6.3 Astra · Original image detail</p></div></div>`
  const body = paired()
    ? connected +
      btn('design', 'SlidersHorizontal', 'Review design & instructions', 'wide') +
      (p.image
        ? note(
            'Analysis sends this image, visible labels, settings and site instructions to OpenAI via the team service. Only analyze approved drawings. API charges apply.',
          ) + btn('readAI', 'Sparkles', 'Analyze with AI', 'wide ai')
        : note('Import a drawing to analyze it.')) +
      (hosting() ? btn('disconnect', '', 'Disconnect team helper', 'wide') : '')
    : admin
      ? local
      : note(
          'Team AI is offline. Ask the administrator to connect the team service. Your projects and local calculations still work.',
        )
  return (
    '<div class="aiSetup">' +
    status +
    body +
    (p.image ? btn('ocr', 'ScanSearch', 'Read labels on this device', 'wide') : '') +
    '</div>'
  )
}
