import { fromFeet, inFeet, ft } from './units.mjs'
import { heightSettings, mountProfile, rackTop, printedHeight, usesRackEstimate } from './heights.mjs'
import { mergeLegends } from './rack-legend.mjs'
import { percent } from './engine.mjs'

const areas = ['warehouse', 'office']
const names = { warehouse: 'Warehouse', office: 'Office', rack: 'Rack height' }
const levels = {
  warehouse: [20, 25, 30, 35, 40],
  office: [8, 9, 10, 12, 15, 20],
  rack: [10, 15, 20, 22, 24, 25, 30, 35, 40],
}
const feet = (v) => inFeet(v) + ' ft'
const descriptions = {
  warehouseMount: 'Warehouse AP', warehouseCeiling: 'Warehouse ceiling',
  officeMount: 'Office AP', officeCeiling: 'Office ceiling', rack: 'Rack',
  load: 'Load height', beam: 'Top of beam',
}
const legendNames = { pallet: 'Pallet racks', shelf: 'Shelf racks', tunnel: 'Forklift tunnel racks', rack: 'Racks' }
const span = (lo, hi) => (lo && lo < hi ? inFeet(lo) + '–' : '') + feet(hi)
export function rackNotes(p) {
  const entries = mergeLegends(p.sheetHeights?.legend, p.rackLegend)
  const rowRanges = new Set((p.racks || []).filter(r => r.readLow &&
    !entries.some(e => e.high === r.readHeight && e.low === r.readLow)).map(r => span(r.readLow, r.readHeight)))
  const lines = entries.map(e => '<p>' + legendNames[e.kind] + ' · <b>' + span(e.low, e.high) +
    '</b>' + (e.low < e.high ? ' → ' + feet(e.high) : '') + ' · ' + e.source + '</p>')
  for (const s of rowRanges) lines.push('<p>Row range · ' + s + ' · using upper end</p>')
  if (!lines.length) return ''
  if (p.sheetHeights?.multi) lines.push('<p class="heightWarn">Multiple floor plans. Check which heights apply.</p>')
  return '<div class="rackLegend">' + lines.join('') + '</div>'
}
export function sheetNotes(p, expand = false) {
  const legend = rackNotes(p)
  const sheet = p.sheetHeights
  if (!sheet) return legend
  const details = []
  const notes = Object.entries(sheet.groups).map(([key, g]) => {
    const label = key === 'rack' && g.upright ? 'Rack upright' : descriptions[key]
    if (key === 'beam' || key === 'load') {
      details.push('<p>' + sheet.source + ' · ' + label + ' · ' + g.values.map(feet).join(' / ') + '</p>')
      return ''
    }
    const ai = p.heightEvidence?.[key]
    const mismatch = ai && !g.values.some((m) => Math.abs(m - ai) < 0.01)
    const review = sheet.multi || sheet.source === 'OCR' || !printedHeight(p, key) || mismatch
    return '<p class="' + (review ? 'heightWarn' : '') + '">' + sheet.source + ' · ' + label + ' ' +
      g.values.map(feet).join(' / ') + ' · ' + g.count + (g.count === 1 ? ' label' : ' labels') +
      (mismatch ? ' · AI read ' + feet(ai) : '') +
      (review ? ' · Check which height applies.' : '') + '</p>'
  }).join('')
  if (!details.length) return notes + legend
  const info = details.join('') + '<p>Reference only. Check which loads go on which beams.</p>'
  return notes + legend + (expand ? info : '<details><summary>Elevation details</summary>' + info + '</details>')
}

