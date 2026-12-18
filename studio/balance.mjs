import { radio, distance, obstruction, tooClose, mountIssues, cable, edges } from './engine.mjs?v=15'

// The initial search deliberately limits reach for redundancy. Recheck each
// mount against the displayed survey, including losses beyond the search radius.
export function balanceSpacing(plan, stats, byMount) {
  const { cfg, ppm, aps } = plan
  if (aps.length < 2) return aps
  const goal = cfg.redundancy === 'dual' ? 2 : 1
  const rf = radio(plan)
  const spacing = cfg.spacing * ppm
  const close = spacing * 0.5
  const count = Uint16Array.from(stats.cells, (q) => q.count)
  const covers = (a, q) => (a.x - q.x) ** 2 + (a.y - q.y) ** 2 <= rf.radius2 && rf.predict(a, q) >= cfg.target
  function hits(a) {
    const result = []
    for (let i = 0; i < stats.cells.length; i++) if (covers(a, stats.cells[i])) result.push(i)
    return result
  }
  const live = aps.map((a) => ({ a, cells: byMount.get(a) }))
  const nearest = (q, self) => {
    let d = Infinity
    for (const other of live) if (self !== other) d = Math.min(d, distance(other.a, q))
    return d
  }
  // Protect each covered point. Dual designs must also keep every second
  // signal already at target. For single coverage, limit the loss of overlap.
  let overlapBudget = Math.floor(Math.min(0.07 * stats.n, 0.1 * stats.secondary))
  // Limit the adjustment to about 15% of this design, with no fixed AP quota.
  const removable = Math.min(aps.length - 1, Math.round(0.15 * aps.length))
  for (let j = 0; j < removable; j++) {
    let best = null
    for (const item of live) {
      if (item.a.locked || item.cells.some((i) => count[i] <= goal)) continue
      let cost = 0
      for (const i of item.cells) if (count[i] === 2) cost++
      if (cost > overlapBudget) continue
      const proximity = Math.max(0, 1 - nearest(item.a, item) / (spacing * 0.65))
      const score = proximity - (cost / stats.n) * 4
      if (!best || score > best.score) best = { item, score, cost }
    }
    if (!best) break
    for (const i of best.item.cells) count[i]--
    overlapBudget -= best.cost
    live.splice(live.indexOf(best.item), 1)
  }
  // Adjacent aisles often need separate APs. Try staggered positions in the
  // same open space before accepting a close pair.
  const border = edges(plan.outline)
  const near = live.filter((t) => !t.a.locked && nearest(t.a, t) < close)
  near.sort((a, b) => nearest(a.a, a) - nearest(b.a, b))
  for (const item of near) {
    const d = nearest(item.a, item)
    if (d >= close) continue
    const needed = item.cells.filter((i) => count[i] <= goal)
    const shifts = []
    const closeCount = (a) => live.filter((o) => o !== item && distance(a, o.a) < close).length
    const originalClose = closeCount(item.a)
    for (const step of [0.1, 0.2, 0.3])
      for (let k = 0; k < 8; k++) {
        const angle = (k * Math.PI) / 4
        const a = {
          ...item.a,
          x: item.a.x + Math.cos(angle) * step * spacing,
          y: item.a.y + Math.sin(angle) * step * spacing,
        }
        const gap = Math.min(close, nearest(a, item))
        if (
          gap <= d + spacing * 0.01 ||
          closeCount(a) > originalClose ||
          mountIssues(plan, a, border).length ||
          obstruction(plan, a, item.a) > 0 ||
          live.some((o) => o !== item && tooClose(plan, o.a, a)) ||
          plan.rooms.some((r) => distance(a, r) < ppm * 1.5) ||
          cable(plan, a)?.status === 'over'
        )
          continue
        shifts.push({ a, gap, step })
      }
    shifts.sort((u, v) => v.gap - u.gap || u.step - v.step)
    for (const { a } of shifts) {
      if (!needed.every((i) => covers(a, stats.cells[i]))) continue
      const cells = hits(a)
      let cost = 0
      for (const i of item.cells) {
        if (count[i] === 2) cost++
        count[i]--
      }
      for (const i of cells) {
        if (count[i] === 1) cost--
        count[i]++
      }
      if (cost <= Math.min(overlapBudget, Math.floor(stats.n * 0.003))) {
        overlapBudget -= cost
        item.cells = cells
        item.a = a
        break
      }
      for (const i of cells) count[i]--
      for (const i of item.cells) count[i]++
    }
  }
  if (live.length === aps.length && live.every(({ a }, i) => a === aps[i])) return aps
  const used = new Set(aps.filter((a) => a.locked).map((a) => a.id))
  let next = 1
  return live.map(({ a }) => {
    if (a.locked) return a
    while (used.has(next)) next++
    return { ...a, id: next++ }
  })
}
