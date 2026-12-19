// Turns are clockwise quarter turns in the displayed (top-left origin) image.
// Prefer readable word baselines over the location of a border. Never rotate
// a portrait floor just because its paper is taller than it is wide.
export function wordTurns(items, transform) {
  if (!transform) return null
  const [a, b, c, d] = transform
  const votes = [0, 0, 0, 0]
  for (const item of items) {
    if (!item.transform || item.dir === 'ttb') continue
    const letters = item.str?.match(/\p{L}/gu)?.length || 0
    if (letters < 3) continue
    const [u, v] = item.transform
    const x = a * u + c * v, y = b * u + d * v
    if (Math.hypot(x, y) < 0.1 || Math.min(Math.abs(x), Math.abs(y)) > Math.hypot(x, y) * 0.12) continue
    votes[Math.abs(x) > Math.abs(y) ? (x > 0 ? 0 : 2) : (y < 0 ? 1 : 3)] += Math.min(12, letters)
  }
  const best = Math.max(...votes)
  return best >= 24 && best >= 0.8 * votes.reduce((a, b) => a + b, 0) ? votes.indexOf(best) : null
}

// On scans a title strip has two very long parallel rules close to the edge,
// joined by several separators. A wall, margin line or row of shelving alone
// is insufficient. Strong text evidence above can veto an upright side legend.
export function stripTurns({ data, width: w, height: h }) {
  if (Math.min(w,h) < 300) return 0
  const ink = new Uint8Array(w * h)
  for (let i = 0; i < ink.length; i++) {
    const j = 4 * i
    ink[i] = data[j+3] > 96 && data[j] + data[j+1] + data[j+2] < 660 ? 1 : 0
  }
  const found = new Set()
  for (const vertical of [false,true]) {
    const along = vertical ? h : w, across = vertical ? w : h
    const hit = (u, v) => ink[vertical ? u*w + v : v*w + u]
    for (const reverse of [false,true]) {
      const index = n => reverse ? across - n - 1 : n
      const rules = []
      for (let j = 0; j < 0.2 * across; j++) {
        let count = 0
        for (let i = 0; i < along; i++) count += hit(i, index(j))
        if (count < 0.68 * along) continue
        const last = rules.at(-1)
        if (last && j - last.end <= 3) last.end = j
        else rules.push({ start: j, end: j })
      }
      if (rules.length < 2 || rules[0].start > across * 0.105) continue
      const outer = rules[0].end
      for (const {start: inner} of rules.slice(1)) {
        const gap = inner - outer
        if (gap < 0.032 * across || gap > 0.145 * across) continue
        const dividers = []
        let last = -10, pixels = 0
        for (let i = 0; i < along; i++) {
          let count = 0
          for (let j = outer+1; j < inner; j++) count += hit(i, index(j))
          pixels += count
          if (count < gap * 0.76) continue
          if (i - last > 3) dividers.push(i)
          last = i
        }
        if (dividers.length < 6 || dividers.length > 54 ||
            dividers.at(-1) - dividers[0] < 0.72 * along ||
            pixels < gap * along * 0.025 || pixels > gap * along * 0.32) continue
        const intervals = dividers.slice(1).map((n,i) => n - dividers[i])
        if (Math.max(...intervals) < 2.3 * Math.min(...intervals)) continue
        found.add(vertical ? (reverse ? 1 : 3) : (reverse ? 0 : 2))
      }
    }
  }
  return found.size === 1 ? [...found][0] : 0
}

export function detectTurns(canvas, items = [], viewport) {
  const words = wordTurns(items, viewport?.transform)
  if (words !== null) return words
  // Retain full resolution for one-pixel lines and skewed scans.
  return stripTurns(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
}

export function turnedCanvas(image, turns) {
  const out = document.createElement('canvas')
  out.width = turns % 2 ? image.height : image.width
  out.height = turns % 2 ? image.width : image.height
  const ctx = out.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.translate(turns === 1 || turns === 2 ? out.width : 0, turns >= 2 ? out.height : 0)
  ctx.rotate(turns * Math.PI / 2)
  ctx.drawImage(image, 0, 0)
  return out
}

// Keep positions in the same coordinate system as the bitmap, including
// suggestions that have not been applied and intermediate cable bends.
export function turnGeometry(plan, turns) {
  let out = plan
  for (let i = 0; i < turns; i++) {
    const {w, h} = out
    const point = q => ({ ...q, x: h - q.y, y: q.x })
    const segment = r => ({ ...r, a: point(r.a), b: point(r.b) })
    const rect = r => ({ ...r, x: Math.max(0, h - r.y - r.h), y: r.x, w: r.h, h: r.w })
    function features(obj) {
      const copy = { ...obj }
      for (const key of ['outline','boundary','rooms']) if (obj[key]) copy[key] = obj[key].map(point)
      for (const key of ['racks','zones','omit','spaces']) if (obj[key]) copy[key] = obj[key].map(rect)
      for (const key of ['walls','references']) if (obj[key]) copy[key] = obj[key].map(segment)
      return copy
    }
    const next = { ...features(out), w: h, h: w }
    if (out.suggestions) next.suggestions = features(out.suggestions)
    next.aps = out.aps.map(ap => ({ ...point(ap), ...(ap.via ? { via: ap.via.map(point) } : {}) }))
    out = next
  }
  return out
}

export async function loadDrawing(plan) {
  const img = new Image()
  img.src = plan.image
  await img.decode()
  return img
}

export async function turnPlan(plan, turns, image) {
  if (!turns) return { ...plan, drawingTurns: plan.drawingTurns || 0 }
  const canvas = turnedCanvas(image || await loadDrawing(plan), turns)
  const next = turnGeometry(plan, turns)
  // Use lossless rotations where practical to keep fine dimension marks legible.
  next.image = canvas.toDataURL('image/png')
  if (next.image.length > 10000000) next.image = canvas.toDataURL('image/jpeg', 0.96)
  if (!next.image.startsWith('data:image/')) throw Error('This drawing is too large to rotate on this device.')
  next.drawingTurns = ((plan.drawingTurns || 0) + turns) % 4
  return next
}

// Team drawings are immutable. Write geometry in the original frame so even
// older clients will see aligned pins. A fresh copy already has rotated pixels.
export function teamFrame(plan, revision) {
  const turns = revision ? plan.drawingTurns || 0 : 0
  const stored = turnGeometry(plan, (4 - turns) % 4)
  const { drawingTurns, ...body } = stored
  if (drawingTurns !== undefined) body.displayTurns = turns
  return body
}
export async function displayFrame(plan) {
  const { displayTurns, ...base } = plan
  if (displayTurns === undefined || !base.image) return base
  if (![0,1,2,3].includes(displayTurns)) throw Error('Invalid saved drawing orientation.')
  return turnPlan(base, displayTurns)
}

// Opening a design that is already in use must never reposition the drawing.
export async function orientUnfinished(plan) {
  if (!plan.image || plan.drawingTurns !== undefined || plan.ppm || plan.aps.length ||
      plan.manualBoundary || plan.planPanel || plan.walls.length || plan.racks.length ||
      plan.zones?.length || plan.omit.length || Math.max(plan.w, plan.h) > 4096) return plan
  const image = await loadDrawing(plan)
  const turns = detectTurns(turnedCanvas(image, 0))
  return turnPlan(plan, turns, image)
}
