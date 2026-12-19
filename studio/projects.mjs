import { account, sdk, path, value, watch } from './team.mjs'
import { validate } from './schema.mjs'
import { displayFrame, teamFrame } from './orientation.mjs'
import { catalogFromPayload, fromShared } from './imports.mjs'
import { validId, mapMeta, projectId } from './maps.mjs'
const listFrom = (items) =>
  Object.entries(items || {})
    .filter(([id, m]) => validId(id) && typeof m?.name === 'string' && Number.isSafeInteger(m.revision))
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => b.updated - a.updated)
export const sharedList = async () => listFrom(await value('catalog'))
export const watchList = (fn, err) => watch('catalog', (items) => fn(listFrom(items)), err)
export function syncStatus({ connected, writing, pending, failure, revision, latest }) {
  if (failure) return 'Save failed'
  if (connected === false) return 'Offline · Keep open'
  if (writing || pending) return 'Saving to team…'
  if (latest?.trashed || latest?.revision > revision) return 'New team version'
  return revision ? 'Shared · Saved' : 'New shared project'
}
export async function sharedRead(id) {
  if (!validId(id)) throw Error('Invalid project link.')
  const [entry, image] = await Promise.all([value('projects/' + id), value('drawings/' + id)])
  if (!entry) throw Error('This shared project could not be opened.')
  if (entry.trashed) throw Error('This project is in Trash. Restore it from Projects to open it.')
  if (!image || !Number.isSafeInteger(entry.revision) || entry.revision < 1)
    throw Error('The shared drawing or revision is missing. Reopen Projects and check the saved map.')
  const plan = validate({ ...JSON.parse(entry.body), key: id, image: image === 'sample' ? '' : image || '' })
  return { plan: await displayFrame(plan), revision: entry.revision }
}
export async function sharedWrite(plan, revision = 0, operation = crypto.randomUUID()) {
  const id = plan.key
  if (!account || !validId(id)) throw Error('Sign in again before saving.')
  validate(plan)
  const { image, ...drawing } = validate(teamFrame(plan, revision))
  const meta = {
    name: plan.name,
    ...mapMeta(plan),
    revision: revision + 1,
    operation,
    author: account.uid,
    updated: sdk.serverTimestamp(),
    aps: plan.aps.length,
    walls: plan.walls.length,
  }
  const patch = {
    ['catalog/' + id]: meta,
    ['projects/' + id]: { body: JSON.stringify(drawing), revision: meta.revision },
  }
  if (!revision) patch['drawings/' + id] = image || 'sample'
  return commit(id, revision, operation, patch)
}

const listingChanged = 'The team changed this project. Refresh Projects and try again.'

// Both records advance together so older edits cannot undo a deletion.
// A trip to Trash never rewrites the drawing or the serialized plan.
export function listingPatch(record, action, name, body, author, updated, operation) {
  const { id, revision, trashed } = record
  if (!validId(id) || !Number.isSafeInteger(revision) || !author) throw Error(listingChanged)
  if (!['rename', 'renameMap', 'trash', 'restore'].includes(action) || !!trashed !== (action === 'restore'))
    throw Error(listingChanged)
  const meta = {
    ...(record.projectId ? { projectId: projectId(record) } : {}),
    ...(record.mapName ? { mapName: record.mapName } : {}),
    ...(Number.isInteger(record.rooms) ? { rooms: record.rooms } : {}),
    ...(record.analyzedAt ? { analyzedAt: record.analyzedAt } : {}),
    name: record.name,
    aps: record.aps,
    walls: record.walls,
    author,
    updated,
    operation,
    revision: revision + 1,
  }
  const patch = {
    ['catalog/' + id]: meta,
    ['projects/' + id + '/revision']: meta.revision,
  }
  if (action === 'rename' || action === 'renameMap') {
    const title = name.trim()
    const key = action === 'renameMap' ? 'mapName' : 'name'
    if (!title || title.length > (key === 'mapName' ? 120 : 299)) throw Error('Please check the name.')
    meta[key] = title
    patch['projects/' + id + '/body'] = JSON.stringify({ ...JSON.parse(body), [key]: title })
  } else {
    if (action === 'restore' && name) {
      if (
        typeof name.name !== 'string' ||
        !name.name.trim() ||
        name.name.length > 299 ||
        typeof name.mapName !== 'string' ||
        !name.mapName.trim() ||
        name.mapName.length > 120
      )
        throw Error(listingChanged)
      meta.name = name.name
      meta.mapName = name.mapName
      patch['projects/' + id + '/body'] = JSON.stringify({
        ...JSON.parse(body),
        name: meta.name,
        mapName: meta.mapName,
      })
    }
    if (action === 'trash') meta.trashed = true
    patch['projects/' + id + '/trashed'] = action === 'trash' ? true : null
  }
  return patch
}

