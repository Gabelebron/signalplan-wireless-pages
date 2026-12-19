import { radio, distance, obstruction, tooClose, mountIssues, cable, edges } from './engine.mjs?v=24'

// Planning preferences for the one-AP goal. These bounds apply to the
// actual floor samples, never to the rounded percentage shown in the UI.
export function coverageLimits(stats) {
  const target = Math.ceil(stats.n * 0.97)
  const minPrimary = Math.max(target, stats.primary - Math.floor(0.02 * stats.n))
  const minSecondary = stats.secondary - Math.floor(Math.min(0.15 * stats.n, 0.2 * stats.secondary))
  return { minPrimary, minSecondary }
}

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
  // For the one-AP goal, trade only small unmarked gaps for fewer APs.
  // The two-AP goal retains each first and second signal already at target.
  const { minPrimary, minSecondary } = coverageLimits(stats)
  let gapBudget = goal === 1 ? Math.max(0, stats.primary - minPrimary) : 0
  let overlapBudget = goal === 1 ? stats.secondary - minSecondary : 0
  const maxPerMount = Math.floor(stats.n * 0.005)
  const removable = Math.min(aps.length - 1, Math.round(aps.length * (goal === 1 ? 0.2 : 0.15)))
  // A newly marginal sample must still have a signal within 5 dB of
  // the target. Retain that AP through later removals and spacing changes.
  const supporting = new Set()
  const blocked = new Set()
  function backups(item, missing) {
    const keep = new Set()
    for (const i of missing) {
      let best,
        strength = -Infinity
      for (const other of live) {
        if (other === item) continue
        const db = rf.predict(other.a, stats.cells[i])
        if (db > strength) {
          strength = db
          best = other
        }
      }
      if (!best || strength < cfg.target - 5) return null
      keep.add(best)
    }
    return keep
  }
  while (aps.length - live.length < removable) {
    let best = null
    for (const item of live) {
      if (item.a.locked || supporting.has(item) || blocked.has(item)) continue
      const missing = []
      let cost = 0,
        eligible = true
      for (const i of item.cells) {
        if (count[i] === 2) cost++
        if (count[i] === 1) missing.push(i)
        if (
          cost > overlapBudget ||
          missing.length > Math.min(maxPerMount, gapBudget) ||
          (count[i] === 1 && stats.cells[i].priority > 1)
        ) {
          eligible = false
          break
        }
      }
      if (!eligible) continue
      const proximity = Math.max(0, 1 - nearest(item.a, item) / (spacing * 0.65))
      // Losing the only signal costs much more than losing an overlap.
      const score = 0.015 * stats.n * proximity - 16 * missing.length - cost
      if (!best || score > best.score) best = { item, score, cost, missing }
    }
    if (!best) break
    const keep = backups(best.item, best.missing)
    if (!keep) {
      // Removing more APs cannot improve this mount's fallback signal.
      blocked.add(best.item)
      continue
    }
    for (const item of keep) supporting.add(item)
    for (const i of best.item.cells) count[i]--
    gapBudget -= best.missing.length
    overlapBudget -= best.cost
    live.splice(live.indexOf(best.item), 1)
  }
  // Adjacent aisles often need separate APs. Try staggered positions in the
  // same open space before accepting a close pair.
  const border = edges(plan.outline)
  const near = live.filter((t) => !t.a.locked && !supporting.has(t) && nearest(t.a, t) < close)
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
