import { rackTop, usesRackEstimate } from './heights.mjs'
import { bounds, clamp, rectPoints, edges, equipment, areaNames, draftCable } from './engine.mjs'
import { isHazloc, markerColor, modelLabel } from './markers.mjs'
import { drawing } from './sample.mjs'
import { ft } from './units.mjs'
import { scaleEvidence } from './dimensions.mjs'

export const colors = { ok: '#128337', over: '#d12032' }
export const roomLabel = (r) => r.id.replace(/(\d+)$/, (_, n) => ' ' + n.padStart(2, '0'))
export const apLabel = (a) => 'AP ' + String(a.id).padStart(2, '0')
const pts = (points) => points.map((q) => q.x + ',' + q.y).join(' ')
const line = (a, b) => `M${a.x} ${a.y}L${b.x} ${b.y}`
const rect = (r) => `x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"`
const ramp = [
  [237, 88, 89],
  [252, 186, 76],
  [248, 225, 120],
  [111, 220, 161],
  [32, 207, 187],
  [42, 177, 220],
]
export function heatImage(s, t) {
  const cv = document.createElement('canvas')
  cv.width = s.nx
  cv.height = s.ny
  const ctx = cv.getContext('2d')
  const pix = ctx.createImageData(s.nx, s.ny)
  for (const c of s.cells) {
    const k = 4 * (c.i + c.j * s.nx),
      v = c.db - t
    const x = v < 0 ? clamp(1 + v / 5, 0, 0.96) : clamp(2 + v / 4.4, 2, 4.99)
    const n = Math.floor(x)
    for (let i = 0; i < 3; i++) pix.data[k + i] = ramp[n][i] * (1 - x + n) + ramp[n + 1][i] * (x - n)
    pix.data[k + 3] = v < 0 ? 190 : 136
  }
  ctx.putImageData(pix, 0, 0)
  return cv.toDataURL()
}

// Dimension lines sit outside the coverage bounds, in screen units. Keep
// enough space for their labels on full-sheet plans and printed maps.
export const dimensionPad = 40
function dimensionLines(p, outline, unit, compact, suggested) {
  const estimate = !p.ppm ? scaleEvidence(p) : null
  const ppm = p.ppm || (estimate?.canPreview && estimate.ppm)
  if (!ppm || !outline?.length) return ''
  const { x, y, w, h } = bounds(outline)
  if (!(w > 0 && h > 0)) return ''
  const approximate = suggested || !p.ppm || /estimate|assumes millimeters/i.test(p.source)
  const label = (span) => (approximate ? '≈ ' : '') + ft(span / ppm)
  const width = label(w), depth = label(h)
  const offset = compact ? 17 : 25
  const font = compact ? 10 : 12
  const ink = '#194775'
  function side(axis, originX, originY, span, direction, text) {
    const length = span / unit
    const y = direction * offset
    const labelWidth = Math.ceil(text.length * font * 0.6) + 12
    const labelHeight = font + 8
    // A thin white outline keeps lines visible over title blocks and notes.
    const ticks = `M0 ${direction * 4}V${y + direction * 5} M${length} ${direction * 4}V${y + direction * 5}
      M0 ${y}H${length} M-4 ${y + 4}l8 -8 M${length - 4} ${y + 4}l8 -8`
    return `<g data-dimension="${axis}" transform="translate(${originX} ${originY}) scale(${unit})${axis === 'depth' ? ' rotate(-90)' : ''}">
      <path d="${ticks}" fill="none" stroke="white" stroke-width="3.8"/>
      <path d="${ticks}" fill="none" stroke="${ink}" stroke-width="1.25"/>
      <g transform="translate(${length / 2} ${y})">
        <rect x="${-labelWidth / 2}" y="${-labelHeight / 2}" width="${labelWidth}" height="${labelHeight}" rx="5" fill="white" stroke="#9ab7cf"/>
        <text fill="${ink}" text-anchor="middle" y="${font * 0.34}" font-size="${font}" font-weight="680">${text}</text>
      </g></g>`
  }
  return `<g class="floorDimensions" pointer-events="none" role="img" aria-label="Overall width ${width}, depth ${depth}">
    ${side('width', x, y, w, -1, width)}
    ${side('width', x, y + h, w, 1, width)}
    ${side('depth', x, y + h, h, -1, depth)}
    ${side('depth', x + w, y + h, h, 1, depth)}
  </g>`
}