export async function updateListing(record, action, name, records = [record]) {
  if (!account || !validId(record?.id)) throw Error(listingChanged)
  const operation = crypto.randomUUID()
  const uid = account.uid
  const patches = await Promise.all(
    records.map(async (r) => {
      if (!validId(r.id) || projectId(r) !== projectId(record)) throw Error(listingChanged)
      let body
      if (action === 'rename' || action === 'renameMap' || (action === 'restore' && name)) {
        const entry = await value('projects/' + r.id)
        if (!entry || entry.revision !== r.revision || !!entry.trashed !== (action === 'restore'))
          throw Error(listingChanged)
        body = entry.body
      }
      return listingPatch(r, action, name, body, uid, sdk.serverTimestamp(), operation)
    }),
  )
  if (account?.uid !== uid || !records.some((r) => r.id === record.id)) throw Error(listingChanged)
  return commit(record.id, record.revision, operation, Object.assign({}, ...patches), true)
}

async function commit(id, revision, operation, patch, listing = false) {
  if (new TextEncoder().encode(JSON.stringify(patch)).length > 15500000)
    throw Error('Choose a smaller plan image for this shared project.')
  try {
    await sdk.update(path(''), patch)
  } catch (e) {
    const current = await value('catalog/' + id)
    if (current?.operation === operation) return current.revision
    if (listing && current?.revision !== revision) throw Error(listingChanged)
    if (current?.trashed)
      throw Error(
        'A teammate moved this project to Trash. Save your edits as a new shared project or export a recovery file.',
      )
    if (current && current.revision !== revision)
      throw Error(
        'Another teammate saved a newer version. Reload it or keep your edits as a new shared project.',
      )
    throw Error('Could not save this project to the team. Check access and reconnect to retry.')
  }
  return revision + 1
}
export async function seedLegacy() {
  // Deterministic IDs and create-only revisions let two first logins safely race.
  if (await value('migrated')) return
  const records = catalogFromPayload(await value('state/payload'))
  const current = await sharedList()
  for (const f of records) {
    if (!validId(f.slug) || current.some((item) => item.id === f.slug)) continue
    const plan = fromShared(f.f, f.name)
    plan.key = f.slug
    try {
      await sharedWrite(plan)
    } catch (e) {
      if (!(await value('catalog/' + f.slug))) throw e
    }
  }
  if (records.length) await sdk.set(path('migrated'), true)
}
// Upgrade only. Never create a new store, write a floor to the browser or delete a prior backup.
export async function previousDrafts() {
  if (!account || !globalThis.indexedDB) return []
  const dbs = await indexedDB.databases?.()
  if (dbs && !dbs.some((d) => d.name === 'signalplan.studio')) return []
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('signalplan.studio')
    req.onupgradeneeded = () => req.transaction.abort()
    req.onerror = () => resolve([])
    req.onsuccess = () => {
      const old = req.result
      if (!old.objectStoreNames.contains('plans')) {
        old.close()
        return resolve([])
      }
      const list = old.transaction('plans', 'readonly').objectStore('plans').getAll()
      list.onsuccess = () => resolve(list.result.filter((p) => validId(p.key) && !p.demo))
      list.onerror = () => reject(list.error)
      old.close()
    }
  })
}
