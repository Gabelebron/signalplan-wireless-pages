import { area, bounds, validOutline } from './engine.mjs'
import { metrePerFoot } from './units.mjs'

// A stated floor total can calibrate the *matching* building polygon. A room,
// a user-selected Wi-Fi area, and the bounding rectangle are different areas.
export function totalAreaLabel(text) {
  if (typeof text !== 'string' || text.length > 112) return
  const m = text.trim().replace(/\s+/g, ' ').match(
    /^(?:total (?:floor |building |gross floor )?area|(?:gross |overall )floor area|floor area total)\s*[:=–-]?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,3})?\s*(sq\.?\s*(?:ft|feet|m)\.?|sf|ft[²2]|m[²2]|square (?:feet|metres|meters))\.?$/i,
  )
  if (!m) return
  const value = Number(m[1].replaceAll(',', '') + (m[2] || ''))
  const unit = /m/i.test(m[3]) ? 'm²' : 'ft²'
  if (value > 0 && value <= 10000000) return { value, unit }
}

export function validTotal(t) {
  return t && Number.isFinite(t.value) && t.value > 0 && t.value <= 10000000 &&
    ['m²', 'ft²'].includes(t.unit) && ['OCR', 'PDF'].includes(t.origin)
}

export function sheetTotal(lines, origin) {
  const values = lines.map(totalAreaLabel).filter(Boolean)
  if (!values.length || values.some(t => t.value !== values[0].value || t.unit !== values[0].unit)) return
  if (lines.some(s => /\b(?:not to scale|N\.?\s*T\.?\s*S\.?|scale varies|multiple scales|as noted)\b/i.test(s)) ||
      lines.filter(s => /\b(?:floor plan|plan view|plan de planta)\b/i.test(s)).length > 1) return
  return { ...values[0], origin }
}

export const totalText = t => t.value.toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + t.unit

export function areaScale(p) {
  const t = p.floorTotal, a = p.suggestions
  if (!validTotal(t) || p.ppm || p.variableScale || p.manualBoundary || p.planPanel ||
      p.aps?.length || p.references?.length || p.scaleHint?.ratio || p.sheetHeights?.multi ||
      /variable|multiple|unscaled view|not to scale|\bN\.?T\.?S\b/i.test(p.scaleHint?.warning || '') ||
      !a?.ai || !a.boundary?.length || !validOutline(a.boundary)) return null
  const b = bounds(a.boundary), pixels = area(a.boundary)
  if (pixels < p.w * p.h * 0.12 || pixels > p.w * p.h * 0.96 ||
      b.w < p.w * 0.32 || b.h < p.h * 0.32 || pixels < 0.25 * b.w * b.h) return null
  const sqm = t.value * (t.unit === 'ft²' ? metrePerFoot ** 2 : 1)
  const ppm = Math.sqrt(pixels / sqm)
  if (sqm < 15 || Math.max(p.w, p.h) / ppm > 5000 || Math.min(b.w, b.h) / ppm < 2) return null
  return { areaEstimate: true, floorTotal: t, ppm, group: [], refs: [], canPreview: true, auto: false,
    conflict: false, blocked: false, source: 'Area estimate · ' + totalText(t) + ' (' + t.origin + ') · detected perimeter' }
}