function heightField(k, v) {
  const n = Number.isFinite(v) ? inFeet(v) : null
  const mode = n === null ? v : levels[k].includes(n) ? String(n) : 'custom'
  const choices = [
    ['auto', k === 'rack' ? 'Use plan' : 'Auto'],
    ['unknown', 'I don’t know'],
    ...levels[k].map((f) => [String(f), f + ' ft']),
    ['custom', 'Custom…'],
  ]
  return `<div class="heightField">
    <label for="height-${k}">${names[k]}${k === 'rack' ? '' : ' AP'}</label>
    <select id="height-${k}" data-height="${k}">${choices.map(([val, text]) => `<option value="${val}" ${val === mode ? 'selected' : ''}>${text}</option>`).join('')}</select>
    <input id="custom-${k}" aria-label="Custom ${names[k].toLowerCase()} height in feet" type="number" min="${k === 'rack' ? 1 : 4}" max="130" step="any" required placeholder="Feet" value="${n ?? ''}" ${mode === 'custom' ? '' : 'hidden disabled'}>
  </div>`
}

export function heightNote(p) {
  const profile = mountProfile(p)
  const evidence = []
  for (const k of areas) {
    const m = profile[k]
    if (m.printed) evidence.push(names[k] + ' AP ' + feet(m.printed))
    if (m.ceiling) evidence.push(names[k] + ' ceiling ' + feet(m.ceiling))
  }
  const printed = printedHeight(p, 'rack')
  if (printed && p.sheetHeights?.source !== 'Entered') evidence.push('Racks ' + feet(printed))
  const found = p.racks.filter((r) => r.readHeight).length
  if (found) evidence.push(found + ' marked rack ' + (found === 1 ? 'height' : 'heights'))
  return evidence.length
    ? 'Read from plan · ' + evidence.join(' · ')
    : p.sheetHeights || p.rackLegend ? 'Review the drawing heights below.' : p.analyzedAt
      ? 'No clear height labels found. Pick heights or use “I don’t know”.'
      : 'AI will look for printed heights when you analyze this map.'
}

function rackText(profile) {
  const { known, estimated, count, top, low } = profile.racks
  if (!top) return count ? 'Unknown · full rack loss' : 'Unknown'
  if (estimated) return feet(top) + ' max · ' + known + ' read · ' + estimated + ' estimated'
  const value = low && Math.abs(top - low) > 0.001 ? inFeet(low) + '–' + feet(top) : feet(top)
  return count ? value + ' · ' + known + '/' + count + ' rows' : value + ' typical'
}
function status(p) {
  const profile = mountProfile(p)
  const details = areas
    .map((k) => {
      const m = profile[k]
      return `<div><span>${names[k]}</span><b>${feet(m.height)}</b><small>${m.source}</small></div>`
    })
    .join('')
  return `<div class="heightValues">${details}<div><span>Racks</span><small>${rackText(profile)}</small></div></div>
    ${profile.racks.estimated ? '<p>Unmatched rows use the tallest listed rack at ' + feet(profile.racks.legend) + '. Individual readings and overrides take priority.</p>' : ''}
    ${profile.warnings.map((s) => `<p class="heightWarn">${s}</p>`).join('')}`
}

export function heightForm(p) {
  const h = heightSettings(p.cfg)
  if (!p.cfg.heights && p.sheetHeights) h.office = h.warehouse = p.cfg.height
  const plan = {
    ...p,
    racks: p.racks.length ? p.racks : p.suggestions?.racks || [],
    cfg: { ...p.cfg, heights: h },
  }
  return `<section class="heightEditor" id="heightEditor" aria-label="AP and rack heights">
    <h3>AP and rack heights <small>Feet above the floor</small></h3>
    <p>${heightNote(plan)}</p>${sheetNotes(plan)}
    <div class="heightFields">${[...areas, 'rack'].map((k) => heightField(k, h[k])).join('')}</div>
    <div id="heightResult" aria-live="polite">${status(plan)}</div>
    <p>Auto uses printed AP heights first. Otherwise it estimates 3 ft above the tallest warehouse rack, capped at the ceiling. Ranges use the higher value. “I don’t know” compares the same APs at different heights.</p>
    <p>Rack height fills missing rows. Select a rack on the map to change its height or contents.</p>
    <label class="heightExtra">Extra vertical cable per AP (ft)<input id="height-extra" type="number" min="0" max="328.08" step="any" required value="${inFeet(h.extra)}"></label>
    <p>Each run includes its AP height plus this allowance for vertical detours. Loops and patch cords are counted separately.</p>
  </section>`
}

