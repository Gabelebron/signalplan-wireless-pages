import { heightSummary } from './height-ui.mjs'
import { mapTitle } from './maps.mjs'
import { useArea, bounds, percent, channelLimit, distance, crosses, hits } from './engine.mjs'
import { ft, inFeet } from './units.mjs'
import { scaleEvidence } from './dimensions.mjs'
import { apLabel, dimensionPad, svgContents } from './map.mjs'
import {
  layoutTools,
  layoutNames,
  areaSummary,
  apInventory,
  btn,
  esc,
  icon,
  note,
  row,
  sizeText,
  reviewNotes,
} from './ui.mjs'

export function previewDrawing(preview) {
  const { floor, view, marking } = preview
  const b = bounds([...floor.outline, ...floor.aps, ...floor.rooms])
  // Keep the map and marker sizes stable when comparing the two proposals.
  const count = preview.choices?.standard?.aps.length ?? floor.aps.length
  const unit = Math.max(b.w, b.h) / (count > 35 ? 680 : 445)
  const pad = dimensionPad * unit
  const box = [b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2].join(' ')
  const state = { ...preview, tool: 'preview', pending: [], showPins: true, layer: 'all', opacity: 1 }
  // The workspace SVG remains mounted while this review dialog is open.
  const svg = svgContents(floor, state, unit, true)
    .replaceAll('id="', 'id="proposal-')
    .replaceAll('url(#', 'url(#proposal-')
  return `<svg id="proposalMap" role="${marking ? 'img' : 'group'}" aria-label="Proposed ${view} map with ${floor.aps.length} access points" viewBox="${box}" class="${marking ? 'locating' : ''}">${svg}</svg>`
}

// Avoid rounding a narrow miss up to the target in the comparison.
function coverage(value, total) {
  const label = percent(value, total)
  return label === '97%' && value < Math.ceil(total * 0.97) ? '&lt;97%' : label
}

function layoutMetrics(preview) {
  const { choices, density, stats, floor } = preview
  if (!choices?.balanced?.stats || !choices?.standard?.stats)
    return `<div class="previewMetrics" aria-live="polite"><div><strong>${floor.aps.length}</strong>Proposed APs</div><div><strong>${percent(stats.primary, stats.n)}</strong>Est. coverage</div></div>`
  const card = (key) => {
    const { aps, stats } = choices[key]
    const check = preview.counts?.find(r => r.count === aps.length) ?? choices[key].fine
    const detail = check?.samples ? `<br>${coverage(check.checked, check.samples)} fine grid` : ''
    return `<div aria-current="${key === density}"><span>${layoutNames[key]}</span><strong>${aps.length} AP${aps.length === 1 ? '' : 's'}</strong>${coverage(stats.primary, stats.n)} coverage${detail}</div>`
  }
  return `<div class="layoutMetrics" aria-live="polite" role="group" aria-label="Estimated coverage by layout">${card('balanced')}${card('standard')}</div>`
}