export function fitBox(p, stage, zoom, pan) {
  const { width, height } = stage.getBoundingClientRect()
  const slim = stage.ownerDocument?.defaultView?.matchMedia('(max-width: 860px)').matches ?? width < 660
  const compact = width < 560 || height < 340
  const pad = p.ppm || p.references?.length ? (compact ? 29 : dimensionPad) : 0
  const left = slim ? 12 : 78,
    right = slim ? 12 : 32,
    top = slim ? 55 : 64,
    bottom = slim ? 89 : 87
  const usableWidth = Math.max(48, width - left - right - 2 * pad)
  const usableHeight = Math.max(48, height - top - bottom - 2 * pad)
  const unit = 1 / (zoom * Math.min(usableWidth / p.w, usableHeight / p.h))
  const w = width * unit,
    h = height * unit
  const x = (p.w - w - (left - right) * unit) / 2 + pan.x,
    y = (p.h - h - (top - bottom) * unit) / 2 + pan.y
  return { unit, w, h, x, y, compact, usableWidth, usableHeight, view: [x, y, w, h].join(' ') }
}

// A printed map cannot be zoomed to separate an AP from a nearby closet.
// Keep the APs and runs at their exact coordinates. Offset only the room tag.
function printRoomTags(p, scale, box) {
  const occupied = p.aps.map(a => ({ x: a.x, y: a.y, w: 16, h: 16 }))
  const fits = ({ x, y, w, h }) =>
    (!box || (x - w * scale >= box.left && x + w * scale <= box.right &&
      y - h * scale >= box.top && y + h * scale <= box.bottom)) &&
    !occupied.some(b => Math.abs(b.x - x) < (b.w + w + 2) * scale &&
      Math.abs(b.y - y) < (b.h + h + 2) * scale)
  return p.rooms.map(r => {
    function place(x, y) {
      const pin = { x, y, w: 14, h: 14 }
      if (!fits(pin)) return
      for (const side of [1, -1]) {
        const name = { x, y: y + side * 22 * scale, w: roomLabel(r).length * 3.8, h: 7 }
        if (!fits(name)) continue
        occupied.push(pin, name)
        return { x, y, caption: side * 22 + 4 }
      }
    }
    const original = place(r.x, r.y)
    if (original) return original
    for (let radius = 22; radius <= 118; radius += 6) {
      for (let i = 0; i < 16; i++) {
        const angle = i * Math.PI / 8
        const tag = place(r.x + Math.cos(angle) * radius * scale, r.y + Math.sin(angle) * radius * scale)
        if (tag) return tag
      }
    }
    return r
  })
}

