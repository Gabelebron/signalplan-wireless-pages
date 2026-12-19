import { loadDrawing, turnedCanvas } from './orientation.mjs'

// "Scale: NONE" can mean a missing paper ratio. It is not enough to discard
// a warning. Require an explicit missing-ratio note, one floor, multiple
// independent measurements AND visible dimension lines around that floor.
function missingRatio(p) {
  if (!p.variableScale || p.ppm || p.aps?.length || p.manualBoundary || !p.suggestions?.ai ||
      !p.suggestions.boundary?.length || p.sheetHeights?.multi || p.scaleHint?.ratio ||
      !Array.isArray(p.review)) return false
  const warning = [p.scaleHint?.warning, ...p.review].join(' ')
  if (/variable|multiple|unscaled|not\s+(?:drawn\s+)?to\s+scale|\bN\.?\s*T\.?\s*S\b|incompatib|conflict|different scales|mixed scales|scale(?:s)? (?:vary|varies)|do not scale|schematic|out of scale/i.test(warning)) return false
  return p.review.some(t => /(?:scale|title\s*block|ratio).{0,42}\b(?:none|blank|omitted|not (?:printed|specified|given|shown|provided))\b|\bno (?:printed |drawing |paper )?(?:scale|ratio)\b/i.test(t))
}

function supported(r, { data, width, height }) {
  const {a,b} = r
  const vertical = Math.abs(a.y-b.y) > Math.abs(a.x-b.x)
  function ink(x,y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return false
    const i = (y*width + x)*4
    return data[i+3] > 96 && data[i] + data[i+1] + data[i+2] < 655
  }
  const pad = Math.max(2, Math.ceil(Math.max(width, height) / 800))
  const hits = (along, cross) => vertical ? ink(cross, along) : ink(along, cross)
  const u = vertical ? 'y' : 'x', v = vertical ? 'x' : 'y'
  if (Math.abs(a[v]-b[v]) > 0.035 * Math.abs(a[u]-b[u])) return false
  // A thin rule may be slightly skewed. Do not count a dense hatch or text
  // as a dimension. Look for clear space on both sides of the central rule.
  let line = 0
  for (let i = 1; i < 100; i++) {
    const along = Math.round(a[u] + (b[u]-a[u])*i/100)
    const cross = Math.round(a[v] + (b[v]-a[v])*i/100)
    for (let offset = -pad; offset <= pad; offset++) {
      const c = cross + offset
      if (hits(along,c) && !hits(along,c-pad) && !hits(along,c+pad)) {
        line++
        break
      }
    }
  }
  if (line < 72) return false
  // Extension strokes or ticks at each measured end.
  return [a,b].every(end => {
    const pos = Math.round(end[u]), cross = Math.round(end[v])
    for (let d = -2*pad; d <= 2*pad; d++) {
      for (const sign of [-1,1]) {
        let n = 0
        for (let k = 1; k <= 3*pad; k++)
          if (hits(pos+d,cross+sign*k) || hits(pos+d+1,cross+sign*k)) n++
        if (n >= 2*pad) return true
      }
    }
    return false
  })
}

export function checkRules(p, pixels) {
  if (!missingRatio(p) || pixels.width !== p.w || pixels.height !== p.h) return p
  const references = p.references.map(r => ({ ...r, lineChecked: !!r.assumed && supported(r, pixels) }))
  return { ...p, references }
}

export async function verifyDimensionLines(p) {
  if (!missingRatio(p) || !p.image || Math.max(p.w,p.h) > 4096 ||
      !p.references?.length || p.references.filter(r => r.assumed).length < 6) return p
  const c = turnedCanvas(await loadDrawing(p), 0)
  return checkRules(p, c.getContext('2d').getImageData(0, 0, c.width, c.height))
}

// Called only after the normal two-axis, spread and conflict checks. Require
// dimension rules spanning both floor edges, plus shorter, independent checks.
export function verifiedMissingScale(p, group) {
  if (!missingRatio(p) || group.length < 6 || group.length !== p.references.length) return false
  const checked = group.filter(r => r.lineChecked === true)
  if (checked.length < Math.max(6, group.length * 0.7)) return false
  const outline = p.suggestions.boundary
  return ['x','y'].every(k => {
    const min = Math.min(...outline.map(q => q[k])), max = Math.max(...outline.map(q => q[k]))
    const length = max - min
    const spans = checked.filter(r => Math.abs(r.a[k]-r.b[k]) > 0.998*r.span)
    const full = spans.find(r => Math.abs(Math.min(r.a[k],r.b[k])-min) < 0.04*length &&
      Math.abs(Math.max(r.a[k],r.b[k])-max) < 0.04*length)
    return full && spans.some(r => r.span < 0.86*length && r.span > 0.15*length)
  })
}
