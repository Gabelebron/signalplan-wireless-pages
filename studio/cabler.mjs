import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from './vendor/pdf-lib.mjs'
import { models, countModel } from './takeoff.mjs'
import { drawing } from './sample.mjs'
import { hazlocColor, markerColors } from './markers.mjs'
import { colors as wireColors } from './map.mjs'
import { editions, summarize, verifyGuide, routesFor, handoffPages, recordRows, cablingSheets } from './vendor-guide.mjs'

const color = hex => rgb(...hex.match(/[\da-f]{2}/gi).map(v => parseInt(v, 16) / 255))
const ink = color('#052e53'), teal = color('#006f76'), muted = color('#415e74')
const paper = color('#ffffff'), pale = color('#eff5f9'), rule = color('#c6d7e0')
const red = color('#b11c2e'), green = color('#087349')
const colors = { 'AP-635': color('#215de2'), 'AP-634': color('#7331aa'), 'AP-565EX': color(hazlocColor) }
const width = 1224, height = 792, margin = 32, perSide = 18

async function background(doc, d) {
  if (/^data:image\/jpeg;/.test(d.image)) return doc.embedJpg(d.image)
  if (/^data:image\/png;/.test(d.image)) return doc.embedPng(d.image)
  if (!d.demo && !d.image) throw new Error('Wait for the floor plan to load before exporting.')
  const image = new Image()
  image.src = d.demo
    ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1160" height="744">' + drawing() + '</svg>')
    : d.image
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = d.w
  canvas.height = d.h
  canvas.getContext('2d').drawImage(image, 0, 0, d.w, d.h)
  return doc.embedPng(canvas.toDataURL('image/png'))
}

// Separate closely spaced tags. A leader always points back to the true anchor.
export function positionTags(items, box) {
  const placed = []
  const bound = (n, min, max) => Math.max(min, Math.min(max, n))
  for (const item of items) {
    let best, lowest = Infinity
    for (let ring = 0; ring <= 12; ring++) {
      const n = Math.max(1, ring * 8)
      for (let j = 0; j < n; j++) {
        const angle = j * 2 * Math.PI / n
        const x = bound(item.ax + ring * 10 * Math.cos(angle), box.left + item.rx, box.right - item.rx)
        const y = bound(item.ay + ring * 10 * Math.sin(angle), box.bottom + item.ry, box.top - item.ry)
        const overlaps = placed.some(t => Math.abs(t.x - x) < t.rx + item.rx + 2 &&
          Math.abs(t.y - y) < t.ry + item.ry + 2)
        const cost = (overlaps ? 10000 : 0) + Math.hypot(x - item.ax, y - item.ay)
        if (cost < lowest) {
          best = { ...item, x, y }
          lowest = cost
        }
      }
      if (lowest < 10000) break
    }
    placed.push(best)
  }
  return placed
}

