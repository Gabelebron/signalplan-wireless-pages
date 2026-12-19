import { cable, channelLimit, equipment, crosses, inside, edges } from './engine.mjs'
import { apLabel, roomLabel, svgContents, dimensionPad } from './map.mjs'
import { mapTitle } from './maps.mjs'
import { inFeet } from './units.mjs'
import { mountProfile } from './heights.mjs'

// Both handoffs use the same applied APs and routing rules as the editor.
// Do not save derived procurement defaults or a second set of placements.
export function takeoff(p, { cablingView = true } = {}) {
  if (!p.aps.length) throw new Error('Place APs or apply a proposed layout before exporting this report.')
  const profile = mountProfile(p)
  const border = edges(p.outline)
  // The SVG pairs APs and runs by array position, while the legend uses numeric AP order.
  const wires = p.aps.map(ap => cable(p, ap))
  const rows = p.aps.map((ap,i) => {
    const hw = equipment(p, ap, profile)
    const run = wires[i]
    // Keep the exact path displayed in Cabling. Never embed AP or room objects in a route.
    const points = run?.points.map(({ x, y }) => ({ x, y })) || []
    const outside = border.length >= 3 && points.some((b, i) =>
      !inside(b, p.outline) || (i > 0 && border.some(edge => crosses(points[i - 1], b, edge))))
    const room = run?.room || p.rooms.find(r => r.id === ap.room)
    return {
      id: apLabel(ap).replace(' ', '-'), x: ap.x, y: ap.y, model: hw.model,
      height: inFeet(hw.height, 1), estimated: hw.heightEstimated,
      room: room ? roomLabel(room) : 'Unassigned',
      link: run && inFeet(run.link, 1), total: run && inFeet(run.total, 1),
      status: run?.status || 'unchecked', crossing: !!run?.crossing, points, outside,
      method: run ? (run.manual ? 'Traced' : 'Auto') : 'Pending',
    }
  }).sort((a,b) => Number(a.id.slice(3)) - Number(b.id.slice(3)))
  return {
    title: p.name === p.mapName ? p.name : mapTitle(p),
    date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    w: p.w, h: p.h, image: p.image, demo: p.demo,
    walls: p.walls, racks: p.racks,
    ...(cablingView && wires.some(Boolean) ? { cabling: cablingArtwork(p, wires) } : {}),
    rooms: p.rooms.map(r => ({ x: r.x, y: r.y, label: roomLabel(r) })),
    rows, customGain: p.cfg.gain != null, scale: p.ppm,
    slack: inFeet(p.cfg.slack, 1), cords: inFeet(p.cfg.cords, 1),
    limit: inFeet(channelLimit(p.cfg), 1),
  }
}

// Fit the whole covered floor plus off-boundary closets and traced detours.
// The original drawing is embedded once in the PDF beneath this transparent layer.
function cablingArtwork(p, wires) {
  const width = 824, height = 564
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  const include = ({ x, y }) => {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  if (p.outline.length >= 3) p.outline.forEach(include)
  else { include({x:0, y:0}); include({x:p.w, y:p.h}) }
  p.rooms.forEach(include)
  p.aps.forEach(include)
  for (const wire of wires) wire?.points.forEach(include)
  const markerSize = p.aps.length > 100 ? 0.58 : p.aps.length > 45 ? 0.7 : 0.86
  const pad = dimensionPad + 3
  const unit = Math.max((right-left)/(width-2*pad), (bottom-top)/(height-2*pad), 0.001)
  const x = (left + right - width * unit) / 2
  const y = (top + bottom - height * unit) / 2
  const state = {
    view:'cabling', tool:'pan', selection:null, pending:[], wires,
    dimensionUnit:unit, overlayOnly:true,
    overlayBox:{left:x,top:y,right:x+width*unit,bottom:y+height*unit},
  }
  const overlay = svgContents(p, state, unit * markerSize, true)
  // Render at print resolution. The dimensions and the cable paths share one transform.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * 3}" height="${height * 3}" viewBox="${x} ${y} ${width * unit} ${height * unit}" font-family="Arial, sans-serif">${overlay}</svg>`
  return { width,height,x,y,unit,svg }
}

export const models = ['AP-635', 'AP-634', 'AP-565EX']
export const countModel = (rows, model) => rows.filter(row => row.model === model).length
