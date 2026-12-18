import { balanceSpacing, coverageLimits } from './balance.mjs?v=19'
import { scaleEvidence } from './dimensions.mjs'
import { radio, distance, editEquipment, optimize, cable, checkAll, survey } from './engine.mjs?v=17'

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
    if (!ev?.canPreview) return null
    plan.ppm = ev.ppm
    plan.source = ev.source
  }
  return plan
}

function evaluate(floor, aps, stats) {
  const plan = { ...floor, aps }
  return { aps, stats: stats ?? survey(plan), wires: aps.map((a) => cable(plan, a)), issues: checkAll(plan) }
}
// A correction belongs to the physical mount, not its display number.
// Recalculate predictions without moving any other AP or mutating the saved floor.
export function editProposal(proposal, index, field, value) {
  const { floor, choices } = proposal
  const mount = floor.aps[index]
  if (!mount) return proposal
  const updated = { ...choices }
  const seen = new Map()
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
    updated[key] = evaluate(floor, aps)
    seen.set(layout, updated[key])
  }
  return selectDensity({ ...proposal, choices: updated }, proposal.density)
}
// Compare the saved positions on the same scale, radio model, obstacles,
// priorities and cable routes as this preview. Do not accept a smaller
// count alone as evidence that a layout still works.
function savedChoice(plan, standard, balanced) {
  const { aps, cfg } = plan
  if (
    !aps.length ||
    cfg.redundancy === 'dual' ||
    aps.length >= standard.aps.length ||
    aps.length > balanced.aps.length
  )
    return
  const saved = evaluate(plan, aps)
  if (
    saved.wires.some((w) => w?.status === 'over') ||
    aps.some(
      (a, i) =>
        !a.locked && (saved.issues[i].length || plan.rooms.some((r) => distance(r, a) < plan.ppm * 1.5)),
    )
  )
    return
  const { minPrimary, minSecondary } = coverageLimits(standard.stats)
  const stats = saved.stats
  if (stats.primary < minPrimary || stats.secondary < minSecondary) return
  if (standard.stats.cells.some((q, i) => q.priority > 1 && q.count && !stats.cells[i].count)) return
  return saved
}

export function calculateLayout(plan) {
  if (!plan?.ppm || !radio(plan)) return null
  const proposed = optimize(plan)
  if (!proposed.aps.length) return null
  const floor = { ...plan, aps: proposed.aps }
  const byMount = new Map()
  const originalStats = survey(floor, 90, byMount)
  if (!originalStats) return null
  const balanced = balanceSpacing(floor, originalStats, byMount)
  const original = evaluate(floor, floor.aps, originalStats)
  const trimmed = balanced === floor.aps ? original : evaluate(floor, balanced)
  const choices = { standard: original, balanced: savedChoice(plan, original, trimmed) ?? trimmed }
  const sameLayout = choices.balanced === original
  return selectDensity(
    { floor, choices, sameLayout, unwired: proposed.unwired },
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