async function renderOverlay(svg) {
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth || img.width
  canvas.height = img.naturalHeight || img.height
  if (!canvas.width || !canvas.height) throw Error('Could not render the cabling view.')
  try {
    canvas.getContext('2d').drawImage(img, 0, 0)
    return canvas.toDataURL('image/png')
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function cablerPdf(d, logoBytes, fieldSheet = false, rasterize = renderOverlay) {
  const doc = await PDFDocument.create()
  doc.setTitle('Cabling plan | ' + d.title)
  doc.setCreator('SignalPlan')
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const map = await background(doc, d)
  if (logoBytes === undefined && typeof window !== 'undefined') {
    const response = await fetch(new URL('../avantor-logo.png', import.meta.url))
    if (response.ok) logoBytes = await response.arrayBuffer()
  }
  const logo = logoBytes && await doc.embedPng(logoBytes)
  const sheets = fieldSheet ? 1 : 1 + Math.ceil(d.rows.length / (2 * perSide))
  const history = !!d.sourceNote
  const sizes = models.map(m => [m, countModel(d.rows, m)]).filter(([, n]) => n)
  const haz = sizes.some(([m]) => m === 'AP-565EX')
  let page, W, H
  const rect = (x, y, w, h, fill, edge) => page.drawRectangle({
    x, y, width: w, height: h, color: fill, borderColor: edge, borderWidth: edge ? 0.8 : 0,
  })
  const line = (x, y, x2, y2, stroke = rule, thickness = 1) => page.drawLine({
    start: { x, y }, end: { x: x2, y: y2 }, color: stroke, thickness,
  })
  function text(value, x, y, size = 11, fill = ink, heavy = false, align = 'left', max = W - x - margin) {
    const font = heavy ? bold : regular
    const str = String(value).replace(/\s+/g, ' ').replace(/[^\x20-\x7e\xa0-\xff–—’‘“”•…]/gu, '?')
    const measured = font.widthOfTextAtSize(str, size)
    if (align === 'left' && measured > max) size *= max / measured
    const offset = align === 'right' ? measured : align === 'center' ? measured / 2 : 0
    page.drawText(str, { x: x - offset, y, size, font, color: fill })
  }
  async function start(name, number, portrait = false) {
    W = portrait ? height : width
    H = portrait ? width : height
    page = doc.addPage([W, H])
    if (logo) page.drawImage(logo, { x: margin, y: H - 54, width: 118, height: 118 * logo.height / logo.width })
    else text('SignalPlan', margin, H - 46, 20, teal, true)
    line(169, H - 56, 169, H - 20)
    text(name.toUpperCase(), 186, H - 30, 11, teal, true)
    await printLabel(doc, page, bold, d.title, 186, H - 54, 20, W - 390, true, ink)
    text(d.date, W - margin, H - 31, 12, muted, false, 'right')
    text(fieldSheet ? 'MAP  ' + fieldSheet : 'SHEET  ' + number + '  /  ' + sheets, W - margin, H - 53, 13, ink, true, 'right')
    rect(margin, H - 70, W - margin * 2, 3, teal)
    line(margin, 48, W - margin, 48)
    text(history ? 'HISTORICAL SURVEY' : 'PLANNING ESTIMATE', margin, 28, 10, teal, true)
    text(d.sourceNote || 'Confirm scale, mounting locations, cable paths and closet assignments on site before installation.',
      165, 28, 10.5, muted, false, 'left', W - 330)
    text('DO NOT SCALE', W - margin, 28, 10, ink, true, 'right')
  }
  function marker(m, x, y, r) {
    const style = { x, y, color: colors[m], borderColor: paper, borderWidth: 1.8 }
    if (m === 'AP-565EX') {
      const path = Array.from({ length: 6 }, (_, i) => {
        const a = i * Math.PI / 3
        return (i ? ' L' : 'M') + (r * 1.1 * Math.cos(a)) + ' ' + (r * 1.1 * Math.sin(a))
      }).join('')
      page.drawSvgPath(path + ' Z', style)
    } else page.drawCircle({ ...style, size: r })
  }

  // One embedded drawing per floor, shared by its plan and route pages.
  function drawMap(x0, y0, scale) {
    page.drawImage(map, { x: x0, y: y0 - d.h * scale, width: d.w * scale, height: d.h * scale })
    if (!d.demo) return
    for (const rack of d.racks) {
      rect(x0 + rack.x * scale, y0 - (rack.y + rack.h) * scale,
        rack.w * scale, rack.h * scale, color('#d8e6eb'), muted)
    }
    for (const { a, b } of d.walls) {
      line(x0 + a.x * scale, y0 - a.y * scale, x0 + b.x * scale, y0 - b.y * scale, muted, 3)
    }
  }
  await start('Cabling  /  Access point locations', 1, d.h > d.w * 1.1)
  text(d.rows.length + (d.rows.length === 1 ? ' AP' : ' APs'), margin, H - 98, 17, ink, true)
  let next = 140
  for (const [m, n] of sizes) {
    marker(m, next, H - 93, 8)
    text(m + (m === 'AP-565EX' ? ' HazLoc' : '') + '   × ' + n, next + 15, H - 97, 12, ink, true)
    next += 142
  }
  if (d.rooms.length) text([...new Set(d.rooms.map(r => r.label.split(' ')[0]))].join(' / ') + '  ·  Equipment rooms',
    W - margin, H - 97, 11, muted, true, 'right')
  const box = { left: margin, right: W - margin, top: H - 112, bottom: 84 }
  rect(box.left, box.bottom, box.right - box.left, box.top - box.bottom, paper, rule)
  const r = d.rows.length > 120 ? 8 : d.rows.length > 65 ? 10 : 12
  const scale = Math.min((box.right - box.left - 2 * r - 4) / d.w, (box.top - box.bottom - 2 * r - 4) / d.h)
  const x0 = (W - d.w * scale) / 2, y0 = (box.top + box.bottom + d.h * scale) / 2
  drawMap(x0, y0, scale)
  const tags = positionTags([...d.rows, ...d.rooms].map(q => ({
    ax: x0 + q.x * scale, ay: y0 - q.y * scale, q,
    rx: q.label ? Math.max(27, bold.widthOfTextAtSize(q.label, 10) / 2 + 5) : r, ry: q.label ? 10 : r,
  })), box)
  for (const { ax, ay, x, y } of tags) {
    if (Math.hypot(x - ax, y - ay) < r) continue
    line(x, y, ax, ay, paper, 3.5)
    line(x, y, ax, ay, ink, 1.3)
    page.drawCircle({ x: ax, y: ay, size: 2.7, color: ink, borderColor: paper, borderWidth: 1 })
  }
  for (const { x, y, q, rx, ry } of tags) {
    if (q.label) {
      rect(x - rx, y - ry, rx * 2, ry * 2, ink, paper)
      text(q.label, x, y - 3.5, 10, paper, true, 'center')
    } else {
      marker(q.model, x, y, r)
      const label = q.id.slice(3)
      const fontSize = Math.min(r, 3.1 * r / label.length)
      text(label, x, y - fontSize * 0.34, fontSize, paper, true, 'center')
    }
  }
  text(fieldSheet ? 'Match each pin to the AP ID on the installation record. Record the actual port and MAC address.'
    : 'Use the pin number to find the AP and closet on the next sheet. Label both ends with the AP ID.',
    margin, 62, 11, ink, true, 'left', W - (haz ? 405 : 70))
  if (haz) text('Confirm hazardous-area requirements before work.', W - margin, 62, 11, colors['AP-565EX'], true, 'right')
  if (fieldSheet) {
    const all = cablingSheets(d)
    if (all.length) {
      const overlay = await doc.embedPng(await rasterize(d.cabling.svg))
      for (const sheet of all) {
        await start('Cabling  /  All paths' + sheet.part, 1)
        drawCabling(page, d, sheet, map, overlay, { rect, text, line })
      }
    }
    for (const sheet of routesFor(d)) {
      await start('Suggested cable routes  /  ' + sheet.name, 1)
      drawRoutes(page, d, sheet, { rect, text, line, drawMap })
    }
    return doc.save()
  }

  const over = d.rows.filter(q => q.status === 'over').length
  const unchecked = d.rows.filter(q => q.status === 'unchecked').length
  const totals = new Map()
  for (const q of d.rows) totals.set(q.room, (totals.get(q.room) || 0) + 1)
  const summary = [...totals].map(([name, n]) => name + ' / ' + n + (n === 1 ? ' AP' : ' APs')).join('    |    ')
  const fields = history
    ? [['AP ID', 12], ['Model', 112], ['Closet', 244], ['Survey ft', 457]]
    : [['AP ID', 9], ['Model', 75], ['Closet', 158], ['Ht ft', 226], ['Link ft', 274], ['Ch ft', 334], ['Path', 400], ['Length', 488]]
  const tableWidth = (width - margin * 2 - 24) / 2
  for (let i = 0; i < d.rows.length; i += 2 * perSide) {
    await start('Cabling  /  Drop schedule', 2 + i / (2 * perSide))
    text(totals.size > 5 ? d.rows.length + ' APs across ' + totals.size + ' closet groups' : summary,
      margin, 690, 14, ink, true, 'left', 750)
    if (history) {
      text(d.rows.reduce((sum, q) => sum + q.total, 0).toLocaleString('en-US') + ' ft   /   Survey estimate',
        W - margin, 690, 14, teal, true, 'right')
    } else {
      text(over + ' over limit     /     ' + unchecked + ' unchecked', W - margin, 690, 14,
        over ? red : unchecked ? muted : green, true, 'right')
    }
    const chunk = d.rows.slice(i, i + 2 * perSide)
    const middle = chunk.length <= 10 ? chunk.length : Math.ceil(chunk.length / 2)
    for (const [side, entries] of [chunk.slice(0, middle), chunk.slice(middle)].entries()) {
      if (!entries.length) continue
      const x = margin + side * (tableWidth + 24)
      rect(x, 646, tableWidth, 29, ink)
      for (const [title, dx] of fields) text(title, x + dx, 656, 11, paper, true)
      entries.forEach((q, j) => {
        const y = 646 - (j + 1) * 28
        rect(x, y, tableWidth, 28, j % 2 ? pale : paper)
        rect(x, y + 4, 3, 20, colors[q.model])
        const values = history ? [q.id, q.model, q.room, q.total] : [
          q.id, q.model, q.room, q.height + (q.estimated ? '*' : ''), q.link ?? '—', q.total ?? '—',
          q.method + (q.crossing ? ' +' : ''), { ok: 'In', over: 'Over', unchecked: 'Pending' }[q.status],
        ]
        values.forEach((v, k) => {
          const dx = fields[k][1]
          const fill = k === 7 ? ({ over: red, ok: green }[q.status] || muted) : k === 1 ? colors[q.model] : ink
          text(v, x + dx, y + 9, history ? 12 : 11, fill, k < 2 || k === 7, 'left',
            (fields[k + 1]?.[1] ?? tableWidth) - dx - 6)
        })
      })
      line(x, 646 - entries.length * 28, x + tableWidth, 646 - entries.length * 28)
    }
    if (history) {
      text('The survey does not specify whether the lengths include patch cords or service loops. Verify routes and measure before pulling cable.', margin, 110, 12, ink, true)
      text(d.review, margin, 84, 12, muted)
      text('Confirm closet locations, ceiling supports, mounting heights and hazardous-area requirements with the site lead.', margin, 62, 11, muted)
    } else {
      text(unchecked ? 'Cable lengths pending. ' + (!d.scale ? 'Confirm the drawing scale. ' : '') +
        (!d.rooms.length ? 'Mark the equipment rooms on the plan. ' : '') + 'Export again before issuing for cabling.'
        : 'Lengths in feet. Link includes rise, drop and ' + d.slack + ' ft of slack. Channel (Ch) adds ' + d.cords + ' ft of patch cords. Check both limits before pulling cable.',
      margin, 110, 12, ink, true)
      text('Link limit 295.3 ft (90 m). Channel limit ' + d.limit + ' ft. Length checks use unrounded values. Ht is the AP mounting height above the floor. * Estimated height.',
        margin, 84, 11, muted)
      text('Auto paths are estimates. Traced paths follow the drawn route. A + marks a wall or rack crossing for field review. Resolve over-limit runs before installation.',
        margin, 62, 11, muted)
    }
  }
  return doc.save()
}

// Keep the drawing and SVG in the same coordinate space. The legend remains
// searchable PDF text and continues alongside the entire map on large jobs.
function drawCabling(page, d, sheet, map, overlay, { rect, text, line }) {
  const { x, y, unit, width:w, height:h } = d.cabling
  const left = margin, bottom = 111, top = bottom + h, right = left + w
  const sx = right + 18, sw = width - margin - sx
  const pass = color(wireColors.ok), fail = color(wireColors.over)
  const size = d.rows.length
  const over = d.rows.filter(q => q.status === 'over').length
  const pending = d.rows.filter(q => q.status === 'unchecked').length
  const rooms = d.rooms.length
  text('Suggested cable paths',left,694,16,ink,true)
  text(size + (size === 1 ? ' AP' : ' APs') + '    /    ' + rooms +
    (rooms === 1 ? ' equipment room' : ' equipment rooms'),left+201,694,11,muted,true)
  const status = (x,fill,count,title) => {
    page.drawCircle({x,y:698,size:4.5,color:fill})
    text(count + ' ' + title,x+11,694,11,ink,true)
  }
  status(right-235,pass,size-over-pending,'within limits')
  status(right-108,fail,over,'over limit')
  rect(left,bottom,w,h,paper)
  page.pushOperators(pushGraphicsState(), rectangle(left,bottom,w,h), clip(), endPath())
  page.drawImage(map, {
    x:left-x/unit, y:top-(d.h-y)/unit, width:d.w/unit, height:d.h/unit,
  })
  page.drawImage(overlay, { x:left, y:bottom, width:w, height:h })
  page.pushOperators(popGraphicsState())
  page.drawRectangle({x:left, y:bottom, width:w, height:h, borderColor:rule, borderWidth:0.9})

  const ky = 86
  page.drawLine({start:{x:left,y:ky},end:{x:left+30,y:ky},color:ink,thickness:2,dashArray:[6,3]})
  text('Auto',left+37,ky-4,11,ink,true)
  line(left+93,ky,left+123,ky,ink,2)
  text('Traced',left+130,ky-4,11,ink,true)
  text('AP rings',left+221,ky-4,11,muted,true)
  const ring = (x,tint,label) => {
    page.drawCircle({x,y:ky,size:6,borderWidth:2,borderColor:color(tint),color:paper})
    text(label,x+13,ky-4,11,ink,true)
  }
  ring(left+291,markerColors.office,'Office')
  ring(left+373,markerColors.warehouse,'Warehouse')
  if (d.rows.some(q => q.model === 'AP-565EX')) ring(left+487,hazlocColor,'HazLoc')
  text('Match overlapping paths by AP number. A short navy line points from an offset room label to the actual closet.',left,61,11,muted)

  text('Suggested lengths',sx,694,15,ink,true)
  text(sheet.rows[0].id + ' – ' + sheet.rows.at(-1).id,sx+sw,694,11,muted,true,'right')
  rect(sx,top-24,sw,24,ink)
  const cols = [sx+9,sx+70,sx+141,sx+240,sx+sw-9]
  for (const [i,heading] of ['AP','Room','Path','Fixed ft','Total ft'].entries())
    text(heading,cols[i],top-16,10.5,paper,true,i>=3?'right':'left')
  const rowHeight = Math.min(24,(h-24)/sheet.rows.length)
  const font = Math.min(11.5,rowHeight * 0.73)
  for (const [i,q] of sheet.rows.entries()) {
    const by = top-24-(i+1)*rowHeight
    const baseline = by+(rowHeight-font*0.7)/2
    const tint = q.status === 'ok' ? pass : q.status === 'over' ? fail : muted
    if (i%2 === 0) rect(sx,by,sw,rowHeight,pale)
    rect(sx,by,2.5,rowHeight,tint)
    text(q.id + (q.crossing || q.outside ? '*' : ''),cols[0],baseline,font,ink,true,'left',58)
    text(q.room,cols[1],baseline,font,ink,false,'left',66)
    text(q.method,cols[2],baseline,font,muted)
    text(Number.isFinite(q.link) ? q.link.toFixed(1) : '—',cols[3],baseline,font,ink,false,'right')
    text(Number.isFinite(q.total) ? q.total.toFixed(1) : '—',cols[4],baseline,font,tint,true,'right')
  }
  const end = top-24-sheet.rows.length*rowHeight
  line(sx,end,sx+sw,end)
  text('* Check wall, rack or boundary crossings on site.',sx,88,10.5,ink,true)
  text('Fixed includes vertical travel and ' + d.slack + ' ft of service loop.',sx,72,10.5,muted)
  text('Total adds ' + d.cords + ' ft of patch cords per AP.',sx,57,10.5,muted)
}

// Draw the editor's exact polylines. Only the viewport and the labels move.
function drawRoutes(page, d, sheet, { rect, text, line, drawMap }) {
  const { runs, name } = sheet
  const sorted = [...runs].sort((a,b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
  const left = margin, right = 885, bottom = 94, top = 675
  const box = { left: left + 4, right: right - 4, bottom: bottom + 4, top: top - 4 }
  const width = right - left, height = top - bottom
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity
  for (const run of runs) for (const p of run.points) {
    xmin = Math.min(xmin,p.x)
    xmax = Math.max(xmax,p.x)
    ymin = Math.min(ymin,p.y)
    ymax = Math.max(ymax,p.y)
  }
  // Keep context on short links and all vertices on traced runs, including detours.
  const fit = Math.min(width / d.w, height / d.h)
  const scale = Math.min(fit * 3.5, (width - 134) / Math.max(1, xmax-xmin), (height - 90) / Math.max(1, ymax-ymin))
  const x0 = (left + right - scale * (xmin + xmax)) / 2
  const y0 = (top + bottom + scale * (ymin + ymax)) / 2
  const pos = p => ({ x: x0 + scale * p.x, y: y0 - scale * p.y })
  const tint = r => r.status === 'over' ? red : green
  const label = r => r.id + (r.crossing || r.outside ? '*' : '')
  const badge = (x, y, color, caption) => {
    line(x,y,x+24,y,color,3)
    text(caption,x+30,y-4,11,ink,true)
  }
  text('From ' + name + '   /   ' + runs.length + (runs.length === 1 ? ' AP' : ' APs'),left,694,16,ink,true)
  badge(326,698,green,'Within limits')
  badge(464,698,red,'Over limit')
  text('Labels show total length in feet',right,694,11,muted,true,'right')
  page.pushOperators(pushGraphicsState(), rectangle(left,bottom,width,height), clip(), endPath())
  drawMap(x0,y0,scale)
  page.drawRectangle({ x:left,y:bottom,width,height,color:paper,opacity:0.32 })
  const paths = sorted.map(run => ({ run, points:run.points.map(pos) }))
  // A common path can serve several drops. Draw over-limit branches last.
  paths.sort((a,b) => Number(a.run.status === 'over') - Number(b.run.status === 'over'))
  for (const halo of [true,false]) for (const {run,points} of paths) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i]
      if (a.x === b.x && a.y === b.y) continue
      line(a.x,a.y,b.x,b.y,halo ? paper : tint(run),halo ? 5.5 : 2.6)
    }
  }
  page.pushOperators(popGraphicsState())
  page.drawRectangle({x:left, y:bottom, width, height, borderColor:rule, borderWidth:1})
  const source = paths[0].points[0]
  const pins = positionTags([
    { ax:source.x,ay:source.y,rx:34,ry:13 },
    ...paths.map(({run,points}) => {
      const { x:ax,y:ay } = points.at(-1)
      return {run,ax,ay,rx:36,ry:16}
    }),
  ],box)
  for (const {ax,ay,x,y} of pins) if (Math.abs(x-ax)>36 || Math.abs(y-ay)>16) {
    line(ax,ay,x,y,paper,4)
    line(ax,ay,x,y,ink,1.4)
    page.drawCircle({x:ax,y:ay,size:3,color:ink,borderColor:paper,borderWidth:1})
  }
  for (const {x,y,rx,ry,run} of pins) {
    if (!run) {
      rect(x-rx,y-ry,2*rx,2*ry,ink,paper)
      text(sheet.room,x,y-4,12,paper,true,'center')
      continue
    }
    rect(x-rx,y-ry,2*rx,2*ry,paper,tint(run))
    rect(x-rx,y-1,2*rx,ry+1,tint(run))
    text(label(run),x,y+3.5,11,paper,true,'center')
    text(run.total.toFixed(1) + ' ft',x,y-12,11,ink,true,'center')
  }
  const sx = 904, sw = 288
  text('Estimated lengths',sx,694,15,ink,true)
  rect(sx,top-27,sw,27,ink)
  const cols = [sx+10, sx+86, sx+168, sx+sw-10]
  for (const [i,title] of ['AP','Path','Fixed ft','Total ft'].entries())
    text(title,cols[i],top-18,11,paper,true,i>1?'right':'left')
  for (const [i,run] of sorted.entries()) {
    const y = top - 27 - (i+1)*23
    if (i%2===0) rect(sx,y,sw,23,pale)
    text(label(run),cols[0],y+7,11,ink,true)
    text(run.method,cols[1],y+7,10.5,muted)
    text(run.link.toFixed(1),cols[2],y+7,11,ink,false,'right')
    text(run.total.toFixed(1),cols[3],y+7,11,tint(run),true,'right')
  }
  const y = top - 27 - sorted.length*23
  line(sx,y,sx+sw,y)
  text('Fixed includes vertical travel and ' + d.slack + ' ft of service loop.',sx,y-19,10.5,ink,false,'left',sw)
  text('Total includes ' + d.cords + ' ft of patch cords per AP.',sx,y-35,10.5,ink)
  text('Fixed limit 295.3 ft    /    Total limit ' + d.limit + ' ft',sx,y-52,10.5,muted,true)
  text('Field checks',sx,y-80,12,teal,true)
  const notes = [
    '* Check wall, rack or mapped boundary crossings.',
    'Auto follows an estimated right-angle path.',
    'Traced follows the path drawn by the planner.',
    'On shared paths, check each AP label for its status.',
    'Verify tray access, clearances and actual distances.',
  ]
  for (const [i,note] of notes.entries()) text(note,sx,y-98-i*15,10.5,ink,false,'left',sw)
  const over = sorted.filter(r => r.status === 'over')
  text(over.length ? 'Over limit. Review ' + over.map(r=>r.id).join(', ') + ' before installation.'
    : 'Suggested routes only. Confirm the path with site IT before pulling cable.',left,66,12,over.length ? red : ink,true,'left',width)
  text('One cable per AP',sx+sw,66,11,muted,true,'right')
}

// Keep original spelling for Unicode site names when standard PDF fonts
// lack glyphs. Only the title needs raster fallback, never report numbers.
function printLabel(doc, page, font, value, x, y, size, max, heavy, fill) {
  const str = String(value).replace(/\s+/g, ' ').trim()
  let measured
  try { measured = font.widthOfTextAtSize(str, size) } catch {
    if (typeof document === 'undefined') throw Error('Site name needs a Unicode font.')
    const cv = document.createElement('canvas')
    const ctx = cv.getContext('2d')
    const spec = (heavy ? 'bold ' : '') + size * 3 + 'px sans-serif'
    ctx.font = spec
    cv.width = Math.ceil(Math.min(3 * max, ctx.measureText(str).width + 4))
    cv.height = Math.ceil(size * 4.4)
    ctx.font = spec
    ctx.fillStyle = 'rgb(' + [fill.red, fill.green, fill.blue].map(v => Math.round(v * 255)).join(',') + ')'
    ctx.fillText(str, 0, size * 3.3, cv.width)
    return doc.embedPng(cv.toDataURL()).then(im => page.drawImage(im, {
      x, y: y - size * 0.36, width: cv.width / 3, height: cv.height / 3,
    }))
  }
  page.drawText(str, { x, y, size: Math.min(size, size * max / (measured || 1)), font, color: fill })
}

// Preserve the guide's own page numbers, links and contents. Its Maps page is
// the job index. Large numbered plans and vendor records follow the guide.
export async function vendorPdf(floors, guide, logoBytes) {
  const summary = summarize(floors)
  await verifyGuide(guide, summary.key)
  return compileHandoff(floors, guide, logoBytes)
}

export async function compileHandoff(floors, guide, logoBytes, rasterize = renderOverlay) {
  const summary = summarize(floors)
  const edition = editions[summary.key]
  const doc = await PDFDocument.load(guide, { updateMetadata: false })
  if (doc.getPageCount() !== edition.pages) throw Error('Check the vendor guide edition.')
  const first = floors[0]
  const name = first.project || first.title
  doc.setTitle(name + ' | Cabling handoff')
  doc.setAuthor('Avantor')
  doc.setCreator('SignalPlan')
  doc.setSubject('Cabling standards and wireless installation records')
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  if (logoBytes === undefined && typeof window !== 'undefined') {
    const res = await fetch(new URL('../avantor-logo.png', import.meta.url))
    if (res.ok) logoBytes = new Uint8Array(await res.arrayBuffer())
  }
  const logo = logoBytes && await doc.embedPng(logoBytes)
  const blue = color('#004a95'), black = color('#161616')
  const label = (page, value, x, y, size, max, heavy = false, fill = black) =>
    printLabel(doc, page, heavy ? bold : regular, value, x, y, size, max, heavy, fill)
  const row = (page, y, values, widths, head = false, h = 21) => {
    let x = 54
    for (let i = 0; i < values.length; i++) {
      const w = widths[i]
      page.drawRectangle({ x, y, width: w, height: h, borderWidth: 0.75, borderColor: black })
      label(page, values[i], x + 5, y + (h - 7) / 2, 9.5, w - 10, head)
      x += w
    }
  }
  const overview = doc.getPage(edition.mapPage - 1)
  const flags = [
    summary.over && summary.over + ' over the cable limit',
    summary.unchecked && summary.unchecked + ' without verified dimensions or room assignments',
    summary.crossings && summary.crossings + ' with wall or rack crossings',
  ].filter(Boolean)
  const caption = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
  const totals = [caption(floors.length, 'map'), caption(summary.count, 'AP'),
    summary.mdfs && caption(summary.mdfs, 'MDF'), summary.idfs && caption(summary.idfs, 'IDF')].filter(Boolean)
  const start = edition.pages + 1
  const detailCount = recordRows
  const pages = handoffPages(floors)
  const pageCount = pages.length
  const withRoutes = pages.some(p => p.kind === 'routes')
  const toc = doc.getPage(0)
  // Keep the page references on their own line for long uploaded drawing names.
  await label(toc, name, 54, 720, 12, 499, true, blue)
  label(toc, 'Job maps p. ' + edition.mapPage + '   /   Field sheets pp. ' + start + '–' + pageCount,
    54, 708, 9, 499, false, blue)
  await label(overview, name, 54, 657, 16, 390, true, blue)
  label(overview, first.date, 462, 657, 10, 90)
  label(overview, totals.join('    /    '), 54, 635, 12, 499, true)
  const widths = [52, 322, 125]
  const selected = models.filter(m => summary.totals[m])
  row(overview, 300, ['Icon', 'Access point model', 'Count'], widths, true)
  selected.forEach((m, i) => {
    const y = 279 - 21 * i
    row(overview, y, ['', m + (m === 'AP-565EX' ? '   HazLoc' : ''), summary.totals[m]], widths)
    if (m === 'AP-565EX') overview.drawSvgPath('M-8 0 L-4 7 L4 7 L8 0 L4 -7 L-4 -7 Z',
      { x: 80, y: y + 10.5, color: colors[m] })
    else overview.drawCircle({ x: 80, y: y + 10.5, size: 7, color: colors[m] })
  })
  label(overview, 'Installation records', 54, 205, 14, 499, false, blue)
  label(overview, 'See pages ' + start + '–' + pageCount + (withRoutes
    ? ' for AP locations, all paths and lengths, room details and installation records.'
    : ' for AP locations and records. Add scale and mark rooms to estimate cable paths.'), 54, 185, 10.5, 499)
  label(overview, 'Check cable routes and mounting surfaces on site. Record the panel, port and MAC for each AP.', 54, 167, 10, 499)
  label(overview, 'Match the numbered map to the physical AP and return the completed record to Avantor IT.', 54, 149, 10, 499)
  if (flags.length) label(overview, 'Review before installation', 54, 123, 11.5, 499, true, red)
  flags.forEach((item, i) => label(overview, item, 54, 106 - 15 * i, 10, 499, false, red))
  for (const [i, d] of floors.entries()) {
    const ref = (i + 1) + ' / ' + floors.length
    const mapDoc = await PDFDocument.load(await cablerPdf(d, logoBytes, ref, rasterize))
    const [map, ...routes] = await doc.copyPages(mapDoc, mapDoc.getPageIndices())
    doc.addPage(map)
    for (const route of routes) doc.addPage(route)
    if (!i) {
      const preview = await doc.embedPage(map)
      const scale = Math.min(499 / preview.width, 270 / preview.height)
      const width = preview.width * scale, height = preview.height * scale
      overview.drawPage(preview, { x: 54 + (499 - width) / 2, y: 350 + (270 - height) / 2, width, height })
      await label(overview, (floors.length > 1 ? 'Map ' + ref + '     ' : '') + d.title, 54, 332, 10, 499, true)
    }
    const fields = ['AP ID', 'Model', 'Room', 'Height ft', 'Panel / port', 'MAC address', 'Label']
    const cols = [48, 63, 66, 52, 94, 118, 58]
    for (let index = 0; index < d.rows.length; index += detailCount) {
      const page = doc.addPage([612, 792])
      if (logo) page.drawImage(logo, { x: 412, y: 741, width: 143, height: 143 * logo.height / logo.width })
      label(page, 'AP installation record', 54, 722, 17, 390, false, blue)
      await label(page, d.title, 54, 700, 12, 400, true)
      label(page, 'Map ' + ref, 466, 700, 10, 86)
      label(page, caption(d.rows.length, 'AP') + '    /    ' + d.date + '    /    Enter the installed panel, port and MAC address.', 54, 680, 10, 499)
      row(page, 645, fields, cols, true, 23)
      const entries = d.rows.slice(index, index + detailCount)
      entries.forEach((q, j) => row(page, 645 - 25 * (j + 1), [
        q.id, q.model, q.room, q.height + (q.estimated ? '*' : ''), '', '', q.id.replace('-', ''),
      ], cols, false, 25))
      label(page, '* Estimated mounting height above floor. Verify all dimensions and assignments before pulling cable.', 54, 124, 9.5, 499)
      const issue = entries.filter(q => q.status !== 'ok').map(q => q.id.slice(3))
      if (issue.length) label(page, 'Check cable limits or missing room assignments for APs ' + issue.join(', '), 54, 104, 10, 499, true, red)
      label(page, 'Installer ______________________________________      Date ______________________', 54, 75, 10.5, 499)
      page.drawLine({ start: { x: 54, y: 52 }, end: { x: 553, y: 52 }, color: black, thickness: 1 })
      label(page, 'Avantor   /   Field record', 54, 39, 9.5, 300)
      label(page, 'page | ' + doc.getPageCount(), 503, 39, 9.5, 53)
    }
  }
  if (doc.getPageCount() !== pageCount) throw Error('The handoff is missing pages. Reopen the project and try again.')
  return doc.save()
}