export function svgContents(p, state, unit, paper = false) {
  const { view, layer, tool, pending, selection: sel, stats: s, heat, wires, issues, proposals } = state
  const edit = tool === 'select',
    isWire = view === 'cabling',
    isSignal = view === 'coverage'
  const draft = draftCable(p, state)
  const active = (kind, i) => sel?.kind === kind && sel.index === i
  const target = (kind, i) =>
    edit && !paper ? `data-kind="${kind}" data-index="${i}" class="selectable"` : ''
  const selectedAP = sel?.kind === 'aps',
    selectedRoom = sel?.kind === 'rooms'
  const scaled = clamp(unit * (state.compact && !paper ? 0.76 : 1), 0.1, 100)
  // Keep the room name clear of AP numbers on either side of its marker.
  const roomCaption = (r) => {
    const overlaps = (offset) =>
      p.aps.some(
        (a) => Math.abs(a.x - r.x) < 33 * scaled && Math.abs(a.y - r.y - offset * scaled) < 17 * scaled,
      )
    return overlaps(22) && !overlaps(-22) ? -18 : 26
  }
  const hint = (kind, i) => (active(kind, i) ? '#4d51ea' : null)
  const showSuggestion = !paper && !state.proposals && !p.aps.length && tool !== 'outline'
  const outline = (showSuggestion && p.suggestions?.boundary) || p.outline
  const poly = pts(outline)
  const perimeter = `<polygon points="${poly}" fill="none" stroke="#0e8690" stroke-width="${2 * unit}" stroke-dasharray="${6 * unit} ${4 * unit}"/>`
  let html = `<defs><clipPath id="inside"><polygon points="${poly}"/></clipPath>
     <pattern id="hash" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 10L10 0" stroke="#bc4750" stroke-opacity=".33" stroke-width="2"/></pattern>
     <pattern id="rack" width="16" height="17" patternUnits="userSpaceOnUse"><path d="M0 0H16V17H0Z" stroke="#678197" stroke-width="1" fill="#c4d5df"/></pattern>
     </defs>`
  if (!state.overlayOnly) {
    if (p.demo) html += drawing()
    else html += `<image width="${p.w}" height="${p.h}" href="${p.image}" preserveAspectRatio="none"/>`
  }
  if (isSignal && s) {
    if (layer === 'gaps') {
      html += `<g clip-path="url(#inside)" fill="#fa665f" opacity=".7">${s.cells
        .filter((c) => !c.count)
        .map((c) => `<rect x="${c.x - s.dx / 2}" y="${c.y - s.dy / 2}" width="${s.dx}" height="${s.dy}"/>`)
        .join('')}</g>`
    } else
      html += `<image clip-path="url(#inside)" ${rect(s.frame)} href="${heat}" opacity="${state.opacity}" preserveAspectRatio="none" style="mix-blend-mode:multiply"/>`
  }
  if (!p.demo || tool === 'outline') html += perimeter
  const candidate = (kind, i) =>
    `data-kind="${kind}" data-index="${i}" class="candidate ${state.rejected?.has(kind + i) ? 'proposal-off' : ''}"`
  const rack = (r, i, proposal = false) => {
    const color = proposal ? '#db7205' : hint('racks', i) || '#577389'
    const count = Math.max(1, Math.min(28, Math.round((Math.max(r.w, r.h) / Math.min(r.w, r.h)) * 3)))
    const rows = r.h > r.w
    return `<g ${proposal ? candidate('racks', i) : target('racks', i)} stroke="${color}" stroke-width="${unit * (active('racks', i) ? 2.6 : 1)}" ${proposal ? 'stroke-dasharray="6 3"' : ''}>
      <title>Rack ${i + 1} · ${rackTop(p, r) ? ft(rackTop(p, r)) + ' high' + (usesRackEstimate(p, r) ? ' (legend estimate)' : '') : 'Height unknown'} · ${r.loss} dB</title>
      <rect ${rect(r)} fill="${proposal ? '#f8c151' : p.demo ? '#d8e6eb' : '#8fb9d6'}" fill-opacity="${p.demo ? 0.87 : 0.4}"/>
      <path stroke-width="${0.7 * scaled}" opacity=".9" d="${rows ? `M${r.x + r.w / 2} ${r.y}v${r.h}` : `M${r.x} ${r.y + r.h / 2}h${r.w}`}
        ${Array.from({ length: count - 1 }, (_, n) => (rows ? `M${r.x} ${r.y + (r.h * (n + 1)) / count}h${r.w}` : `M${r.x + (r.w * (n + 1)) / count} ${r.y}v${r.h}`)).join(' ')}"/>
      </g>`
  }
  const wall = (w, i, proposal = false) => `<g ${proposal ? candidate('walls', i) : target('walls', i)}>
      <path d="${line(w.a, w.b)}" stroke="transparent" stroke-width="${14 * unit}"/>
      <path d="${line(w.a, w.b)}" stroke="${proposal ? '#dc7110' : hint('walls', i) || (p.demo ? '#384f5e' : '#087f86')}" stroke-width="${active('walls', i) ? unit * 5 : p.demo ? 4 : unit * 3}" ${proposal ? 'stroke-dasharray="7 4"' : ''}/></g>`
  const focus = (
    r,
    i,
    proposal = false,
    kind = 'zones',
  ) => `<g ${proposal ? candidate(kind, i) : target(kind, i)}>
    <rect ${rect(r)} fill="${proposal ? '#f59e0b' : '#624ac5'}" fill-opacity=".09" stroke="${proposal ? '#e87912' : hint('zones', i) || '#6653cc'}" stroke-width="${2 * unit}" stroke-dasharray="${unit * 6} ${unit * 3}"/>
    <text pointer-events="none" x="${r.x + unit * 4}" y="${r.y + unit * 13}" fill="${proposal ? '#a34c00' : '#4831aa'}" font-size="${11 * unit}" font-weight="650" stroke="white" stroke-width="${2 * unit}" paint-order="stroke">${kind === 'zones' ? 'Priority' : 'No mount'}</text></g>`
  if (view === 'drawing') html += (p.zones || []).map((r, i) => focus(r, i)).join('')
  html += p.racks.map((r, i) => rack(r, i)).join('') + p.walls.map((w, i) => wall(w, i)).join('')
  html += p.omit
    .map(
      (r, i) =>
        `<g ${target('omit', i)}><rect ${rect(r)} fill="#fff" opacity="${r.mountOnly ? 0.06 : 0.5}"/><rect ${rect(r)} fill="url(#hash)" stroke="${hint('omit', i) || '#c54852'}" stroke-width="${2 * unit}"/></g>`,
    )
    .join('')
  if (proposals && p.suggestions) {
    if (state.useZones) html += (p.suggestions.zones || []).map((r, i) => focus(r, i, true)).join('')
    if (state.useOmit) html += (p.suggestions.omit || []).map((r, i) => focus(r, i, true, 'omit')).join('')
    if (state.useWalls) html += p.suggestions.walls.map((w, i) => wall(w, i, true)).join('')
    if (state.useRacks) html += p.suggestions.racks.map((r, i) => rack(r, i, true)).join('')
    if (state.useBoundary && p.suggestions.boundary)
      html += `<polygon points="${pts(p.suggestions.boundary)}" fill="none" stroke="#e16c0e" stroke-width="${3 * unit}" stroke-dasharray="${8 * unit} ${3 * unit}"/>`
    if (state.useRooms)
      html += (p.suggestions.rooms || [])
        .map(
          (r, i) =>
            `<g ${candidate('rooms', i)} transform="translate(${r.x} ${r.y}) scale(${unit})"><rect x="-20" y="-12" width="40" height="24" rx="6" fill="#b84d00" stroke="white" stroke-width="2"/><text text-anchor="middle" fill="white" font-weight="700" font-size="11" y="4">${r.kind}</text></g>`,
        )
        .join('')
  }
  if (tool !== 'route' && (isWire || selectedAP || selectedRoom)) {
    html += wires
      .map((wire, i) => {
        if (!wire) return ''
        const focus = active('aps', i) || (selectedRoom && p.rooms[sel.index] === wire.room)
        if (!focus && !isWire) return ''
        const color = colors[wire.status]
        return `<g pointer-events="none" opacity="${focus ? 1 : selectedAP || selectedRoom ? 0.38 : 0.86}">
        <polyline points="${pts(wire.points)}" fill="none" stroke="#fff" stroke-width="${unit * (focus ? 6 : 4)}"/>
        <polyline points="${pts(wire.points)}" fill="none" stroke="${color}" stroke-linejoin="round" stroke-width="${unit * (focus ? 3 : 2)}" ${wire.manual ? '' : 'stroke-dasharray="' + unit * 6 + ' ' + unit * 3 + '"'} class="${focus ? 'traced' : ''}"/>
        </g>`
      })
      .join('')
  }
  // Keep any markers outside the outline selectable and above the dimensions.
  const measured = (proposals && state.useBoundary && p.suggestions?.boundary) || outline
  html += dimensionLines(p, measured, state.dimensionUnit ?? unit, !paper && state.compact, measured !== p.outline)
  if (view !== 'drawing' || state.showPins || sel) {
    const tags = paper && isWire && state.overlayOnly ? printRoomTags(p, scaled, state.overlayBox) : p.rooms
    for (const [i, tag] of tags.entries()) {
      const anchor = p.rooms[i]
      if (tag.x === anchor.x && tag.y === anchor.y) continue
      html += `<g class="room-leader" stroke="white">
        <path d="${line(anchor, tag)}" stroke-width="${4 * scaled}"/>
        <path d="${line(anchor, tag)}" stroke="#182f47" stroke-width="${1.8 * scaled}"/>
        <circle cx="${anchor.x}" cy="${anchor.y}" r="${3 * scaled}" fill="#182f47" stroke-width="${scaled}"/></g>`
    }
    html += p.aps
      .map((a, i) => {
        const open = active('aps', i) || (tool === 'route' && state.routeIndex === i),
          wire = draft && state.routeIndex === i ? draft : wires[i]
        const hw = equipment(p, a),
          pinColor = markerColor(hw)
        const col = isWire && wire ? colors[wire.status] : pinColor
        const name = apLabel(a)
        const dim = tool === 'route' ? !open : selectedRoom && p.rooms[sel.index] !== wire?.room
        const warning = (!isWire && issues[i]?.length) || wire?.status === 'over'
        const hazloc = isHazloc(hw)
        const review = tool === 'preview' && !state.marking
        const label = hazloc ? name + ' · HazLoc ' + hw.model : name
        const marker = hazloc
          ? `<polygon points="-13,0 -6.5,-11.3 6.5,-11.3 13,0 6.5,11.3 -6.5,11.3" stroke="white" stroke-width="2" fill="${col}"/>`
          : `<circle r="11.6" stroke="white" stroke-width="2" fill="${col}"/>`
        return `<g transform="translate(${a.x} ${a.y}) scale(${scaled})" ${target('aps', i)} ${review ? 'data-review-ap="' + i + '"' : ''} aria-label="${label}" ${edit || review ? 'tabindex="0" role="button"' : ''} opacity="${dim ? 0.45 : 1}">
        <title>${name} · ${areaNames[hw.area]} · ${modelLabel(hw.model)} · ${wire ? roomLabel(wire.room) + ' · ' + ft(wire.total) + (wire.status === 'ok' ? ' · Within limits' : ' · Over limit') : 'No cable estimate'}</title>
        <circle r="17" fill="transparent"/>
        ${isWire ? `<circle r="14.5" fill="none" stroke="${pinColor}" stroke-width="2.6"/>` : ''}
        ${open ? `<circle class="pulse" r="17" fill="#2871ee" fill-opacity=".16" stroke="#1e61df" stroke-width="1.5"/>` : ''}
        <g class="pin">${marker}
        <text text-anchor="middle" y="3.7" font-size="10.5" font-weight="750" fill="white">${String(a.id).padStart(2, '0')}</text></g>
        ${warning ? `<circle cx="9" cy="-9" r="4.5" fill="${wire?.status === 'over' ? colors.over : '#f85b35'}" stroke="#fff" stroke-width="1.5"/>` : a.locked ? '<circle cx="9" cy="-9" r="3.5" fill="#17354a" stroke="#fff"/>' : ''}
        ${open && wire && tool !== 'route' ? `<g transform="translate(0 -31)"><rect x="-38" y="-10" width="76" height="20" rx="6" fill="#122b42"/><text font-size="11" text-anchor="middle" fill="white" y="4">${ft(wire.total)}</text></g>` : ''}
        </g>`
      })
      .join('')
    html += p.rooms
      .map(
        (
          r,
          i,
        ) => `<g transform="translate(${tags[i].x} ${tags[i].y}) scale(${scaled})" ${target('rooms', i)} aria-label="${roomLabel(r)}" ${edit ? 'tabindex="0" role="button"' : ''}>
      <title>${roomLabel(r)}</title>
      <g class="pin"><rect x="-13" y="-13" width="26" height="26" rx="6" stroke="${active('rooms', i) ? '#19cbab' : 'white'}" stroke-width="2.2" fill="#182f47"/>
      <path d="M-6 -6h12v5H-6zM-6 1h12v5H-6z" fill="none" stroke="white" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M-4 -3.5h2M-4 3.5h2" stroke="#53edcc" stroke-width="1.6"/></g>
      <text text-anchor="middle" font-size="10.5" y="${tags[i].caption ?? roomCaption(r)}" font-weight="800" style="paint-order:stroke;stroke:#fff;stroke-width:3px" fill="#13263c">${state.overlayOnly || p.rooms.filter((m) => m.id.slice(0, 3) === r.id.slice(0, 3)).length > 1 ? roomLabel(r) : r.id.slice(0, 3)}</text></g>`,
      )
      .join('')
  }
  if (state.probe && !paper) {
    const { q, ranked } = state.probe,
      ap = p.aps[ranked[0].i]
    html += `<g pointer-events="none" stroke="#152c47" stroke-width="${2 * scaled}">
    <path d="${line(q, ap)}" stroke-dasharray="${4 * scaled} ${3 * scaled}"/>
    <circle cx="${q.x}" cy="${q.y}" r="${6 * scaled}" fill="#fff"/><circle cx="${q.x}" cy="${q.y}" r="${scaled}"/></g>`
  }
  if (draft) {
    html += `<path d="${line(pending.at(-1), p.aps[state.routeIndex])}" fill="none" stroke="${colors[draft.status]}" stroke-width="${unit * 2}" stroke-dasharray="${unit * 5} ${unit * 4}"/>`
  }
  if (tool === 'scale' && !paper && !pending.length && p.references?.length) {
    const evidence = scaleEvidence(p)
    html += evidence.refs
      .map((r, i) => {
        if (state.refIndex != null && i !== state.refIndex) return ''
        const center = { x: (r.a.x + r.b.x) / 2, y: (r.a.y + r.b.y) / 2 }
        if (state.refIndex == null && evidence.supplemental && !evidence.group.includes(r)) return ''
        const color = evidence.group.includes(r) ? '#00756e' : '#b7500a'
        const vertical = Math.abs(r.b.y - r.a.y) > Math.abs(r.b.x - r.a.x)
        return `<g pointer-events="none"><path d="${line(r.a, r.b)}" stroke="white" stroke-width="${5 * unit}"/><path d="${line(r.a, r.b)}" stroke="${color}" stroke-width="${2 * unit}"/>
      ${[r.a, r.b].map((q) => `<circle cx="${q.x}" cy="${q.y}" r="${4 * unit}" fill="white" stroke="${color}" stroke-width="${2 * unit}"/>`).join('')}
      <g transform="translate(${center.x + (vertical ? 15 * unit : 0)} ${center.y + (vertical ? 0 : 16 * unit)}) scale(${unit})"><rect x="-15" y="-9" width="30" height="18" rx="4" stroke="white" stroke-width="1.5" fill="${color}"/><text text-anchor="middle" y="3.4" font-size="10" font-weight="700" fill="white">D${i + 1}</text></g></g>`
      })
      .join('')
  }
  if (tool === 'scale' && ['sqft', 'sqm'].includes(state.unit) && pending.length === 2) {
    html += `<rect ${rect(bounds(pending))} stroke="#514ce1" stroke-width="${2 * unit}" fill="#514ce125"/>`
  }
  if (pending.length) {
    const ink = draft ? colors[draft.status] : '#514ce1'
    html += `<polyline points="${pts(pending)}" fill="none" stroke-width="${unit * 3}" stroke="${ink}"/>${pending.map((a, i) => `<circle cx="${a.x}" cy="${a.y}" r="${unit * (i ? 4 : 6)}" stroke="white" stroke-width="${2 * unit}" fill="${ink}"/>`).join('')}`
  }
  return (
    html +
    `<path id="rubber" fill="#625df51a" stroke="${draft ? colors[draft.status] : '#504be4'}" stroke-width="` +
    2 * unit +
    '" stroke-dasharray="' +
    unit * 5 +
    ' ' +
    unit * 4 +
    '"/>'
  )
}
