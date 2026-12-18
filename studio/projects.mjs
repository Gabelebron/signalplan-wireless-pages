import { account, sdk, path, value, watch } from './team.mjs'
import { validate } from './schema.mjs'
import { catalogFromPayload, fromShared } from './imports.mjs'
const validId = (id) => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id)
const listFrom = (items) =>
  Object.entries(items || {})
    .filter(([id, m]) => validId(id) && typeof m?.name === 'string' && Number.isSafeInteger(m.revision))
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => b.updated - a.updated)
export const sharedList = async () => listFrom(await value('catalog'))
export const watchList = (fn, err) => watch('catalog', (items) => fn(listFrom(items)), err)
export async function sharedRead(id) {
  if (!validId(id)) throw Error('Invalid project link.')
  const [entry, image] = await Promise.all([value('projects/' + id), value('drawings/' + id)])
  if (!entry) throw Error('This shared project could not be opened.')
  const plan = validate({ ...JSON.parse(entry.body), key: id, image: image === 'sample' ? '' : image || '' })
  return { plan, revision: entry.revision }
}
export async function sharedWrite(plan, revision = 0, operation = crypto.randomUUID()) {
  const id = plan.key
  if (!account || !validId(id)) throw Error('Sign in again before saving.')
  validate(plan)
  const { image, ...drawing } = plan
  const meta = {
    name: plan.name,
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
  if (new TextEncoder().encode(JSON.stringify(patch)).length > 15500000)
    throw Error('Choose a smaller plan image for this shared project.')
  try {
    await sdk.update(path(''), patch)
  } catch (e) {
    const current = await value('catalog/' + id)
    if (current?.operation === operation) return current.revision
    if (current && current.revision !== revision)
      throw Error(
        'Another teammate saved a newer version. Reload it or keep your edits as a new shared project.',
      )
    throw Error('Could not save this project to the team. Check access and reconnect to retry.')
  }
  return meta.revision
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
