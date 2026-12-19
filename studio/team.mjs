import { workEmail, requestReset } from './access.mjs'
import { firebaseConfig } from './firebase-config.mjs'
export let account = null,
  admin = false,
  db,
  auth,
  sdk,
  hosted = false
export const teamMode = true
export const path = (name) => sdk.ref(db, 'signalplan/' + name)
export const value = async (name) => (await sdk.get(path(name))).val()
export const watch = (name, handler, error) => sdk.onValue(path(name), (s) => handler(s.val()), error)
export const listen = async (next) => {
  sdk = await import('./firebase-sdk.mjs')
  const local = ['localhost', '127.0.0.1'].includes(location.hostname)
  const params = new URLSearchParams(location.search)
  const emulate = local && params.get('emulate') === '1'
  const app = sdk.initializeApp(
    emulate
      ? {
          ...firebaseConfig,
          projectId: 'demo-signalplan',
          apiKey: 'demo-signalplan',
          databaseURL: 'https://demo-signalplan-default-rtdb.firebaseio.com',
        }
      : firebaseConfig,
    'signalplan',
  )
  auth = sdk.initializeAuth(app, { persistence: sdk.browserSessionPersistence })
  db = sdk.getDatabase(app)
  if (emulate) {
    const alternate = params.get('ports') === 'test'
    sdk.connectAuthEmulator(auth, 'http://127.0.0.1:' + (alternate ? 19099 : 9099), { disableWarnings: true })
    sdk.connectDatabaseEmulator(db, '127.0.0.1', alternate ? 19000 : 9000)
  }
  sdk.onAuthStateChanged(auth, async (user) => {
    hosted = false
    account = user
    admin = false
    if (!user) return next()
    try {
      // Check membership before opening any old drafts or revealing team projects.
      await value('catalog')
    } catch {
      if (account !== user) return
      return next('This login has no SignalPlan access, or the team database is unavailable.')
    }
    if (account !== user) return
    try {
      await value('admin')
      if (account !== user) return
      admin = true
    } catch {}
    if (account !== user) return
    return next(null, user)
  })
}
export const login = (value, password) => {
  const email = workEmail(value)
  if (!email) throw Error('Invalid work email')
  return sdk.signInWithEmailAndPassword(auth, email, password)
}
// Use the project's hosted handler. Only the owner receives the reset code.
export const resetPassword = (value) =>
  requestReset(value, (email) => sdk.sendPasswordResetEmail(auth, email))
export const signOut = () => sdk.signOut(auth)
export function setHosted(v) {
  hosted = v === true
}
export async function hostedRead(data, signal) {
  if (location.hostname !== 'gabelebron.github.io')
    throw Error('Use the official planner to contact the hosted service.')
  const url = 'https://us-central1-' + firebaseConfig.projectId + '.cloudfunctions.net/signalplanRead'
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await account.getIdToken()) },
    body: JSON.stringify({ data }),
  })
  const body = await res.json()
  if (!res.ok || body.error)
    throw Error(body.error?.message || 'Team analysis failed. Ask the administrator to check the service.')
  return body.result
}
