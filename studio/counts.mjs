import { radio, tooClose, checkAll, distance, cable } from './engine.mjs?v=27'
import { coverageLimits } from './balance.mjs?v=27'

// Evaluate all budgets at the same height, scale, sampling points and signal
// target as the heat map. Keep only compact footprints in the worker.
export function compareCounts(plan, candidates, initial, spread, baseline) {
  const { cfg, ppm } = plan
  const { cells, n } = baseline
  const rf = radio(plan)
  const dual = cfg.redundancy === 'dual'
  const spacing = ppm * cfg.spacing
  const pins = initial.filter((a) => a.locked)
  const cache = new Map()
  const hits = new Uint16Array(n)
  const backup = new Uint16Array(n)
  const target = cfg.target
  function site(ap) {
    if (cache.has(ap)) return cache.get(ap)
    const good = [], weak = []
    for (let i = 0; i < n; i++) {
      const q = cells[i]
      const d2 = (ap.x - q.x) ** 2 + (ap.y - q.y) ** 2
      if (d2 > rf.backupRadius2) continue
      const db = rf.predict(ap, q)
      if (db >= target) good.push(i)
      else if (db >= target - 5) weak.push(i)
    }
    const s = { ap, good: Uint16Array.from(good), weak: Uint16Array.from(weak), id: cache.size }
    cache.set(ap, s)
    return s
  }
  function change(s, by) {
    for (const i of s.good) hits[i] += by
    for (const i of s.weak) backup[i] += by
  }
  function use(list) {
    hits.fill(0)
    backup.fill(0)
    for (const s of list) change(s, 1)
  }
  const first = initial.map(site)
  const staggered = spread.map(site)
  // Only the original locked positions can bypass the eligibility filters.
  function savedSites() {
    if (!plan.aps.length || plan.aps.length > first.length) return null
    const issues = checkAll(plan)
    for (const [i, a] of plan.aps.entries()) {
      if (cable(plan, a)?.status === 'over') return null
      if (!a.locked && (issues[i].length || plan.rooms.some((r) => distance(a, r) < ppm * 1.5))) return null
    }
    return plan.aps.map(site)
  }
  const saved = savedSites()
  // Budget the number of footprint calculations on unusually dense drawings.
  const stride = Math.max(1, candidates.length / 1400)
  const pool = []
  for (let j = 0; j < candidates.length; j += stride) {
    const s = site(candidates[Math.floor(j)])
    if (s.good.length) pool.push(s)
  }
  const siteCount = cache.size
  const minDist = spacing * 0.65
  const conflicts = new Map()
  function collides(s, t) {
    const a = s.ap, b = t.ap
    if (Math.abs(a.x - b.x) >= minDist || Math.abs(a.y - b.y) >= minDist) return false
    const key = Math.min(s.id, t.id) * siteCount + Math.max(s.id, t.id)
    if (!conflicts.has(key)) conflicts.set(key, tooClose(plan, a, b))
    return conflicts.get(key)
  }
  const ref = new Uint16Array(n)
  const required = new Uint8Array(n)
  const initialLimits = coverageLimits(baseline)
  let limits
  function protect(row) {
    use(row.list)
    ref.set(hits)
    limits = coverageLimits(row)
    // Never compound overlap losses when refining the reference layout.
    limits.minSecondary = Math.max(limits.minSecondary, initialLimits.minSecondary)
    for (let i = 0; i < n; i++) {
      const protectFirst = ref[i] && (cells[i].priority > 1 || row.primary < n * 0.97)
      required[i] = dual ? Math.min(2, ref[i]) : Number(!!protectFirst)
    }
  }
  function measure(list) {
    use(list)
    let primary = 0, secondary = 0, focusCount = 0, lost = 0, deep = 0
    for (let i = 0; i < n; i++) {
      if (hits[i]) primary++
      if (hits[i] >= 2) secondary++
      if (cells[i].priority > 1 && hits[i] >= (dual ? 2 : 1)) focusCount++
      if (hits[i] < required[i]) lost++
      if (ref[i] && !hits[i] && !backup[i]) deep++
    }
    return { count: list.length, list, n, primary, secondary, focusCount, focusTotal: baseline.focusTotal, lost, deep }
  }
  function rejection(row) {
    if (row.lost) return dual ? 'Dual goal' : full.primary >= n * 0.97 ? 'Priority gap' : 'New gap'
    if (row.primary < minimumCoverage(row.count)) return 'Coverage'
    if (row.secondary < limits.minSecondary) return 'Overlap'
    if (row.deep) return 'Weak signal'
    return ''
  }
  function minimumCoverage(count) {
    const freed = Math.max(0, full.count - count)
    return Math.max(Math.min(full.primary, limits.minPrimary), full.primary - Math.floor(n * freed * 0.005))
  }
  // Value of adding a site to the current partial layout. Give precedence
  // to mandatory samples, then new coverage, then a second signal.
  const weights = new Float64Array(n)
  const relief = new Uint8Array(n)
  function marginal(overlap) {
    for (let i = 0; i < n; i++) {
      const k = hits[i]
      const weak = ref[i] && !k && !backup[i]
      relief[i] = weak ? 1 : 0
      weights[i] = (k < required[i] ? 50 : 0) + (weak ? 5 : 0) +
        (k === 0 ? 1 + (cells[i].priority - 1) * 0.1 : k === 1 ? (dual ? 0.7 : overlap) : 0)
    }
  }
  function gain(s) {
    let score = 0
    const { good, weak } = s
    for (let i = 0; i < good.length; i++) score += weights[good[i]]
    for (let i = 0; i < weak.length; i++) score += 5 * relief[weak[i]]
    return score
  }
  // Reposition one free AP at a time. A site across an aisle or room is
  // considered only if it passes the same mount, spacing and cable checks.
  function improve(seed, passes, overlap = 0.02) {
    const list = seed.slice()
    const original = measure(list)
    if (original.secondary === n) return original
    for (let pass = 0; pass < passes; pass++) {
      let changed = false
      for (let index = 0; index < list.length; index++) {
        const j = pass % 2 ? list.length - index - 1 : index
        const old = list[j]
        if (old.ap.locked) continue
        change(old, -1)
        marginal(overlap)
        let best = old, score = gain(old)
        for (const s of pool) {
          if (list.length > 24 && (Math.abs(s.ap.x - old.ap.x) > spacing || Math.abs(s.ap.y - old.ap.y) > spacing)) continue
          const value = gain(s)
          if (value <= score + 1e-7 || list.some((t, k) => k !== j && collides(s, t))) continue
          score = value
          best = s
        }
        list[j] = best
        change(best, 1)
        if (best !== old) changed = true
      }
      if (!changed) break
    }
    return measure(list)
  }
  function drop(list, overlap = 0.02) {
    use(list)
    let cost = Infinity, index = -1
    for (let j = 0; j < list.length; j++) {
      const s = list[j]
      if (s.ap.locked) continue
      // Only the samples reached by this mount can change on removal.
      let value = 0
      for (const i of s.good) {
        if (hits[i] <= required[i]) value += 50
        if (hits[i] === 1) {
          value += 1 + (cells[i].priority - 1) * 0.1
          if (ref[i] && !backup[i]) value += 5
        } else if (hits[i] === 2) value += dual ? 0.7 : overlap
      }
      for (const i of s.weak) if (ref[i] && !hits[i] && backup[i] === 1) value += 5
      if (value < cost) {
        cost = value
        index = j
      }
      if (!cost) break
    }
    return list.filter((_, j) => index !== j)
  }
  // A leaner arrangement may reach a corner the original missed. Try
  // building back up from it so Full Coverage can benefit from that move.
  function extend(row) {
    use(row.list)
    marginal(0.01)
    let best, score = -1
    for (const s of pool) {
      const value = gain(s)
      if (value <= score || row.list.some((t) => collides(s, t))) continue
      score = value
      best = s
    }
    if (!best) return null
    const list = [...row.list, best]
    const improved = improve(list, 1, 0.01)
    return !improved.lost && !improved.deep && improved.primary >= row.primary ? improved : measure(list)
  }
  // If the only deficit is overlap, use any remaining primary coverage
  // allowance to improve it. Test each swap against the same hard limits.
  function restoreOverlap(row) {
    if (dual || row.lost || row.deep || rejection(row) !== 'Overlap') return row
    const floor = minimumCoverage(row.count)
    const list = row.list.slice()
    use(list)
    for (let pass = 0; pass < 2; pass++) {
      let changed = false
      for (let j = 0; j < list.length; j++) {
        const old = list[j]
        if (old.ap.locked) continue
        change(old, -1)
        let primary = 0, secondary = 0, needed = 0
        for (let i = 0; i < n; i++) {
          if (hits[i]) primary++
          if (hits[i] >= 2) secondary++
          if (!hits[i] && required[i]) needed++
        }
        let best = old, bestOverlap = row.secondary, bestCoverage = row.primary
        for (const s of pool) {
          if (Math.abs(s.ap.x - old.ap.x) > spacing || Math.abs(s.ap.y - old.ap.y) > spacing) continue
          let one = primary, two = secondary, missed = needed
          for (const i of s.good) {
            if (!hits[i]) {
              one++
              missed -= required[i]
            } else if (hits[i] === 1) two++
          }
          if (missed || one < floor || two < bestOverlap || (two === bestOverlap && one <= bestCoverage)) continue
          if (list.some((t, k) => k !== j && collides(s, t))) continue
          change(s, 1)
          const deep = old.good.some((i) => ref[i] && !hits[i] && !backup[i]) ||
            old.weak.some((i) => ref[i] && !hits[i] && !backup[i])
          change(s, -1)
          if (deep) continue
          best = s
          bestOverlap = two
          bestCoverage = one
        }
        list[j] = best
        change(best, 1)
        if (old === best) continue
        changed = true
        row = measure(list)
        if (!rejection(row)) return row
      }
      if (!changed) break
    }
    return row
  }
  const quality = (r) => r.primary + (dual ? 0.7 : 0.02) * r.secondary - r.lost * 50 - r.deep * 5
  let full = measure(first)
  protect(full)
  const variants = [improve(first, 3)]
  if (spread.length === first.length && spread !== initial) variants.push(measure(staggered), improve(staggered, 2))
  if (saved?.length === first.length) variants.push(measure(saved))
  for (const option of variants) {
    if (!option.lost && !option.deep && option.primary >= full.primary && option.secondary >= limits.minSecondary &&
        (option.primary > full.primary || option.secondary > full.secondary)) full = option
  }
  protect(full)
  full = measure(full.list)
  const rows = [full]
  let best = full
  let next = full
  const minimum = Math.max(1, pins.length)
  const passes = first.length <= 24 ? 2 : 1
  function smaller(seed) {
    const count = seed.count - 1
    const options = [improve(drop(seed.list), passes)]
    if (!dual && seed.count <= 32 && rejection(options[0]))
      for (const weight of [0.065, 0.15])
        options.push(improve(drop(seed.list, weight), passes, weight))
    if (staggered.length === count) options.push(measure(staggered), improve(staggered, passes))
    const existing = saved?.length === count ? measure(saved) : null
    if (existing && !rejection(existing)) return existing
    if (existing) options.push(existing)
    options.sort((a, b) => Number(!!rejection(a)) - Number(!!rejection(b)) || quality(b) - quality(a))
    return options[0]
  }
  // Keep trying through a pair of misses. A weak intermediate layout
  // can still lead to a better one after repositioning the remaining APs.
  for (let count = first.length - 1; count >= minimum; count--) {
    next = smaller(next)
    rows.push(next)
    if (!rejection(next)) best = next
    if (count <= first.length - 4 && count <= best.count - 2) break
  }
  for (let j = rows.length - 1; j > 0; j--) {
    const lower = rows[j], higher = rows[j - 1]
    if (higher.secondary === n || lower.lost || lower.deep || lower.primary < higher.primary - 0.01 * n) continue
    const plus = extend(lower)
    if (plus && !plus.lost && !plus.deep && plus.secondary >= limits.minSecondary &&
        (!rejection(plus) || rejection(higher)) &&
        (plus.primary > higher.primary || (plus.primary === higher.primary && plus.secondary > higher.secondary))) {
      rows[j - 1] = plus
    }
  }
  full = rows[0]
  protect(full)
  best = full
  // Recheck every option against the final reference, including a saved
  // layout that lies beyond the end of the descending search.
  for (let i = 1; i < rows.length; i++) {
    let row = restoreOverlap(measure(rows[i].list))
    if (saved?.length === row.count) {
      const existing = measure(saved)
      if (!rejection(existing)) row = existing
    }
    row.reason = rejection(row)
    rows[i] = row
    if (!row.reason) best = row
  }
  // Restoring overlap can rescue the last count. Always test below the
  // final recommendation, even when it came from a smaller saved layout.
  if (saved && saved.length < rows.at(-1).count) {
    const existing = measure(saved)
    if (!rejection(existing)) {
      rows.push(existing)
      best = existing
    }
  }
  while (rows.at(-1).count > Math.max(minimum, best.count - 2)) {
    const row = restoreOverlap(smaller(rows.at(-1)))
    row.reason = rejection(row)
    rows.push(row)
    if (!row.reason) best = row
  }
  function mounts(row) {
    if (row.list === saved) return plan.aps
    if (row.list === first) return initial
    if (row.list === staggered) return spread
    const used = new Set(pins.map((a) => a.id))
    let id = 1
    return row.list.map(({ ap }) => {
      if (ap.locked) return ap
      while (used.has(id)) id++
      return { ...ap, id: id++ }
    })
  }
  const standard = mounts(full)
  return {
    standard,
    balanced: best === full ? standard : mounts(best),
    minSecondary: limits.minSecondary,
    counts: rows.reverse().map(({ list, lost, deep, ...row }) => ({ ...row, reason: row.reason || '' })),
  }
}
