import { mapTitle } from './maps.mjs'
import { apLabel, roomLabel, dimensionPad, svgContents } from './map.mjs'
import { choices, preferences } from './preferences.mjs'
import { mountProfile } from './heights.mjs'
import { sheetNotes } from './height-ui.mjs'
import { percent, equipment, verticalCable, areaNames, channelLimit } from './engine.mjs'
import { avantorLogo, esc, sizeText } from './ui.mjs'
import { ft, toFeet } from './units.mjs'
import { hazlocNote, isHazloc, modelLabel } from './markers.mjs'

export function download(p, ext, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type })),
    a = document.createElement('a')
  a.href = url
  a.download =
    (mapTitle(p)
      .replace(/[^a-zA-Z0-9 _-]/g, '_')
      .trim() || 'SignalPlan') +
    '.' +
    ext
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
export function schedule(p, s) {
  const num = (n) => (Number.isFinite(n) ? toFeet(n).toFixed(2) : '')
  const origin = { x: Math.min(...p.outline.map((v) => v.x)), y: Math.min(...p.outline.map((v) => v.y)) }
  return [
    [
      'AP',
      'Model',
      'X (ft from left)',
      'Y (ft from top)',
      'Height (ft)',
      'Room',
      'Method',
      'Direct ft',
      'Plan ft',
      'Rise + drop ft',
      'Slack ft',
      'Link ft',
      'Patch ft',
      'Channel ft',
      'Spare ft',
      'Status',
      'Crossing review',
      'Mount review',
      'Area',
      '5 GHz gain dBi',
      'Antenna',
      'Assignment',
      'Height source',
      'Height estimated',
      'HazLoc model',
    ],
    ...p.aps.map((a, i) => {
      const w = s.wires[i],
        hw = equipment(p, a)
      return [
        apLabel(a),
        hw.model,
        p.ppm ? num((a.x - origin.x) / p.ppm) : '',
        p.ppm ? num((a.y - origin.y) / p.ppm) : '',
        num(hw.height),
        w ? roomLabel(w.room) : '',
        w ? (w.manual ? 'Traced' : 'Right angle') : '',
        num(w?.direct),
        num(w?.path),
        num(w?.rise ?? verticalCable(p, a)),
        num(p.cfg.slack),
        num(w?.link),
        num(p.cfg.cords),
        num(w?.total),
        num(w?.remaining),
        w?.status || 'Unchecked',
        w?.crossing ? 'Yes' : '',
        s.issues[i]?.join(' / '),
        areaNames[hw.area],
        hw.gain,
        hw.assumed ? 'AP-ANT-311 estimate' : hw.model === 'AP-634' ? 'External (custom)' : 'Integrated',
        a.area || a.model ? 'Manual correction' : hw.reason,
        hw.heightSource,
        hw.heightEstimated ? 'Yes' : 'No',
        isHazloc(hw) ? 'Yes' : '',
      ]
    }),
  ]
}
export function csv(p, s) {
  const rows = schedule(p, s)
    .map((r) => r.map((c) => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(','))
    .join('\r\n')
  download(p, 'csv', '\ufeff' + rows, 'text/csv;charset=utf-8')
}
export function report(p, s) {
  const t = s.stats,
    c = p.cfg
  const unit = Math.max(p.w, p.h) / 920
  // Keep dimension text readable on paper without enlarging the AP pins.
  const dimensionUnit = unit * 1.4
  const pad = p.ppm || p.references?.length ? dimensionPad * dimensionUnit : 0
  const map = (view) =>
    `<svg viewBox="${-pad} ${-pad} ${p.w + pad * 2} ${p.h + pad * 2}">${svgContents(p, { ...s, dimensionUnit, selection: null, tool: 'pan', view, layer: 'all', pending: [], proposals: false, opacity: 1 }, unit, true)}</svg>`
  const d = preferences(c)
  const table = schedule(p, s)
  const profile = mountProfile(p)
  const columns = [0, 1, 18, 4, 2, 3, 5, 6, 8, 11, 13, 15, 17]
  const hardware = p.aps.map((a) => equipment(p, a))
  const mix = [...new Set(hardware.map((h) => h.model))]
    .map((id) => hardware.filter((h) => h.model === id).length + ' × ' + modelLabel(id))
    .join(' · ')
  document.getElementById('paper').innerHTML =
    `<article><div class="reportTitle">${avantorLogo}<h1>SignalPlan &nbsp; / &nbsp; ${esc(mapTitle(p))}</h1></div>
  <p>${new Date().toLocaleDateString()} · ${sizeText(p)} · ${esc(p.source)} · ${p.aps.length} APs · ${mix} · ${p.rooms.length} equipment rooms</p>
  ${p.notice ? '<p><b>' + esc(p.notice) + '</b></p>' : ''}${map('coverage')}
  <h2>Estimated coverage · 5 GHz</h2>
  <p>${t ? `${percent(t.primary, t.n)} at or above ${c.target} dBm · ${percent(t.secondary, t.n)} reached by 2+ APs · ${t.gaps} gaps in ${t.n} samples` : 'Coverage unavailable. Check the scale, APs, service area and antenna gain.'}</p>
  <p>Red and orange indicate weak samples. Turquoise and blue indicate stronger signal. Rack footprints and fully excluded areas are omitted. Mount-only restrictions retain signal samples.</p>
  <p>Warehouse APs ${ft(profile.warehouse.height)} (${profile.warehouse.source}) · Office APs ${ft(profile.office.height)} (${profile.office.source}) · ${profile.racks.known}/${profile.racks.count} rack heights known${profile.racks.estimated ? ' · ' + profile.racks.estimated + ' estimated at ' + ft(profile.racks.legend) : ''}${profile.racks.top ? ' · Tallest ' + ft(profile.racks.top) : ''}. Verify estimated heights on site.</p>
  ${sheetNotes(p, true)}${profile.warnings.map((warning) => '<p>' + esc(warning) + '</p>').join('')}
  <p>Radio ${c.power} dBm · 5 GHz gain by AP as listed below · Client ${c.client} dBm at ${ft(c.device)} · Reserve ${c.margin} dB · Path loss n = ${c.exponent} · ${p.walls.length} walls · ${p.racks.length} racks</p>
  <p>${esc(choices.facility[d.facility])} · ${esc(choices.primaryDevice[d.primaryDevice])} · ${esc(choices.priority[d.priority])} · ${esc(choices.redundancy[d.redundancy])} · ${p.zones?.length || 0} priority areas</p>
  <p>Blue marks office APs and purple marks warehouse APs. ${hardware.some(isHazloc) ? 'Orange hexagons mark HazLoc AP-565EX units. ' + hazlocNote : ''} Check automatic assignments. ${hardware.some((h) => h.assumed) ? 'AP-634 assumes a direct-mounted AP-ANT-311 with 5 dBi net planning gain.' : ''}</p>
  <p>Planning estimates only. Validate the drawing, materials, power, antenna patterns, interference, capacity and roaming with an on-site survey.</p></article>
  <article><div class="reportTitle">${avantorLogo}<h2>${esc(mapTitle(p))} · Copper routes</h2></div>${map('cabling')}
  <p>Green runs pass both cable limits. Red runs exceed at least one limit. ${hardware.some(isHazloc) ? 'An orange ring identifies a HazLoc AP.' : ''} Dashed lines are right-angle estimates. Solid lines follow user waypoints.</p>
  <p>Plan distance + ${c.heights ? 'AP height + ' + ft(c.heights.extra) + ' extra vertical' : ft(c.rise) + ' rise and drop'} + ${ft(c.slack)} loops ≤ 295.3 ft. Add ${ft(c.cords)} total for patch cords at both ends of each run for a channel ≤ ${ft(channelLimit(c))}. Verify pathways and certify installed cable.</p>
  <p>Coordinates are feet from the upper left of the coverage bounds. Review all routes and crossings.</p></article>
  <div class="reportTitle">${avantorLogo}<h2>${esc(mapTitle(p))} · AP and cable schedule</h2></div><table><thead><tr>${columns.map((i) => '<th>' + table[0][i] + '</th>').join('')}</tr></thead><tbody>${table
    .slice(1)
    .map((r) => '<tr>' + columns.map((i) => {
      if (i === 15 && r[i] === 'ok') return '<td class="ok">Pass</td>'
      if (i === 15 && r[i] === 'over') return '<td class="over">Over</td>'
      if (i === 1 && isHazloc({ model: r[i] })) return '<td><b>AP-565EX</b><br>HazLoc</td>'
      return '<td>' + esc(r[i]) + '</td>'
    }).join('') + '</tr>')
    .join('')}</tbody></table>`
  window.print()
}