function countComparison({ counts, choices, floor, minSecondary }, original) {
  if (!counts?.length) {
    const current = choices?.[floor.layoutDensity]
    if (!current?.fine) return ''
    const below = current.fine.checked < Math.ceil(0.97 * current.fine.samples) ||
      current.stats.primary < Math.ceil(0.97 * current.stats.n)
    if (!current.hardwareEdited) return note('The edited AP location is absent from this layout. Its hardware is unchanged.' +
      (below ? ' Coverage is below 97%.' : ''), below ? 'warn' : '')
    return note(below ? 'This edit leaves coverage below 97%. Review the gaps before applying.'
      : 'Coverage updated for the selected hardware. AP positions are unchanged.', below ? 'warn' : '')
  }
  const recommended = choices.balanced.aps.length
  const full = choices.standard.aps.length
  const lean = counts.find(r => r.count === recommended)
  const reference = counts.find(r => r.count === full)
  const below = reference.primary < Math.ceil(reference.n * 0.97)
  const fineMiss = reference.checked < Math.ceil(reference.samples * 0.97)
  const missed = below || fineMiss
  const change = (key) => {
    const points = (reference[key] - lean[key]) * 100 / reference.n
    if (!points) return 'no change'
    return (points > 0 ? '+' : '−') + (Math.abs(points) < 0.1 ? '&lt;0.1' : Math.abs(points).toFixed(1)) + ' pp'
  }
  const extra = full - recommended
  const delta = extra ? note(`With ${extra} more AP${extra === 1 ? '' : 's'}, coverage shows ${change('primary')} and overlap shows ${change('secondary')}.`) : ''
  const warning = below
    ? 'Full Coverage is below 97%. Check the gaps before applying. Smaller layouts must keep every covered point.'
    : fineMiss ? 'The fine grid falls short of 97%. Review the gaps before applying.' : ''
  const saved = original.aps.length - recommended
  const summary = saved > 0 ? saved + ' fewer than saved' : counts.length + (counts.length === 1 ? ' option' : ' options')
  const rows = counts.map((r) => {
    const chosen = r.count === recommended
    const status = r.reason || (chosen ? (missed ? 'Best fit' : 'Standard') : r.count === full ? 'Full' : missed ? 'Below goal' : 'Pass')
    return `<tr${chosen ? ' class="recommended"' : ''}><th scope="row">${r.count}</th><td>${coverage(r.primary, r.n)}</td><td>${coverage(r.checked, r.samples)}</td><td>${percent(r.secondary, r.n)}</td><td>${esc(status)}</td></tr>`
  }).join('')
  const overlap = percent(minSecondary, choices.standard.stats.n)
  const rule = floor.cfg.redundancy === 'dual'
    ? 'Keep each first and second signal provided by Full Coverage.'
    : (below ? '' : 'Keep at least 97% coverage, within 2 percentage points of Full Coverage. ') +
      'Protect priority locations and keep at least ' + overlap + ' overlap.'
  return `${warning ? note(warning, 'warn') : ''}${delta}
    <details class="countComparison">
      <summary>Compare AP counts · ${summary}</summary>
      <p>Avantor Standard uses the fewest APs found within the limits. ${rule}</p>
      <table aria-label="Estimated coverage by AP count">
        <thead><tr><th scope="col">APs</th><th scope="col">1+ AP</th><th scope="col">Fine</th><th scope="col">2+ APs</th><th scope="col">Check</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p>Coverage (1+) and overlap (2+) use the same ${floor.cfg.target} dBm target. Fine checks 1+ coverage at ${reference.samples.toLocaleString('en-US')} points to catch gaps between map samples. Both grids must reach 97%. Changes are in percentage points (pp).</p>
    </details>`
}

function densityPanel(preview, original) {
  const { floor, stats } = preview
  let pair
  for (const [i, a] of floor.aps.entries())
    for (let j = i + 1; j < floor.aps.length; j++) {
      const b = floor.aps[j]
      const d = distance(a, b)
      if (!pair || d < pair.d) pair = { a, b, d }
    }
  let explanation = ''
  if (pair && pair.d < 0.5 * floor.ppm * floor.cfg.spacing) {
    const { a, b } = pair
    const walls = floor.walls.filter((w) => w.loss > 0 && crosses(a, b, w)).length
    const racks = floor.racks.filter((r) => r.loss > 0 && hits(a, b, r)).length
    const barriers = [
      walls && (walls === 1 ? '1 wall' : walls + ' walls'),
      racks && (racks === 1 ? '1 rack row' : racks + ' rack rows'),
    ]
      .filter(Boolean)
      .join(' and ')
    const labels = esc(apLabel(a)) + ' and ' + esc(apLabel(b))
    explanation = barriers
      ? `<p>${barriers} ${walls + racks === 1 ? 'separates' : 'separate'} ${labels}.</p>`
      : `<p>Review the spacing between ${labels}.</p>`
  }
  const comparison = original.aps.length
    ? `<span>Saved · ${original.aps.length} AP${original.aps.length === 1 ? '' : 's'}</span>`
    : ''
  const controls = `<div class="densityTitle"><b>${layoutNames[preview.density] || layoutNames.balanced} · ${floor.cfg.target} dBm</b>${comparison}</div>
    ${preview.sameLayout ? '<p class="sameLayout">Both layouts use the same APs and locations on this map.</p>' : ''}`
  return `<section class="densityPanel">${controls}
    <div class="densityReadout" aria-live="polite">
      ${pair ? row('Closest pair', ft(pair.d / floor.ppm)) : ''}
      ${row('2+ APs at target', percent(stats.secondary, stats.n))}
    </div>${explanation}</section>`
}

