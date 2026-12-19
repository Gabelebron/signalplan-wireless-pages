import { aisleSites, cable, distance, edges, mountIssues, tooClose } from './engine.mjs?v=28'

// Look between the regular search columns, especially where two banks of
// short racks face one another across a long, narrow cross-aisle.
export function gapSites(plan, frame, rf, gaps, pins) {
  const { ppm, cfg, racks, rooms } = plan
  const border = edges(plan.outline)
  const step = Math.max(ppm * cfg.spacing / 24, Math.max(frame.w, frame.h) / 150)
  if (!gaps.length || !(rf.radius2 > 0)) return []
  // Thin very large holes evenly. These probes only shortlist sites. The
  // optimizer always measures the complete sample sets before accepting one.
  const probes = []
  for (let i = 0; i < gaps.length; i += Math.max(1, gaps.length / 320))
    probes.push(gaps[Math.floor(i)])
  const bins = new Map()
  function consider(x, y) {
    const local = probes.filter(q => (q.x - x) ** 2 + (q.y - y) ** 2 <= rf.radius2)
    if (!local.length) return
    const a = { x, y }
    if (mountIssues(plan, a, border).length || pins.some(b => tooClose(plan, a, b)) ||
        rooms.some(r => distance(r, a) < ppm * 1.5) || cable(plan, a)?.status === 'over') return
    let gain = 0
    for (const q of local) if (rf.predict(a, q) >= cfg.target) gain++
    if (!gain) return
    const key = Math.floor((x - frame.x) / step) + ':' + Math.floor((y - frame.y) / step)
    if (!bins.has(key) || bins.get(key).gain < gain) bins.set(key, { a, gain })
  }
  for (const q of probes) consider(q.x, q.y)
  for (const a of aisleSites(plan, step)) consider(a.x, a.y)
  for (const vertical of [true, false]) {
    const ends = racks.map(r => vertical
      ? { lo: r.x, hi: r.x + r.w, start: r.y, end: r.y + r.h }
      : { lo: r.y, hi: r.y + r.h, start: r.x, end: r.x + r.w })
      .sort((a, b) => a.lo - b.lo)
    for (const left of ends) {
      const right = ends.find(r => r.lo > left.hi && r.start < left.end && r.end > left.start)
      if (!right || right.lo - left.hi > 2 * (step + ppm * cfg.rackClearance)) continue
      const mid = (left.hi + right.lo) / 2
      const start = Math.max(left.start, right.start)
      const end = Math.min(left.end, right.end)
      const steps = Math.max(2, Math.ceil((end - start) / step))
      for (let i = 0; i <= steps; i++) {
        const at = start + (end - start) * i / steps
        if (vertical) consider(mid, at)
        else consider(at, mid)
      }
    }
  }
  for (let y = frame.y + step / 2; y < frame.y + frame.h; y += step)
    for (let x = frame.x + step / 2; x < frame.x + frame.w; x += step) consider(x, y)
  const ranked = [...bins.values()].sort((a, b) => b.gain - a.gain)
  // Keep some low-scoring sites too, for smaller disjoint blind spots.
  const result = ranked.slice(0, 240)
  for (let i = 240; i < ranked.length; i += Math.max(1, (ranked.length - 240) / 180))
    result.push(ranked[Math.floor(i)])
  return result.map(r => r.a)
}
