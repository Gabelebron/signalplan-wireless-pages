import { cable, channelLimit, equipment, crosses, inside, edges } from './engine.mjs'
import { apLabel, roomLabel } from './map.mjs'
import { mapTitle } from './maps.mjs'
import { inFeet } from './units.mjs'
import { mountProfile } from './heights.mjs'

// Both handoffs use the same applied APs and routing rules as the editor.
// Do not save derived procurement defaults or a second set of placements.
export function takeoff(p) {
  if (!p.aps.length) throw new Error('Place APs or apply a proposed layout before exporting this report.')
  const profile = mountProfile(p)
  const border = edges(p.outline)
  const rows = [...p.aps].sort((a, b) => a.id - b.id).map(ap => {
    const hw = equipment(p, ap, profile)
    const run = cable(p, ap)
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
  })
  return {
    title: p.name === p.mapName ? p.name : mapTitle(p),
    date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    w: p.w, h: p.h, image: p.image, demo: p.demo,
    walls: p.walls, racks: p.racks,
    rooms: p.rooms.map(r => ({ x: r.x, y: r.y, label: roomLabel(r) })),
    rows, customGain: p.cfg.gain != null, scale: p.ppm,
    slack: inFeet(p.cfg.slack, 1), cords: inFeet(p.cfg.cords, 1),
    limit: inFeet(channelLimit(p.cfg), 1),
  }
}

export const models = ['AP-635', 'AP-634', 'AP-565EX']
export const countModel = (rows, model) => rows.filter(row => row.model === model).length
