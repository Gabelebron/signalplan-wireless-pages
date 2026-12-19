import { mountProfile, trialHeights } from './heights.mjs?v=28'
import { fromFeet, inFeet } from './units.mjs'
import { balanceSpacing } from './balance.mjs?v=28'
import { compareCounts } from './counts.mjs?v=32'
import { scaleEvidence } from './dimensions.mjs?v=36'
import { radio, grid, equipment, editEquipment, optimize, cable, checkAll, survey } from './engine.mjs?v=28'

export function featureSelection(p) {
  const a = p.suggestions
  return {
    useWalls: !p.walls.length && (!!a?.ai || !!a?.enclosed || (a?.walls.length ?? 0) <= 32),
    useRacks: !p.racks.length,
    useRooms: !!a?.rooms?.length && !p.rooms.length,
    useZones: !!a?.zones?.length,
    useOmit: !!a?.omit?.length,
    useBoundary: !!a?.boundary,
    rejected: new Set(),
  }
}

export function nextRoom(rooms, kind, point) {
  let n = 1
  while (rooms.some((r) => r.id === kind + n)) n++
  return { x: point.x, y: point.y, id: kind + n }
}

// Project the review choices without editing the shared floor or undo stack.
export function withFeatures(p, selection = featureSelection(p)) {
  const { suggestions: a, ...plan } = p
  if (!a) return plan
  if (a.spaces?.length) plan.spaces = a.spaces
  const chosen = (key) => (a[key] || []).filter((_, i) => !selection.rejected.has(key + i))
  if (selection.useWalls) plan.walls = [...p.walls, ...chosen('walls')]
  if (selection.useRacks) plan.racks = [...p.racks, ...chosen('racks')]
  if (selection.useZones) plan.zones = [...(p.zones || []), ...chosen('zones')]
  if (selection.useOmit) plan.omit = [...p.omit, ...chosen('omit').map((r) => ({ ...r, mountOnly: true }))]
  if (selection.useBoundary && a.boundary) plan.outline = a.boundary
  if (selection.useRooms) {
    plan.rooms = [...p.rooms]
    for (const q of chosen('rooms')) plan.rooms.push(nextRoom(plan.rooms, q.kind, q))
  }
  return plan
}

export const hasAnalysis = (p) => Boolean(p.analyzedAt || p.suggestions?.ai || Array.isArray(p.review))
export function readyForPreview(p) {
  return !!(p.ppm || scaleEvidence(p)?.canPreview)
}

// Only resume an unfinished analysis. Opening an applied layout must never replace its APs.
export function pendingLayout(p) {
  return !!(p.image && !p.aps.length && hasAnalysis(p) && readyForPreview(p))
}
export function prepareLayout(p, selection, goal) {
  const plan = withFeatures(p, selection)
  if (goal === 'dual' || goal === 'single') plan.cfg = { ...plan.cfg, redundancy: goal }
  if (!plan.ppm) {
    const ev = scaleEvidence(p)
    if (!ev?.canPreview || ((ev.areaEstimate || ev.checked) && plan.outline !== p.suggestions?.boundary)) return null
    plan.ppm = ev.ppm
    plan.source = ev.source
  }
  return plan
}

// Count first signals without building a heat map or evaluating faraway
// radios. Used for both height trials and the finer hardware recheck.
function primaryHits(plan, cells) {
  const rf = radio(plan)
  let count = 0
  for (const q of cells) {
    for (const a of plan.aps) {
      if ((a.x - q.x) ** 2 + (a.y - q.y) ** 2 > rf.radius2) continue
      if (rf.predict(a, q) >= plan.cfg.target) {
        count++
        break
      }
    }
  }
  return count
}

