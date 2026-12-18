import { balanceSpacing } from './balance.mjs?v=15'
import { scaleEvidence } from './dimensions.mjs'
import { radio, optimize, cable, checkAll, survey } from './engine.mjs?v=15'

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

export function readyForPreview(p) {
  return !!(p.ppm || scaleEvidence(p)?.canPreview)
}

export function prepareLayout(p, selection) {
  const plan = withFeatures(p, selection)
  if (!plan.ppm) {
    const ev = scaleEvidence(p)
    if (!ev?.canPreview) return null
    plan.ppm = ev.ppm
    plan.source = ev.source
  }
  return plan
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
  const evaluate = (aps, stats) => {
    const plan = { ...floor, aps }
    return { aps, stats, wires: aps.map((a) => cable(plan, a)), issues: checkAll(plan) }
  }
  const original = evaluate(floor.aps, originalStats)
  const choices = { balanced: original }
  if (balanced !== floor.aps) {
    choices.balanced = evaluate(balanced, survey({ ...floor, aps: balanced }))
    choices.standard = original
  }
  return selectDensity({ floor, choices, unwired: proposed.unwired }, 'balanced')
}

// Both previews come from the same floor. Changing density never requests a
// second analysis, modifies the saved layout, or changes the design settings.
export function selectDensity(proposal, mode) {
  const density = mode === 'standard' && proposal.choices.standard ? 'standard' : 'balanced'
  const { aps, ...metrics } = proposal.choices[density]
  return { ...proposal, ...metrics, density, floor: { ...proposal.floor, aps } }
}
