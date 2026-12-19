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