export function readHeights(root, report = true) {
  const h = {}
  for (const k of [...areas, 'rack', 'extra']) {
    let el = root.querySelector('#height-' + k)
    if (el.value === 'custom') el = root.querySelector('#custom-' + k)
    if (!el.checkValidity()) {
      if (report) el.reportValidity()
      return
    }
    h[k] = ['auto', 'unknown'].includes(el.value) ? el.value : fromFeet(Number(el.value))
  }
  return h
}
export function refreshHeights(root, p, target) {
  const k = target?.dataset.height
  if (k) {
    const custom = root.querySelector('#custom-' + k)
    custom.hidden = custom.disabled = target.value !== 'custom'
    if (!custom.hidden) custom.focus()
  }
  const h = readHeights(root, false)
  root.querySelector('#heightResult').innerHTML = h
    ? status({
        ...p,
        racks: p.racks.length ? p.racks : p.suggestions?.racks || [],
        cfg: { ...p.cfg, heights: h },
      })
    : '<p class="heightWarn">Check the heights in feet.</p>'
}

// A bare ceiling note has no reliable scope. Surface it beside the defaults,
// never as a rack height or a substitute for an entered AP setting.
export function ceilingNote(p) {
  if (!Array.isArray(p.review) || !(p.references?.some(r => r.assumed) || /millimeters/i.test(p.source))) return ''
  const values = new Set()
  for (const note of p.review) {
    for (const match of note.matchAll(/\b(?:CH|ceiling height)\s*[:=]\s*(\d{1,2},?\d{3})\b(?!\s*(?:ft|feet|inches|cm|['"′″])|[.]\d)/gi)) {
      const mm = Number(match[1].replace(',', ''))
      if (mm >= 2000 && mm <= 30000) values.add(mm)
    }
  }
  if (values.size !== 1) return ''
  const [mm] = values
  return 'Check ceiling height. CH ' + mm.toLocaleString('en-US') + ' would be ' +
    ft(mm / 1000) + ' if the drawing uses millimeters. Confirm the units and rooms before using the AP heights.'
}

export function heightSummary(p, review = false, trials = {}) {
  const m = mountProfile(p)
  const ceiling = ceilingNote(p)
  const rows = areas
    .map((k) => {
      const list = trials?.[k]
      if (!list?.length) return ''
      return `<div class="heightScenario"><b>${names[k]} height · Floor coverage</b><div>${list.map((t) => `<span class="${t.feet === inFeet(m[k].height) ? 'current' : ''}">${t.feet} ft<strong>${percent(t.primary, t.n)}</strong>${t.over ? `<em>${t.over} over limit</em>` : ''}</span>`).join('')}</div></div>`
    })
    .join('')
  const uncertain = areas.some((k) => m[k].estimated)
  return `<section class="heightSummary">
    <div class="heightHead"><b>${uncertain ? 'Check estimated heights' : 'AP heights'}</b><button class="link" data-act="${review ? 'editHeights' : 'designHeights'}">Edit heights</button></div>
    ${p.cfg.heights ? status(p) : `<p>Saved floor setting · ${ft(p.cfg.height)} for all APs</p>${p.sheetHeights ? '<p>Racks · ' + rackText(m) + '</p>' : ''}${m.warnings.map((s) => '<p class="heightWarn">' + s + '</p>').join('')}`}
    ${sheetNotes(p)}
    ${ceiling ? '<p class="heightWarn">' + ceiling + '</p>' : uncertain && !p.sheetHeights && !p.rackLegend && p.analyzedAt && !Object.keys(p.heightEvidence || {}).length && !m.racks.known ? '<p>No clear height labels found. Choose Edit heights to set your own or select “I don’t know”.</p>' : ''}
    ${rows ? rows + '<p>Same APs, one area changed at a time. Check the heights on site.</p>' : ''}
  </section>`
}

export function rackField(p, r) {
  const top = rackTop(p, r)
  const estimated = usesRackEstimate(p, r)
  const group = p.sheetHeights?.groups.rack
  const fromSheet = group && !r.readHeight && !r.rackHeight && !Number.isFinite(p.cfg.heights?.rack) &&
    top && printedHeight(p, 'rack') === top && p.sheetHeights.source !== 'OCR' && !p.sheetHeights.multi
  const value = Number.isFinite(r.rackHeight) ? inFeet(r.rackHeight) : ''
  const hint =
    r.rackHeight === 'unknown'
      ? 'Unknown'
      : r.readHeight
        ? 'Plan · ' + feet(r.readHeight)
        : top
          ? (estimated ? 'Estimated · ' : fromSheet ? p.sheetHeights.source + ' · ' : 'Default · ') + feet(top)
          : 'Unknown'
  return `<label class="field">Rack height above floor<span><input type="number" id="rowHeight" min="1" max="130" step="any" value="${value}" placeholder="${hint}"><small>ft</small></span></label>
    ${r.readHeight || rackTop(p, {}) || r.rackHeight === 'unknown' ? `<label class="tick"><input type="checkbox" id="rowHeightUnknown" ${r.rackHeight === 'unknown' ? 'checked' : ''}>Height unknown for this row</label>` : ''}
    <small class="apEvidence">${value !== '' ? 'Clear to use the plan or rack default.' : top ? 'Using ' + feet(top) + '. Enter a value to override.' : 'Unknown height uses the full loss per crossing.'}</small>
    ${estimated ? '<small class="apEvidence">No row-specific height. Using the tallest rack in the legend.</small>' : ''}
    ${r.readLow && !r.rackHeight ? '<small class="apEvidence">Printed range · ' + span(r.readLow, r.readHeight) + '</small>' : ''}
    ${group || p.rackLegend || p.sheetHeights?.legend ? '<div class="apEvidence">' + sheetNotes(p) + (group?.upright ? 'Check the top of stored loads.' : '') + '</div>' : ''}
    ${p.image && !top ? '<button class="link" data-act="sheetHeights">Read heights from PDF</button>' : ''}`
}

export function canEnterUpright(p) {
  return (!p.sheetHeights || p.sheetHeights.source === 'Entered') &&
    !p.heightEvidence?.rack && (!p.cfg.heights || p.cfg.heights.rack === 'auto')
}

export function uprightForm(p) {
  const reading = p.sheetHeights?.groups.rack
  const profile = mountProfile(p)
  const count = p.racks.filter((row) => !row.readHeight && !row.rackHeight).length
  return `<div class="heightEditor">
    <label class="field">Upright height (ft)<input id="uprightFeet" type="number" min="1" max="130" step="any" required value="${reading ? inFeet(reading.values[0]) : ''}"></label>
    <label class="field">Matching labels on drawing<input id="uprightCount" type="number" min="1" max="999" step="1" required value="${reading?.count ?? 1}"></label>
    <p>Use only if the same height applies across this floor. This supplies a default for ${count} of ${p.racks.length} current rows. Individual readings and overrides stay in place.</p>
    <p class="heightWarn">Uprights measure the steel frame. Pallets may extend higher.</p>
    <p>${p.cfg.heights ? 'Automatic mount and cable estimates may change.' : 'Keeps the saved ' + ft(profile.warehouse.height) + ' AP height and cable allowance.'} AP positions and routes stay in place.</p>
  </div>
  <div class="split"><button data-act="close">Cancel</button><button class="primary" data-act="saveUpright">Save upright height</button></div>`
}
