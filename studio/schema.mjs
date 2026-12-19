import { validHeight, validChoice, readingKeys } from './heights.mjs'
import { validSheetHeights } from './sheet-heights.mjs'
import { validLegend, reviewLegend } from './rack-legend.mjs'
import { validTotal } from './area-scale.mjs'
import { validId } from './maps.mjs'
import { defaults, materials, models, validOutline, distance } from './engine.mjs'
import { checkDesign, notesOK } from './preferences.mjs'
import { parseLength } from './dimensions.mjs'
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
export const limits = {
  power: [0, 30],
  client: [0, 30],
  margin: [0, 30],
  gain: [-10, 25],
  target: [-90, -35],
  height: [1, 40],
  device: [0, 15],
  exponent: [1.5, 5],
  spacing: [3, 80],
  clearance: [0, 12],
  rackClearance: [0, 12],
  rise: [0, 100],
  slack: [0, 100],
  cords: [0, 100],
}
export function validate(p) {
  function assert(ok) {
    if (!ok) throw Error('Invalid SignalPlan file. Open a saved plan or import a PDF or image.')
  }
  assert(
    p?.version === 1 &&
      typeof p.name === 'string' &&
      p.name.length < 300 &&
      range(p.w, 16, 20000) &&
      range(p.h, 16, 20000) &&
      range(p.ppm, 0, 1e6),
  )
  assert(
    (p.demo === true && !p.image) ||
      (typeof p.image === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image)),
  )
  assert(typeof p.source === 'string' && p.source.length < 600)
  assert(typeof p.cfg.model === 'string' && Object.hasOwn(models, p.cfg.model) && checkDesign(p.cfg))
  if (p.instructions !== undefined) assert(notesOK(p.instructions))
  for (const [k, [lo, hi]] of Object.entries(limits))
    assert((k === 'gain' && p.cfg.gain == null) || range(p.cfg[k], lo, hi))
  const point = (q) => q && range(q.x, 0, p.w + 0.01) && range(q.y, 0, p.h + 0.01)
  const rect = (q) => point(q) && range(q.w, 0, p.w) && range(q.h, 0, p.h)
  const barrier = (q) => range(q.loss, 0, 80) && Object.hasOwn(materials, q.material)
  const list = (l, n, test) => assert(Array.isArray(l) && l.length <= n && l.every(test))
  list(p.outline, 1000, point)
  assert(validOutline(p.outline))
  const rack = (q) =>
    rect(q) &&
    barrier(q) &&
    (q.rackHeight === undefined || validChoice(q.rackHeight, true)) &&
    (q.readHeight === undefined || validHeight(q.readHeight, true)) &&
    (q.readLow === undefined || (validHeight(q.readLow, true) && q.readLow < q.readHeight))
  if (p.rackLegend !== undefined) assert(validLegend(p.rackLegend))
  if (p.legendScanned !== undefined) assert(typeof p.legendScanned === 'boolean')
  if (p.sheetHeights !== undefined) assert(validSheetHeights(p.sheetHeights))
  if (p.heightEvidence !== undefined) {
    const h = p.heightEvidence
    assert(
      h &&
        typeof h === 'object' &&
        !Array.isArray(h) &&
        Object.entries(h).every(([k, v]) => readingKeys.includes(k) && validHeight(v, k === 'rack')),
    )
  }
  list(p.racks, 500, rack)
  list(p.omit, 300, rect)
  if (p.zones !== undefined) list(p.zones, 150, rect)
  if (p.projectId !== undefined) assert(validId(p.projectId))
  if (p.mapName !== undefined)
    assert(typeof p.mapName === 'string' && p.mapName.trim().length > 0 && p.mapName.length <= 120)
  const spaces = (items) =>
    list(
      items,
      32,
      (r) =>
        rect(r) &&
        r.x + r.w <= p.w + 0.01 &&
        r.y + r.h <= p.h + 0.01 &&
        ['office', 'warehouse'].includes(r.kind),
    )
  if (p.spaces !== undefined) spaces(p.spaces)
  if (p.suggestions?.spaces !== undefined) spaces(p.suggestions.spaces)
  if (p.cfg.byArea !== undefined) assert(typeof p.cfg.byArea === 'boolean')
  if (p.layoutDensity !== undefined) assert(['balanced', 'standard'].includes(p.layoutDensity))
  if (p.analyzedAt !== undefined)
    assert(Number.isSafeInteger(p.analyzedAt) && range(p.analyzedAt, 1, 8640000000000000))
  if (p.review !== undefined) list(p.review, 8, (t) => typeof t === 'string' && t.length <= 220)
  list(p.walls, 1000, (q) => point(q.a) && point(q.b) && barrier(q))
  list(p.rooms, 100, (q) => point(q) && /^(MDF|IDF)\d+$/.test(q.id) && typeof q.id === 'string')
  list(
    p.aps,
    500,
    (q) =>
      point(q) &&
      Number.isSafeInteger(q.id) &&
      q.id > 0 &&
      (q.area === undefined || ['office', 'warehouse'].includes(q.area)) &&
      (q.model === undefined || (typeof q.model === 'string' && Object.hasOwn(models, q.model))) &&
      (!q.room || p.rooms.some((r) => r.id === q.room)) &&
      (!q.via || (Array.isArray(q.via) && q.via.length <= 500 && q.via.every(point))),
  )
  for (const arr of [p.aps, p.rooms]) assert(new Set(arr.map((q) => q.id)).size === arr.length)
  if (p.scaleHint)
    assert(
      range(p.scaleHint.pxPerPoint, 0.00001, 1e6) && (!p.scaleHint.ratio || range(p.scaleHint.ratio, 1, 1e5)),
    )
  if (p.notice !== undefined) assert(typeof p.notice === 'string' && p.notice.length <= 600)
  if (p.manualBoundary !== undefined) assert(typeof p.manualBoundary === 'boolean')
  for (const key of ['drawingTurns', 'displayTurns'])
    if (p[key] !== undefined) assert([0, 1, 2, 3].includes(p[key]))
  if (p.floorTotal !== undefined) assert(validTotal(p.floorTotal))
  if (p.references)
    list(
      p.references,
      32,
      (r) =>
        point(r.a) &&
        point(r.b) &&
        distance(r.a, r.b) > 0 &&
        (r.lineChecked === undefined || typeof r.lineChecked === 'boolean') &&
        parseLength(r.label) > 0 &&
        (r.assumed === undefined ||
          (r.assumed === true && /^[1-9]\d{3,5} mm$/.test(r.label) && r.origin !== 'PDF')) &&
        ['PDF', 'OCR', 'AI'].includes(r.origin),
    )
  if (p.dimensionLabels) list(p.dimensionLabels, 40, (t) => parseLength(t) > 0)
  if (p.suggestions) {
    if (p.suggestions.zones) list(p.suggestions.zones, 16, rect)
    if (p.suggestions.omit) list(p.suggestions.omit, 16, rect)
    list(p.suggestions.walls, 80, (q) => point(q.a) && point(q.b) && barrier(q))
    list(p.suggestions.racks, 60, rack)
    if (p.suggestions.rooms) list(p.suggestions.rooms, 15, (r) => point(r) && ['MDF', 'IDF'].includes(r.kind))
    if (p.suggestions.outline) list(p.suggestions.outline, 60, point)
    if (p.suggestions.boundary) {
      list(p.suggestions.boundary, 60, point)
      assert(validOutline(p.suggestions.boundary))
    }
  }
  // Recover typed evidence on older shared and imported maps without
  // writing to Firebase on open or changing user-entered values.
  if (!p.rackLegend && p.review && p.analyzedAt && !p.sheetHeights?.multi) {
    const rackLegend = reviewLegend(p.review)
    if (rackLegend.length) p = { ...p, rackLegend }
  }
  // Older team floors and imported copies each carry their own allowance.
  // Adopt the combined five-foot standard once, preserving subsequent edits.
  // Opening a floor never writes a new revision or changes any cable route.
  if (p.cfg.patchAllowanceVersion === undefined) {
    const { cords, patchAllowanceVersion } = defaults
    return { ...p, cfg: { ...p.cfg, cords, patchAllowanceVersion } }
  }
  assert(p.cfg.patchAllowanceVersion === defaults.patchAllowanceVersion)
  return p
}
