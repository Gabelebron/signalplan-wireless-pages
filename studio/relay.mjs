import { sdk, admin, account, db, path, watch, value } from './team.mjs'
import { sharedRead } from './projects.mjs'
import { orientUnfinished } from './orientation.mjs'
import { brief } from './preferences.mjs'
let offset = 0,
  stopOffset
const serverTime = () => Date.now() + offset
let host,
  local,
  stopJobs,
  running = false,
  timer,
  cancelPending,
  unsubscribe
export const online = () => !!host && Math.abs(serverTime() - host.updated) < 120000
export const hosting = () => !!local
export function observeHost() {
  unsubscribe?.()
  stopOffset?.()
  stopOffset = sdk.onValue(sdk.ref(db, '.info/serverTimeOffset'), (s) => {
    offset = Number(s.val()) || 0
  })
  unsubscribe = watch(
    'host',
    (h) => {
      host = h
    },
    () => {
      host = null
    },
  )
}
export async function stopHost() {
  clearInterval(timer)
  stopJobs?.()
  const owned = local
  local = null
  if (owned) {
    await cancelPending?.cancel().catch(() => {})
    await sdk.runTransaction(path('host'), (v) => (v?.id === owned ? null : undefined)).catch(() => {})
  }
}
export async function startHost(read) {
  if (!admin || !account) throw Error('Only the team administrator can connect a shared helper.')
  if (online() && !local) throw Error('Another team helper is connected.')
  await stopHost()
  local = crypto.randomUUID()
  const beat = () => sdk.set(path('host'), { id: local, updated: sdk.serverTimestamp() })
  cancelPending = sdk.onDisconnect(path('host'))
  await cancelPending.remove()
  await beat()
  timer = setInterval(() => {
    if (local) beat().catch(() => stopHost())
  }, 35000)
  const claimed = new Set()
  let jobs = {}
  async function next() {
    if (!local || running || !account) return
    const match = Object.entries(jobs).find(
      ([id, j]) => !claimed.has(id) && j.status === 'pending' && j.host === local,
    )
    if (!match) return
    const [id, job] = match
    claimed.add(id)
    running = true
    const node = path('queue/' + id)
    try {
      if (Math.abs(serverTime() - job.created) > 210000) {
        await sdk.remove(node)
        return
      }
      const { plan: saved, revision } = await sharedRead(job.project)
      if (revision !== job.revision) throw Error('Floor changed. Retry analysis on the latest project.')
      const plan = await orientUnfinished(saved)
      if (!local || !(await value('queue/' + id))) return
      const result = await read({ image: plan.image, brief: brief(plan) }, AbortSignal.timeout(230000))
      const body = JSON.stringify(result)
      if (body.length > 150000) throw Error('Analysis response too large.')
      if (local && (await value('queue/' + id))) await sdk.update(node, { status: 'done', body })
    } catch (e) {
      if (local && (await value('queue/' + id).catch(() => false)))
        await sdk.update(node, { status: 'error', message: String(e.message).slice(0, 220) }).catch(() => {})
    } finally {
      setTimeout(() => {
        running = false
        next()
      }, 3200)
    }
  }
  stopJobs = watch(
    'queue',
    (items) => {
      jobs = items || {}
      next()
    },
    () => stopHost(),
  )
}
export async function relayRead(p, revision, signal) {
  if (!online() || !revision) throw Error('The team helper is offline or the drawing is still saving.')
  const entry = sdk.push(path('queue'))
  const onClose = sdk.onDisconnect(entry)
  await onClose.remove()
  let stop
  try {
    await sdk.set(entry, {
      uid: account.uid,
      project: p.key,
      revision,
      host: host.id,
      created: sdk.serverTimestamp(),
      status: 'pending',
    })
    return await new Promise((resolve, reject) => {
      const cancel = () => reject(Error('Analysis stopped. Try again when the helper is available.'))
      if (signal.aborted) return cancel()
      signal.addEventListener('abort', cancel, { once: true })
      stop = sdk.onValue(
        entry,
        (snap) => {
          const current = snap.val()
          if (!current || current.status === 'error')
            return reject(Error(current?.message || 'The request was interrupted.'))
          if (current.status === 'done')
            try {
              resolve(JSON.parse(current.body))
            } catch {
              reject(Error('Invalid analysis response.'))
            }
        },
        reject,
      )
    })
  } finally {
    stop?.()
    await sdk.remove(entry).catch(() => {})
    await onClose.cancel().catch(() => {})
  }
}
