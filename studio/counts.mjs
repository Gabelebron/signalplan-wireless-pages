import { radio, grid, prioritySamples, tooClose, checkAll, distance, cable } from './engine.mjs?v=28'
import { coverageLimits } from './balance.mjs?v=28'
import { gapSites } from './gap-sites.mjs?v=31'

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
    if (!plan.aps.length || plan.aps.length > 160) return null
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
  const minDist = spacing * 0.65
  const conflicts = new Map()
  function collides(s, t) {
    const a = s.ap, b = t.ap
    if (Math.abs(a.x - b.x) >= minDist || Math.abs(a.y - b.y) >= minDist) return false
    // The recovery pass can register more sites after this cache is in use.
    const key = Math.min(s.id, t.id) * 65536 + Math.max(s.id, t.id)
    if (!conflicts.has(key)) conflicts.set(key, tooClose(plan, a, b))
    return conflicts.get(key)
  }
  const ref = new Uint16Array(n)
  const required = new Uint8Array(n)
  const initialLimits = coverageLimits(baseline)
  const goal = Math.ceil(0.97 * n)
  // An independent, offset grid catches aisles that fall between heat-map
  // samples. Cache qualifying indices only for mounts actually tried.
  const fine = prioritySamples(plan, grid(plan, 180)).cells
  const fineGoal = Math.ceil(0.97 * fine.length)
  const fineHits = new Uint16Array(fine.length)
  function validateGrid(list) {
    fineHits.fill(0)
    let count = 0
    for (const s of list) {
      if (!s.fine) {
        const good = []
        for (let i = 0; i < fine.length; i++) {
          const q = fine[i]
          if ((s.ap.x - q.x) ** 2 + (s.ap.y - q.y) ** 2 <= rf.radius2 &&
              rf.predict(s.ap, q) >= target) good.push(i)
        }
        s.fine = Uint16Array.from(good)
      }
      for (const i of s.fine) if (!fineHits[i]++) count++
    }
    return count
  }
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
    const checked = validateGrid(list)
    return { count: list.length, list, n, primary, secondary, checked, samples: fine.length,
      focusCount, focusTotal: baseline.focusTotal, lost, deep }
  }
  function rejection(row) {
    if (row.lost) return dual ? 'Dual goal' : full.primary >= n * 0.97 ? 'Priority gap' : 'New gap'
    if (row.primary < minimumCoverage(row.count)) return 'Coverage'
    if (row.checked < Math.min(full.checked, fineGoal)) return 'Fine grid'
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
  function drop(list, overlap = 0.02, rank = 0) {
    use(list)
    const costs = []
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
      costs.push({ j, value })
    }
    const index = costs.sort((a, b) => a.value - b.value)[rank]?.j
    if (index === undefined) return list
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
  // Shortlist moves using uncovered samples. Trial scores always use both
  // complete grids, even when the shortlist uses a subset of the gaps.
  function rankMoves(row, margin = false) {
    use(row.list)
    validateGrid(row.list)
    const missing = fine.filter((_, i) => !fineHits[i])
    const step = Math.ceil(missing.length / 420) || 1
    const probes = missing.filter((_, i) => i % step === 0)
    const ranked = []
    for (const s of pool) {
      let gain = 0
      if (row.primary < goal) for (const i of s.good) if (!hits[i]) gain++
      if ((margin || row.checked < fineGoal) && s.fine && step === 1) {
        let extra = 0
        for (const i of s.fine) if (!fineHits[i]) extra++
        gain += extra * n / fine.length
      } else if (margin || row.checked < fineGoal) {
        for (const q of probes) {
          if ((s.ap.x - q.x) ** 2 + (s.ap.y - q.y) ** 2 <= rf.radius2 &&
              rf.predict(s.ap, q) >= target) gain += step * n / fine.length
        }
      }
      if (!gain) continue
      const blocking = row.list.filter(t => collides(s, t))
      if (blocking.length <= 1 && !blocking[0]?.ap.locked) ranked.push({ s, gain, old: blocking[0] })
    }
    return ranked.sort((a, b) => b.gain - a.gain)
  }
  // On a narrow miss, try moving one mount without changing the budget.
  function refine(row) {
    if (dual || row.count > 64 || row.lost || row.deep ||
        row.primary < minimumCoverage(row.count) || row.checked >= fineGoal ||
        row.checked < fineGoal - fine.length * 0.015) return row
    const floor = minimumCoverage(row.count)
    let best = row
    for (const { s, old } of rankMoves(row).slice(0, 60)) {
      for (const t of old ? [old] : row.list) {
        if (t.ap.locked || distance(t.ap, s.ap) > spacing) continue
        const trial = measure(row.list.map(v => v === t ? s : v))
        if (trial.lost || trial.deep || trial.primary < floor || trial.secondary < limits.minSecondary) continue
        if (trial.checked > best.checked) best = trial
      }
    }
    return best
  }
  // For borderline passing layouts, spend available map margin on actual
  // fine-grid gaps. Never change a saved layout or loosen the guardrails.
  function strengthen(row) {
    if (row.list === saved || dual || row.checked >= fine.length * 0.98 || row.checked < fineGoal ||
        row.primary < goal || row.count > 64) return row
    const floor = Math.max(minimumCoverage(row.count), row.primary - Math.floor(0.005 * n))
    const overlap = Math.max(limits.minSecondary, row.secondary - Math.floor(0.035 * n))
    validateGrid(row.list)
    const protectedFine = []
    for (let i = 0; i < fine.length; i++) if (fine[i].priority > 1 && fineHits[i]) protectedFine.push(i)
    for (let pass = 0; pass < 3; pass++) {
      let best = row
      const moves = rankMoves(row, true)
      const seen = new Map()
      for (const { s, old } of moves) {
        if ((seen.get(old) || 0) >= 16) continue
        seen.set(old, (seen.get(old) || 0) + 1)
        for (const t of old ? [old] : row.list) {
          if (t.ap.locked || distance(t.ap, s.ap) > spacing) continue
          const trial = measure(row.list.map(v => v === t ? s : v))
          if (trial.lost || trial.deep || trial.primary < floor || trial.secondary < overlap ||
              protectedFine.some(i => !fineHits[i])) continue
          if (trial.checked > best.checked ||
              (trial.checked === best.checked && trial.secondary > best.secondary && trial.primary >= best.primary))
            best = trial
        }
      }
      if (best === row) break
      row = best
    }
    // Recover overlap locally where the stronger coverage allows it.
    for (let j = 0; j < row.count; j++) {
      const old = row.list[j]
      if (old.ap.locked) continue
      use(row.list)
      change(old, -1)
      marginal(0.25)
      let best = row
      const choices = pool.filter(s => distance(s.ap, old.ap) < spacing * 0.5)
        .map(s => ({ s, score: gain(s) })).sort((a, b) => b.score - a.score)
      for (const { s } of choices.slice(0, 5)) {
        if (row.list.some((v, k) => j !== k && collides(s, v))) continue
        const trial = measure(row.list.map(v => v === old ? s : v))
        if (trial.lost || trial.deep || trial.primary < row.primary || trial.checked < row.checked ||
            trial.secondary <= best.secondary || protectedFine.some(i => !fineHits[i])) continue
        best = trial
      }
      row = best
    }
    return row
  }
  function recover(row) {
    if (row.primary >= goal && row.checked >= fineGoal) return row
    protect(row)
    validateGrid(row.list)
    const gaps = cells.filter((_, i) => !hits[i]).concat(fine.filter((_, i) => !fineHits[i]))
    const extra = gapSites(plan, baseline.frame, rf, gaps, pins).map(site)
    pool.push(...extra)
    // A local change can rescue a larger hole even when it shifts one
    // non-priority edge sample. Preserve dual, priority and weak-signal rules.
    if (!dual) for (let i = 0; i < n; i++) if (cells[i].priority === 1) required[i] = 0
    for (let pass = 0; pass < 16 && (row.primary < goal || row.checked < fineGoal); pass++) {
      const ranked = rankMoves(row)
      let chosen, high = 0
      const deficit = r => Math.max(0, goal - r.primary) + Math.max(0, fineGoal - r.checked) * n / (fine.length || 1)
      const tryList = list => {
        const trial = measure(list)
        if (trial.lost || trial.deep || trial.secondary < limits.minSecondary ||
            trial.primary < Math.min(row.primary, goal) || trial.checked < Math.min(row.checked, fineGoal)) return
        const value = deficit(row) - deficit(trial)
        if (value > high || (value === high && chosen && trial.secondary > chosen.secondary)) {
          chosen = trial
          high = value
        }
      }
      // Prefer moving a blocker or reusing a redundant AP to buying one.
      const free = drop(row.list)
      for (const { s, old } of ranked.slice(0, 32)) {
        if (old) tryList(row.list.map(t => t === old ? s : t))
        else if (free.length < row.count) tryList([...free, s])
      }
      if (!chosen && row.count < 160) {
        for (const { s } of ranked.filter(t => !t.old).slice(0, 8)) tryList([...row.list, s])
      }
      if (!chosen) break
      row = chosen
    }
    return row
  }
  let full = measure(first)
  protect(full)
  const variants = [improve(first, 3)]
  if (spread.length === first.length && spread !== initial) variants.push(measure(staggered), improve(staggered, 2))
  if (saved?.length === first.length) variants.push(measure(saved))
  for (const option of variants) {
    if (!option.lost && !option.deep && option.primary >= full.primary && option.secondary >= limits.minSecondary &&
        option.checked >= Math.min(fineGoal, full.checked) &&
        (option.primary > full.primary || option.secondary > full.secondary)) full = option
  }
  full = recover(full)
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
    if (!dual && seed.count <= 64 && rejection(options[0])) {
      for (const [rank, weight] of [[1, 0.06], [2, 0.1], [0, 0.15], [3, 0.03]]) {
        const trial = drop(seed.list, weight, rank)
        if (trial.length !== count) continue
        const row = improve(trial, passes, weight)
        options.push(row)
        if (!rejection(row)) break
      }
    }
    if (staggered.length === count) options.push(measure(staggered), improve(staggered, passes))
    const existing = saved?.length === count ? measure(saved) : null
    if (existing && !rejection(existing)) return existing
    if (existing) options.push(existing)
    options.sort((a, b) => Number(!!rejection(a)) - Number(!!rejection(b)) || quality(b) - quality(a))
    if (rejection(options[0]) === 'Fine grid') return refine(options[0])
    return options[0]
  }
  // Keep trying through a pair of misses. A weak intermediate layout
  // can still lead to a better one after repositioning the remaining APs.
  for (let count = full.count - 1; count >= minimum; count--) {
    next = smaller(next)
    rows.push(next)
    if (!rejection(next)) best = next
    if (count <= full.count - 4 && count <= best.count - 2) break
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
  // A more expensive reference must not invalidate a passing lean layout
  // just by adding a few isolated samples or ratcheting up overlap.
  const references = [full, ...rows.filter(r => !rejection(r) && r.count >= best.count &&
    r.primary >= full.primary && r.checked >= Math.min(full.checked, fineGoal))]
  references.sort((a, b) => b.primary - a.primary || b.secondary - a.secondary || b.checked - a.checked)
  for (const option of references) {
    full = option
    protect(option)
    if (!rejection(measure(best.list))) break
  }
  rows.splice(0, rows.findIndex(r => r.count === full.count) + 1, full)
  const index = rows.findIndex(r => r.count === best.count)
  if (index > 0 && rejection(measure(rows[index].list))) rows[index] = best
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
  const stronger = strengthen(best)
  if (stronger !== best) {
    const i = rows.indexOf(best)
    rows[i] = best = stronger
    if (i === 0) {
      full = stronger
      protect(full)
    }
    // A change in the reference geometry calls for another check below it.
    for (let j = i + 1; j < rows.length; j++) {
      let row = measure(rows[j].list)
      if (j === i + 1 && rejection(row)) {
        const alternate = restoreOverlap(smaller(stronger))
        if (!rejection(alternate) || quality(alternate) > quality(row)) row = alternate
      }
      row.reason = rejection(row)
      rows[j] = row
      if (!row.reason) best = row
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
