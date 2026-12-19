// Opt-in cross-session integration test. Only loopback demo emulators are used.
// Run with a fresh, disposable emulator pair. No production keys or maps.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { signalRules } from './rules.mjs'
import { sample } from '../studio/sample.mjs'
import { readSheetHeights, enteredUpright } from '../studio/sheet-heights.mjs'
import { heightSettings } from '../studio/heights.mjs'
import { calculateLayout } from '../studio/planning.mjs'

const auth = 'http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-signalplan'
const rules = 'http://127.0.0.1:19000/.settings/rules.json?ns=demo-signalplan-default-rtdb'
async function createUser() {
  const user = { email: 'qa-' + crypto.randomUUID() + '@avantorsciences.com', password: crypto.randomUUID() }
  const response = await fetch(auth, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...user, returnSecureToken: true }),
  })
  assert.ok(response.ok, 'Start the isolated Auth emulator on 19099')
  return { ...user, uid: (await response.json()).localId }
}

async function client() {
  globalThis.location = new URL('http://127.0.0.1/?emulate=1&ports=test')
  // Simulate a network interruption for this Node client only. The real SDK
  // still manages its reconnect timer and pending writes.
  const sockets = new Set()
  let offline = false
  globalThis.WebSocket = class extends WebSocket {
    constructor(url, ...args) {
      assert.equal(new URL(url).host, '127.0.0.1:19000')
      if (offline) throw Error('Disconnected for test')
      super(url, ...args)
      sockets.add(this)
      this.addEventListener('close', () => sockets.delete(this))
    }
  }
  const team = await import('../studio/team.mjs')
  const { sharedRead, sharedWrite, sharedList, updateListing } = await import('../studio/projects.mjs')
  const ready = Promise.withResolvers()
  await team.listen((warning, user) => {
    if (warning) ready.resolve(false)
    if (user) ready.resolve(true)
  })
  let outstanding
  let acknowledged
  process.on('message', async ({ command, args }) => {
    try {
      const actions = {
        async login(user) {
          await team.login(user.email, user.password)
          return ready.promise
        },
        async queueOffline(plan, revision) {
          assert.ok(sockets.size)
          offline = true
          await Promise.all(Array.from(sockets, (ws) => new Promise((resolve) => {
            ws.addEventListener('close', resolve, { once: true })
            ws.close()
          })))
          acknowledged = false
          outstanding = sharedWrite(plan, revision).then((revision) => {
            acknowledged = true
            return revision
          })
          outstanding.catch(() => {})
          await new Promise((resolve) => setTimeout(resolve, 350))
          assert.equal(acknowledged, false)
          return true
        },
        async reconnect() {
          offline = false
          return outstanding
        },
        sharedRead, sharedWrite, sharedList, updateListing,
      }
      process.send({ result: await actions[command](...args) })
    } catch (e) {
      process.send({ error: e.message })
    }
  })
}

const clients = []
async function device(user, allowed = true) {
  const child = fork(new URL(import.meta.url), ['client'])
  clients.push(child)
  const run = (command, ...args) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Demo session timed out: ' + command)), 20000)
    child.once('message', ({ result, error }) => {
      clearTimeout(timer)
      if (error) reject(Error(error))
      else resolve(result)
    })
    child.send({ command, args })
  })
  assert.equal(await run('login', user), allowed)
  return run
}

async function check() {
  const [admin, member, other] = await Promise.all([createUser(), createUser(), createUser()])
  const response = await fetch(rules, {
    method: 'PUT', redirect: 'error',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules: { signalplan: signalRules([admin.uid, member.uid], admin.uid) } }),
  })
  assert.ok(response.ok, 'Start the isolated Database emulator on 19000')
  const a = await device(admin)
  await device(other, false)
  const plan = sample()
  delete plan.demo
  plan.image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  plan.cfg.heights = heightSettings(plan.cfg)
  plan.sheetHeights = readSheetHeights([{ str: 'Typical rack height 20 ft' }])
  plan.projectId = plan.key
  plan.mapName = 'Ground'
  const second = { ...plan, key: crypto.randomUUID(), mapName: 'Upper', aps: [] }
  const original = structuredClone(plan)
  assert.equal(await a('sharedWrite', plan), 1)
  assert.equal(await a('sharedWrite', second), 1)
  plan.aps[0].locked = true
  plan.aps[0].x += 7
  plan.aps[0].room = plan.rooms[0].id
  plan.aps[0].via = [{ x: 160, y: 120 }]
  const applied = calculateLayout(plan).floor
  assert.equal(await a('sharedWrite', applied, 1), 2)
  const refreshed = await device(admin)
  const b = await device(member)
  for (const run of [refreshed, b]) {
    assert.deepEqual(await run('sharedRead', plan.key), { plan: applied, revision: 2 })
    assert.deepEqual((await run('sharedRead', second.key)).plan, second)
  }
  console.log('PASS authenticated reopens, map image, layout, pins, heights, routes, grouping and access denial')
  const stale = structuredClone(applied)
  stale.aps[0].y += 13
  await assert.rejects(b('sharedWrite', original, 1), /newer version/)
  const edits = [applied, stale].map((p, i) => [a, b][i]('sharedWrite', p, 2))
  const results = await Promise.allSettled(edits)
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const winner = results[0].status === 'fulfilled' ? applied : stale
  assert.deepEqual(await refreshed('sharedRead', plan.key), { plan: winner, revision: 3 })
  await Promise.all([a('sharedWrite', winner, 3), b('sharedWrite', second, 1)])
  const record = async () => (await b('sharedList')).find((item) => item.id === plan.key)
  await b('updateListing', await record(), 'trash')
  await assert.rejects(a('sharedRead', plan.key), /Trash/)
  await assert.rejects(a('sharedWrite', winner, 4), /Trash/)
  await b('updateListing', await record(), 'restore')
  const group = (await b('sharedList')).filter((r) => r.projectId === plan.key)
  assert.equal(group.length, 2)
  await b('updateListing', await record(), 'rename', 'Renamed', group)
  const fresh = await device(admin)
  for (const expected of [winner, second]) {
    const item = await fresh('sharedRead', expected.key)
    assert.deepEqual(item.plan, { ...expected, name: 'Renamed' })
  }
  console.log('PASS stale edits, concurrent writers, independent maps, Trash, restore and project rename')
  const { plan: old, revision } = await fresh('sharedRead', plan.key)
  const changed = structuredClone(old)
  changed.sheetHeights = enteredUpright(7.3152, 3)
  changed.aps[0].x += 2
  assert.equal(await fresh('queueOffline', changed, revision), true)
  assert.deepEqual(await b('sharedRead', plan.key), { plan: old, revision })
  assert.equal(await fresh('reconnect'), revision + 1)
  assert.deepEqual(await b('sharedRead', plan.key), { plan: changed, revision: revision + 1 })
  assert.equal(await fresh('queueOffline', old, revision + 1), true)
  changed.aps[0].x += 5
  assert.equal(await b('sharedWrite', changed, revision + 1), revision + 2)
  await assert.rejects(fresh('reconnect'), /newer version/)
  const final = await device(admin)
  assert.deepEqual(await final('sharedRead', plan.key), { plan: changed, revision: revision + 2 })
  console.log('PASS interrupted save, reconnect and conflict during disconnect')
}
if (process.argv[2] === 'client' && process.send) await client()
else if (process.argv[2] === '--disposable-emulators') {
  try {
    await check()
  } finally {
    for (const child of clients) child.kill()
  }
} else throw Error('Requires fresh demo-signalplan emulators. Pass --disposable-emulators to replace their test rules.')
