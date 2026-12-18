// Each map has its own revision, immutable drawing and geometry. A stable ID
// groups maps in the shared list, including projects created before grouping.
export const validId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id)
export const projectId = (r) => (validId(r.projectId) ? r.projectId : r.id || r.key)
export const mapName = (r) => (typeof r.mapName === 'string' && r.mapName.trim() ? r.mapName.trim() : 'Map 1')
export const mapTitle = (p) => (p.mapName ? p.name + ' · ' + mapName(p) : p.name)
export const mapsFor = (items, id) =>
  items
    .filter((r) => !r.trashed && projectId(r) === id)
    .sort(
      (a, b) =>
        mapName(a).localeCompare(mapName(b), undefined, { numeric: true }) || a.id.localeCompare(b.id),
    )
export function projectGroups(items) {
  const groups = new Map()
  for (const item of items) {
    if (item.trashed) continue
    const id = projectId(item)
    if (!groups.has(id)) groups.set(id, { ...item, aps: 0, walls: 0, maps: [] })
    const group = groups.get(id)
    group.maps.push(item)
    group.aps += item.aps || 0
    group.walls += item.walls || 0
  }
  return [...groups.values()]
}

export function mapMeta(plan) {
  return {
    projectId: projectId(plan),
    mapName: mapName(plan),
    rooms: plan.rooms.length,
    ...(plan.analyzedAt ? { analyzedAt: plan.analyzedAt } : {}),
  }
}

export function mapPages(value, count) {
  if (count === 1) return [1]
  const result = new Set()
  for (const part of value.split(',')) {
    const nums = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/)
    const start = Number(nums?.[1]),
      end = Number(nums?.[2] || start)
    if (!nums || start < 1 || end < start || end > count)
      throw Error('Enter PDF pages from 1 to ' + count + ', such as 1, 3 or 2-4.')
    for (let page = start; page <= end; page++) result.add(page)
  }
  return [...result]
}
export function importEntries(files, items) {
  const used = new Set(items.map((r) => mapName(r).toLowerCase()))
  const entries = []
  for (const file of files) {
    const pages = mapPages(file.pages, file.count)
    const label = file.label.trim()
    if (!label) throw Error('Name each floor or building.')
    for (const page of pages) {
      const tail = pages.length > 1 ? ' · Sheet ' + page : ''
      const base = label.slice(0, 120 - tail.length).trimEnd() + tail
      if (used.has(base.toLowerCase()))
        throw Error('“' + base + '” is already in this project. Give each map a different name.')
      used.add(base.toLowerCase())
      entries.push({ file, page, label: base })
    }
  }
  return entries
}

export function assignMap(plan, name, label, group) {
  // Imported backups must never attach themselves to the source project.
  plan.name = name
  plan.mapName = label
  plan.projectId = group || plan.key
  return plan
}
