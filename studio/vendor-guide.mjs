// The approved Word renders live in the member-only immutable asset store.
// A new edition gets its own content address. Never put a guide in Pages.
export const editions = {
  standard: {
    title: 'Full guide',
    digest: '02926e6c0ceecd28f1971e589074b53b2a6e879482a2c389872b1111aa090857',
    pages: 23,
    mapPage: 22,
  },
  mdf: {
    title: 'MDF only',
    digest: 'b8d00febe963f4c75e466d6cea774a1256ebb67cd6ad1eb1e09a132c9a8cb15d',
    pages: 20,
    mapPage: 19,
  },
}

export const guidePath = key => 'drawings/guide-' + editions[key].digest

export const recordRows = 20
export const legendRows = 40
export function cablingSheets(d) {
  if (!d.rows.some(r => r.status !== 'unchecked' && r.points?.length >= 2)) return []
  const count = Math.ceil(d.rows.length / legendRows)
  return Array.from({length:count}, (_,i) => ({
    rows: d.rows.slice(Math.floor(i*d.rows.length/count), Math.floor((i+1)*d.rows.length/count)),
    part: count === 1 ? '' : ' · ' + (i+1) + '/' + count,
  }))
}
// The PDF and its page picker share the same room grouping and pagination.
// Focus each sheet on one cabinet. Split busy maps into smaller geographic groups.
export function routesFor(d) {
  const groups = new Map()
  for (const row of d.rows) {
    if (row.status === 'unchecked' || !Number.isFinite(row.link) || !Number.isFinite(row.total) ||
        !row.points || row.points.length < 2) continue
    if (!groups.has(row.room)) groups.set(row.room, [])
    groups.get(row.room).push(row)
  }
  const sheets = []
  const rank = room => room.startsWith('MDF') ? 0 : 1
  for (const [room, rows] of [...groups].sort(([a],[b]) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true }))) {
    const perPage = 16
    const count = Math.ceil(rows.length / perPage)
    if (count > 1) {
      const axis = d.w > d.h ? 'x' : 'y'
      rows.sort((a, b) => a[axis] - b[axis])
    }
    for (let i = 0; i < count; i++) {
      const runs = rows.slice(Math.floor(i * rows.length / count), Math.floor((i+1) * rows.length / count))
      sheets.push({ room, runs, name: room + (count > 1 ? ' (' + (i + 1) + '/' + count + ')' : '') })
    }
  }
  return sheets
}

export function handoffPages(floors) {
  const guide = editions[summarize(floors).key]
  const pages = Array.from({ length: guide.pages }, (_, i) => {
    if (i + 1 === guide.mapPage) return { kind: 'overview', name: 'Job overview' }
    if (i + 1 === guide.pages) return { kind: 'history', name: 'Document history' }
    return { kind: 'guide', name: 'Avantor cabling standards' }
  })
  for (const floor of floors) {
    const suffix = ' · ' + floor.title
    pages.push({ kind: 'plan', name: 'AP locations' + suffix })
    for (const sheet of cablingSheets(floor))
      pages.push({ kind: 'cabling', name: 'Cabling · All paths' + sheet.part + suffix })
    for (const s of routesFor(floor))
      pages.push({ kind: 'routes', name: 'Suggested routes · ' + s.name + suffix })
    for (let j = 0; j < floor.rows.length; j += recordRows)
      pages.push({ kind: 'record', name: 'AP record ' + (j / recordRows + 1) + suffix })
  }
  return pages
}

export async function verifyGuide(bytes, key) {
  if (!bytes?.length || bytes.length > 10000000) throw Error('Choose a prepared vendor guide PDF.')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const id = Array.from(digest, v => v.toString(16).padStart(2, '0')).join('')
  const found = Object.keys(editions).find(k => editions[k].digest === id)
  if (!found || (key && key !== found)) throw Error('This PDF does not match the expected edition of the vendor guide.')
  return found
}

export function summarize(floors) {
  if (!floors.length || floors.some(d => !d.rows.length)) throw Error('Choose a map with applied AP positions.')
  const rows = floors.flatMap(d => d.rows)
  const rooms = floors.flatMap(d => d.rooms)
  const mdfs = rooms.filter(r => /^MDF\b/.test(r.label)).length
  const idfs = rooms.filter(r => /^IDF\b/.test(r.label)).length
  const key = rooms.length === 1 && mdfs === 1 && floors.every(d => d.rooms.length) ? 'mdf' : 'standard'
  const over = rows.filter(q => q.status === 'over').length
  const unchecked = rows.filter(q => q.status === 'unchecked').length
  const crossings = rows.filter(q => q.crossing).length
  const totals = {}
  for (const q of rows) totals[q.model] = (totals[q.model] || 0) + 1
  return { key, mdfs, idfs, over, unchecked, crossings, totals, count: rows.length }
}

export function encodeGuide(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}
export async function readGuide(key, read) {
  const value = await read(guidePath(key))
  if (!value) return null
  if (typeof value !== 'string' || value.length > 14000000) throw Error('Invalid vendor guide. Contact the team administrator.')
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0))
  await verifyGuide(bytes, key)
  return bytes
}
