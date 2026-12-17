import { apLabel, roomLabel, svgContents } from './map.mjs'
import { percent, models } from './engine.mjs'
import { esc, sizeText } from './ui.mjs'
import { ft, toFeet } from './units.mjs'

const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('signalplan.studio', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('plans', { keyPath: 'key' })
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
db.catch(() => {})
async function txn(write, op) {
  const database = await db
  return new Promise((resolve, reject) => {
    const tx = database.transaction('plans', write ? 'readwrite' : 'readonly')
    const req = op(tx.objectStore('plans'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })
}
export const list = () => txn(false, (d) => d.getAll())
export const load = (id) => txn(false, (d) => d.get(id))
export const remove = (id) => txn(true, (d) => d.delete(id))
export const save = (p) => txn(true, (d) => d.put({ ...p, updated: Date.now() }))
export function download(p, ext, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type })),
    a = document.createElement('a')
  a.href = url
  a.download = (p.name.replace(/[^a-zA-Z0-9 _-]/g, '_').trim() || 'SignalPlan') + '.' + ext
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
    ],
    ...p.aps.map((a, i) => {
      const w = s.wires[i]
      return [
        apLabel(a),
        p.cfg.model,
        p.ppm ? num((a.x - origin.x) / p.ppm) : '',
        p.ppm ? num((a.y - origin.y) / p.ppm) : '',
        num(p.cfg.height),
        w ? roomLabel(w.room) : '',
        w ? (w.manual ? 'Traced' : 'Right angle') : '',
        num(w?.direct),
        num(w?.path),
        num(p.cfg.rise),
        num(p.cfg.slack),
        num(w?.link),
        num(p.cfg.cords),
        num(w?.total),
        num(w?.remaining),
        w?.status || 'Unchecked',
        w?.crossing ? 'Yes' : '',
        s.issues[i]?.join(' / '),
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
  const map = (view) =>
    `<svg viewBox="0 0 ${p.w} ${p.h}">${svgContents(p, { ...s, selection: null, tool: 'pan', view, layer: 'all', pending: [], proposals: false, opacity: 1 }, Math.max(p.w, p.h) / 920, true)}</svg>`
  const table = schedule(p, s)
  const columns = [0, 2, 3, 5, 6, 7, 8, 11, 13, 14, 15, 16, 17]
  document.getElementById('paper').innerHTML = `<article><h1>SignalPlan &nbsp; / &nbsp; ${esc(p.name)}</h1>
  <p>${new Date().toLocaleDateString()} · ${sizeText(p)} · ${esc(p.source)} · ${p.aps.length} Aruba ${c.model} APs · ${p.rooms.length} equipment rooms</p>
  ${p.notice ? '<p><b>' + esc(p.notice) + '</b></p>' : ''}${map('coverage')}
  <h2>Estimated coverage · 5 GHz</h2>
  <p>${t ? `${percent(t.primary, t.n)} at or above ${c.target} dBm · ${percent(t.secondary, t.n)} reached by 2+ APs · ${t.gaps} gaps in ${t.n} samples` : 'Coverage unavailable. Check the scale, APs, service area and antenna gain.'}</p>
  <p>Red and orange indicate weak samples. Turquoise and blue indicate stronger signal. Rack footprints and fully excluded areas are omitted. Mount-only restrictions retain signal samples.</p>
  <p>Mount ${ft(c.height)} · Radio ${c.power} dBm · Peak or entered gain ${models[c.model].gain ?? c.gain ?? 'unknown'} dBi · Client ${c.client} dBm at ${ft(c.device)} · Reserve ${c.margin} dB · Path loss n = ${c.exponent} · ${p.walls.length} walls · ${p.racks.length} racks</p>
  <p>Planning estimates only. Validate the drawing, materials, power, antenna patterns, interference, capacity and roaming with an on-site survey.</p></article>
  <article><h2>${esc(p.name)} · Copper routes</h2>${map('cabling')}
  <p>Teal runs are within limits. Amber runs have less than 16.4 ft to spare. Red runs exceed a limit. Gray markers have no assigned route. Dashed lines are right-angle estimates. Solid lines follow user waypoints.</p>
  <p>Plan distance + ${ft(c.rise)} rise and drop + ${ft(c.slack)} loops ≤ 295.3 ft. Add ${ft(c.cords)} patch cords for a channel ≤ 328.1 ft. Verify pathways and certify installed cable.</p>
  <p>Coordinates are feet from the upper left of the coverage bounds. Review all routes and crossings.</p></article>
  <h2>AP and cable schedule</h2><table><thead><tr>${columns.map((i) => '<th>' + table[0][i] + '</th>').join('')}</tr></thead><tbody>${table
    .slice(1)
    .map((r) => '<tr>' + columns.map((i) => '<td>' + esc(r[i]) + '</td>').join('') + '</tr>')
    .join('')}</tbody></table>`
  window.print()
}