// Compare the same AP locations on the same sampling grid. Only change one
// area's mounting height per trial. No AI, replanning or shared writes here.
export function heightTrials(plan, stats, wires) {
  if (!plan.cfg.heights || !stats) return {}
  const profile = mountProfile(plan)
  const areas = new Set(plan.aps.map((a) => equipment(plan, a, profile).area))
  const results = {}
  for (const area of areas) {
    const levels = trialHeights(profile, area)
    if (levels.length < 2) continue
    results[area] = levels.map((feet) => {
      const same = feet === inFeet(profile[area].height)
      const f = { ...plan, cfg: { ...plan.cfg, heights: { ...plan.cfg.heights, [area]: fromFeet(feet) } } }
      const primary = same ? stats.primary : primaryHits(f, stats.cells)
      const runs = same ? wires : f.aps.map((a) => cable(f, a))
      return { feet, primary, n: stats.n, over: runs.filter((w) => w?.status === 'over').length }
    })
  }
  return results
}
function evaluate(floor, aps, stats) {
  const plan = { ...floor, aps }
  stats ??= survey(plan)
  const wires = aps.map((a) => cable(plan, a))
  return { aps, stats, wires, issues: checkAll(plan), trials: heightTrials(plan, stats, wires) }
}
// A correction belongs to the physical mount, not its display number.
// Recalculate predictions without moving any other AP or mutating the saved floor.
export function editProposal(proposal, index, field, value) {
  const { floor, choices } = proposal
  const mount = floor.aps[index]
  if (!mount) return proposal
  const updated = { ...choices }
  const seen = new Map()
  const fine = grid(floor, 180).cells
  for (const [key, layout] of Object.entries(choices)) {
    if (seen.has(layout)) {
      updated[key] = seen.get(layout)
      continue
    }
    const i = layout.aps.findIndex((a) => a.x === mount.x && a.y === mount.y)
    if (i < 0) continue
    const aps = layout.aps.slice()
    aps[i] = { ...aps[i] }
    if (!editEquipment(aps[i], field, value)) return proposal
    const edited = evaluate(floor, aps)
    // The budget comparison is invalid after a hardware override. Recheck
    // these exact mounts on the finer grid without running the optimizer.
    edited.fine = { checked: primaryHits({ ...floor, aps }, fine), samples: fine.length }
    edited.hardwareEdited = true
    updated[key] = edited
    seen.set(layout, updated[key])
  }
  return selectDensity({ ...proposal, choices: updated, counts: undefined }, proposal.density)
}

export function calculateLayout(plan) {
  if (!plan?.ppm || !radio(plan)) return null
  const sites = []
  const proposed = optimize(plan, sites)
  if (!proposed.aps.length) return null
  const floor = { ...plan, aps: proposed.aps }
  const byMount = new Map()
  const originalStats = survey(floor, 90, byMount)
  if (!originalStats) return null
  const spread = balanceSpacing(floor, originalStats, byMount)
  const { standard, balanced, counts, minSecondary } = compareCounts(plan, sites, floor.aps, spread, originalStats)
  const full = evaluate(floor, standard, standard === floor.aps ? originalStats : undefined)
  const sameLayout = balanced === standard
  const choices = { standard: full, balanced: sameLayout ? full : evaluate(floor, balanced) }
  // A mount may exist in only one proposal. Each proposal keeps its own
  // fine-grid result when an edit invalidates the AP budget comparison.
  for (const choice of new Set(Object.values(choices))) {
    const { checked, samples } = counts.find(row => row.count === choice.aps.length)
    choice.fine = { checked, samples }
  }
  return selectDensity(
    { floor, choices, counts, minSecondary, sameLayout, unwired: proposed.unwired },
    plan.layoutDensity ?? 'balanced',
  )
}

// Both previews come from the same floor. Changing density never requests a
// second analysis, modifies the saved layout, or changes the design settings.
export function selectDensity(proposal, mode) {
  const density = mode === 'standard' && proposal.choices.standard ? 'standard' : 'balanced'
  const { aps, ...metrics } = proposal.choices[density]
  return { ...proposal, ...metrics, density, floor: { ...proposal.floor, aps, layoutDensity: density } }
}