export function layoutReview(original, preview, before) {
  const { floor: p, stats, wires, issues, unwired, view, marking, error } = preview
  const c = p.cfg,
    n = p.aps.length,
    fixed = p.aps.filter((a) => a.locked).length
  const hasRooms = p.rooms.length > 0
  const over = wires.filter((w) => w?.status === 'over').length
  const crossing = wires.filter((w) => w?.crossing).length
  const lengths = wires.map((w) => w?.total).filter(Number.isFinite)
  const estimate = !original.ppm ? scaleEvidence(original) : null
  const warnScale = estimate?.blocked || /estimate/i.test(p.source)
  const samePositions =
    original.aps.length === n &&
    original.aps.every((a) => p.aps.some((b) => a.id === b.id && a.x === b.x && a.y === b.y))
  const tabs = [
    ['coverage', 'Radio', 'Coverage'],
    ['cabling', 'Cable', 'Cabling'],
    ['drawing', 'Layers', 'Drawing'],
  ]
    .map(([value, ico, label]) =>
      btn('previewView:' + value, ico, label, '', 'aria-pressed="' + (view === value) + '"'),
    )
    .join('')
  const message = marking
    ? 'Click the ' + marking + ' location on the floor. APs and runs will update.'
    : view === 'drawing'
      ? 'Review the boundary, walls and racks. Click an AP to change its model.'
      : view === 'cabling'
        ? hasRooms
          ? 'Green runs pass both limits. Red runs exceed a limit. Dashed lines show estimated routes.'
          : 'Select Add MDF or Add IDF, then click its location on the map.'
        : 'Estimated 5 GHz signal at ' + c.target + ' dBm · Red areas are below target. Click an AP to change its model.'
  const details =
    (before ? row('Current coverage', percent(before.primary, before.n)) : '') +
    (stats.focusTotal
      ? row(
          'Priority areas · ' + (c.redundancy === 'dual' ? '2+ APs' : '1+ AP'),
          percent(stats.focusCount, stats.focusTotal),
        )
      : '') +
    row('Gap samples', stats.gaps + ' / ' + stats.n) +
    row('Pinned APs', fixed) +
    (hasRooms
      ? row(
          'Total with patch cords',
          Math.ceil(inFeet(lengths.reduce((sum, length) => sum + length, 0))).toLocaleString('en-US') + ' ft',
        ) +
        row('Channel limit', ft(channelLimit(c))) +
        row('Routes crossing walls or racks', crossing)
      : '')
  const warning =
    (issues.some((i) => i.length)
      ? note('Review flagged mounts after applying. Pinned locations were preserved.', 'warn')
      : '') +
    (unwired && stats.gaps
      ? note('Cable reach excluded some locations. An IDF may help cover gaps.', 'warn')
      : '') +
    (c.redundancy === 'dual' && stats.secondary < stats.n
      ? note('Some locations lack a second AP at target.', 'warn')
      : '') +
    (c.priority === 'zones' && !p.zones?.length
      ? note('No priority area is marked. Add one in Drawing to focus placement.')
      : '') +
    (before && stats.primary / stats.n < before.primary / before.n
      ? note('Estimated coverage is lower than the current layout.', 'warn')
      : '')
  return `<div class="layoutReview">
    <div class="previewStage">
      <div class="previewTools">
        <div class="previewTabs">${tabs}</div>
        ${
          marking || preview.extraRooms.length
            ? `<div class="previewRooms">
          ${marking ? btn('previewRoomStop', 'X', 'Cancel ' + marking) : btn('undoPreviewRoom', 'Undo2', 'Undo last room')}
        </div>`
            : ''
        }
      </div>
      ${previewDrawing(preview)}
      <div class="previewCaption" role="status">${icon(marking ? 'MousePointer2' : 'Info', 15)}${esc(error || message)}</div>
    </div>
    <div class="previewSide">
      ${layoutTools(p, preview, true)}
      <div class="previewInfo">
        ${
          preview.listOpen
            ? `<div class="densityTitle"><b>Proposed APs</b>${btn('previewList', '', 'Back to summary', 'link')}</div>${warnScale ? note('Verify the estimated scale before applying.', 'warn') : ''}${apInventory(p, preview, true)}`
            : `<div class="previewModel">${useArea(c) ? 'By area · AP-635 / AP-634' : 'Aruba ' + esc(c.model)} · ${esc(mapTitle(p))}</div>
        ${layoutMetrics(preview)}
        ${estimate?.areaEstimate ? note(esc(estimate.source) + '. Confirm the outline matches the entire stated floor. Verify one distance before installation.', 'warn') : ''}
        ${countComparison(preview, original)}
        ${heightSummary(p, true, preview.trials)}
        ${estimate?.checked ? note('No printed scale. ' + estimate.group.filter(r => r.lineChecked).length +
          ' lines match the drawing. Assuming millimeters · ' + sizeText(p) +
          '. Check one known distance before applying.', 'warn') :
          estimate?.assumed || /assumes millimeters/i.test(p.source) ? note('Assuming millimeters · ' + sizeText(p) + '. Verify a printed distance and the outline before applying.', 'warn') : ''}
        ${areaSummary(p)}${densityPanel(preview, original)}
        <div class="roomCheck">
        ${
          hasRooms
            ? row(
                'Estimated runs',
                wires.filter(Boolean).length +
                  ' from ' +
                  p.rooms.length +
                  ' room' +
                  (p.rooms.length === 1 ? '' : 's'),
              ) +
              row('Longest channel', ft(Math.max(...lengths))) +
              (over
                ? note(over + (over === 1 ? ' run exceeds' : ' runs exceed') + ' a cable limit.', 'over')
                : '<p class="cableOk">' + icon('CircleCheck', 15) + ' Within both length limits</p>') +
              '<p>' +
              (crossing
                ? crossing + (crossing === 1 ? ' route crosses' : ' routes cross') + ' walls or racks. '
                : '') +
              'Check the actual pathways on site.</p>'
            : '<b>Equipment rooms</b><p>Use Add MDF or Add IDF at the top of this panel to check cable runs. You can mark either room first.</p>'
        }
        </div>
        <div class="previewScale">
        ${row('Floor estimate', sizeText(p))}
        ${row('Walls / rack rows', p.walls.length + ' / ' + p.racks.length)}
        <p>${esc(p.source)}${Number.isFinite(estimate?.spread) ? ' · ' + (100 * estimate.spread).toFixed(1) + '% spread' : ''}</p>
        ${estimate?.supplemental ? '<p>Excluded ' + estimate.supplemental + ' other reading' + (estimate.supplemental === 1 ? '' : 's') + ' from the scale.</p>' : ''}
        ${warnScale ? '<p class="scaleCaution">' + (estimate?.blocked ? 'The sheet has a scale warning.' : 'Scale is estimated.') + ' Verify a long distance on site before installation.</p>' : ''}
        <div class="previewLinks">${btn('reviewScale', 'Ruler', 'Check scale', 'link')}${original.suggestions ? btn('reviewFeatures', 'Layers', 'Review features', 'link') : ''}</div>
        </div>
        ${warning}
        <details class="previewDetails"><summary>How do the layouts differ?</summary><p><b>${layoutNames.balanced}</b> is our default. It aims to use fewer APs while protecting priority areas. <b>${layoutNames.standard}</b> may use extra APs to fill more gaps.</p><p>With the 1 AP goal, ${layoutNames.balanced} can give up as much as two percentage points of estimated coverage if at least 97% remains. With the 2 APs goal, it keeps both signals wherever ${layoutNames.standard} reached both. Check the map for gaps before applying.</p></details>
        <details class="previewDetails"><summary>Planning details</summary>${details}</details>
        ${reviewNotes(p, false)}`
        }
      </div>
      <div class="previewActions">
        <p>Preview only. Apply to save these AP positions to the team.</p>
        ${samePositions ? '<p>Keeps your saved AP positions.</p>' : original.aps.length ? '<p>Replaces unpinned APs and their routes. You can undo this.</p>' : ''}
        ${warnScale ? '<p class="mobileScale">Estimated scale · Verify a long distance on site.</p>' : ''}
        <div class="split">${btn('close', '', 'Cancel')}${btn('apply', 'Check', estimate ? 'Apply estimate' : 'Apply layout', 'primary', marking ? 'disabled' : '')}</div>
      </div>
    </div>
  </div>`
}
