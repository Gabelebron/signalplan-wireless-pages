import { fromFeet, inFeet } from './units.mjs'

// Values in projects are metres. The rectangle's h is always its depth in drawing pixels.
export const readingKeys = ['warehouseMount', 'warehouseCeiling', 'officeMount', 'officeCeiling', 'rack']
export const validHeight = (v, rack = false) =>
  Number.isFinite(v) && v >= fromFeet(rack ? 1 : 4) && v <= fromFeet(130)
export const validChoice = (v, rack = false) => v === 'auto' || v === 'unknown' || validHeight(v, rack)
export function validHeights(h) {
  return (
    !!h &&
    typeof h === 'object' &&
    !Array.isArray(h) &&
    Object.keys(h).every((k) => ['office', 'warehouse', 'rack', 'extra'].includes(k)) &&
    validChoice(h.warehouse) &&
    validChoice(h.office) &&
    validChoice(h.rack, true) &&
    Number.isFinite(h.extra) &&
    h.extra >= 0 &&
    h.extra <= 100
  )
}

export function heightSettings(c) {
  if (c.heights) return { ...c.heights }
  // Preserve a previous custom single-height setting on upgrade. The historical
  // default of 6 m was applied even to drawings with no height evidence.
  const previous = c.height !== 6 && validHeight(c.height) ? c.height : 'auto'
  return { warehouse: previous, office: previous, rack: 'auto', extra: Math.max(0, c.rise - c.height) }
}

// Keep full-sheet notes independent from AI findings on the cropped image.
// A single unscoped rack type, mixed heights or an OCR guess needs review.
export function printedHeight(p, key) {
  if (!readingKeys.includes(key)) return
  const ai = p.heightEvidence?.[key]
  const sheet = p.sheetHeights
  const g = sheet?.groups[key]
  if (!g) return ai
  if (sheet.multi || sheet.source === 'OCR') return ai
  const [m] = g.values
  if (g.values.length !== 1 || (ai && Math.abs(m - ai) >= 0.01)) return
  if (key === 'rack' && !g.typical && g.count < 2 && !ai) return
  return m
}

export function rackTop(p, r) {
  if (r.rackHeight === 'unknown') return null
  if (Number.isFinite(r.rackHeight)) return r.rackHeight
  if (Number.isFinite(r.readHeight)) return r.readHeight
  const fallback = p.cfg.heights?.rack
  if (fallback === 'unknown') return null
  return Number.isFinite(fallback) ? fallback : (printedHeight(p, 'rack') ?? null)
}
export function rackSummary(p) {
  const known = p.racks.map((r) => rackTop(p, r)).filter(Number.isFinite)
  const fallback = rackTop(p, {})
  return {
    known: known.length,
    count: p.racks.length,
    top: known.length ? Math.max(...known) : p.racks.length ? null : fallback,
    low: known.length ? Math.min(...known) : null,
  }
}

// Resolve each area once per RF sampling pass. A ceiling is an upper bound
// for an estimate. An explicit mount is retained and conflicts are flagged.
export function mountProfile(p) {
  const c = p.cfg,
    h = c.heights
  const racks = rackSummary(p)
  function mount(area) {
    const choice = h?.[area]
    const ceiling = printedHeight(p, area + 'Ceiling')
    const printed = printedHeight(p, area + 'Mount')
    const make = (height, source, estimated = false) => ({ height, source, estimated, ceiling, printed })
    if (!h) return make(c.height, 'Saved floor setting')
    if (Number.isFinite(choice)) return make(choice, 'Entered')
    if (choice === 'auto' && printed) return make(printed, 'AP height on plan')
    if (area === 'warehouse' && racks.top) {
      const suggested = Math.min(fromFeet(130), racks.top + fromFeet(3))
      if (ceiling && ceiling < suggested) return make(ceiling, 'Capped at ceiling', true)
      return make(suggested, suggested < racks.top + fromFeet(3) ? 'Check high racks' : 'Rack + 3 ft', true)
    }
    if (ceiling) return make(ceiling, 'Ceiling on plan', true)
    return make(fromFeet(area === 'warehouse' ? 30 : 10), 'Assumed', true)
  }
  const warehouse = mount('warehouse'),
    office = mount('office')
  const warnings = []
  if (p.sheetHeights?.groups.rack?.upright)
    warnings.push('Upright height is the steel frame. Check the top of stored loads before relying on clearance.')
  if (h || p.sheetHeights?.groups.rack) {
    if (racks.top && warehouse.height < racks.top + fromFeet(3) - 1e-6)
      warnings.push(
        warehouse.height <= racks.top
          ? 'The AP is at or below the highest rack. Check aisle clearance.'
          : 'Less than 3 ft above the tallest rack. Check clearance.',
      )
    for (const [name, m] of [
      ['Warehouse', warehouse],
      ['Office', office],
    ]) {
      if (m.ceiling && m.height > m.ceiling + 0.001)
        warnings.push(name + ' AP height exceeds the printed ceiling. Verify both heights.')
      if (m.height <= c.device) warnings.push(name + ' AP is at or below client height. Verify both heights.')
    }
  }
  return { warehouse, office, racks, warnings }
}

export function trialHeights(profile, area) {
  const m = profile[area]
  if (!m.estimated) return []
  const warehouse = area === 'warehouse'
  const middle = inFeet(m.height)
  const cap = m.ceiling ? inFeet(m.ceiling) : 130
  const step = warehouse ? 5 : middle > 10 ? 2 : 1
  // Do not offer comparisons below the rack-based estimate or above a
  // printed ceiling. If the two coincide there is no height range to show.
  const fromRack = warehouse && profile.racks.top
  const low = fromRack ? middle : Math.max(4, middle - 2 * step)
  const high = Math.min(cap, middle + (fromRack ? 2 : 1) * step)
  if (high <= low) return []
  const alternatives =
    fromRack || high === middle
      ? [low, Math.round((low + high) * 2) / 4, high]
      : [Math.max(low, middle - (warehouse ? 5 : 2)), middle, Math.min(cap, middle + (warehouse ? 5 : 2))]
  return [...new Set([middle, ...alternatives.map((v) => Number(v.toFixed(2)))])]
    .filter((v) => v >= low && v <= cap)
    .sort((a, b) => a - b)
}
