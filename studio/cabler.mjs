import { PDFDocument, StandardFonts, rgb } from './vendor/pdf-lib.mjs'
import { models, countModel } from './takeoff.mjs'
import { drawing } from './sample.mjs'
import { hazlocColor } from './markers.mjs'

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

export async function cablerPdf(d, logoBytes) {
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
  const sheets = 1 + Math.ceil(d.rows.length / (2 * perSide))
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
  function start(name, number, portrait = false) {
    W = portrait ? height : width
    H = portrait ? width : height
    page = doc.addPage([W, H])
    if (logo) page.drawImage(logo, { x: margin, y: H - 54, width: 118, height: 118 * logo.height / logo.width })
    else text('SignalPlan', margin, H - 46, 20, teal, true)
    line(169, H - 56, 169, H - 20)
    text(name.toUpperCase(), 186, H - 30, 11, teal, true)
    text(d.title, 186, H - 54, 20, ink, true, 'left', W - 390)
    text(d.date, W - margin, H - 31, 12, muted, false, 'right')
    text('SHEET  ' + number + '  /  ' + sheets, W - margin, H - 53, 13, ink, true, 'right')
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

  start('Cabling  /  Access point locations', 1, d.h > d.w * 1.1)
  text(d.rows.length + ' APs', margin, H - 98, 17, ink, true)
  let next = 140
  for (const [m, n] of sizes) {
    marker(m, next, H - 93, 8)
    text(m + (m === 'AP-565EX' ? ' HazLoc' : '') + '   × ' + n, next + 15, H - 97, 12, ink, true)
    next += 142
  }
  if (d.rooms.length) text(history ? 'IDF proposed on p. 4   /   Verify MDF location' : 'MDF / IDF  ·  Closets',
    W - margin, H - 97, 11, muted, true, 'right')
  const box = { left: margin, right: W - margin, top: H - 112, bottom: 84 }
  rect(box.left, box.bottom, box.right - box.left, box.top - box.bottom, paper, rule)
  const r = d.rows.length > 120 ? 8 : d.rows.length > 65 ? 10 : 12
  const scale = Math.min((box.right - box.left - 2 * r - 4) / d.w, (box.top - box.bottom - 2 * r - 4) / d.h)
  const x0 = (W - d.w * scale) / 2, y0 = (box.top + box.bottom + d.h * scale) / 2
  page.drawImage(map, { x: x0, y: y0 - d.h * scale, width: d.w * scale, height: d.h * scale })
  // The sample drawing stores its walls and racks separately from the base SVG.
  if (d.demo) {
    for (const rack of d.racks) {
      rect(x0 + rack.x * scale, y0 - (rack.y + rack.h) * scale,
        rack.w * scale, rack.h * scale, color('#d8e6eb'), muted)
    }
    for (const { a, b } of d.walls) {
      line(x0 + a.x * scale, y0 - a.y * scale, x0 + b.x * scale, y0 - b.y * scale, muted, 3)
    }
  }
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
  text('Use the pin number to find the AP and closet on the next sheet. Label both ends with the AP ID.',
    margin, 62, 11, ink, true, 'left', W - (haz ? 405 : 70))
  if (haz) text('Confirm hazardous-area requirements before work.', W - margin, 62, 11, colors['AP-565EX'], true, 'right')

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
    start('Cabling  /  Drop schedule', 2 + i / (2 * perSide))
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
        (!d.rooms.length ? 'Add the MDF or IDF on the plan. ' : '') + 'Export again before issuing for cabling.'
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
