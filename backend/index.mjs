import { initializeApp } from 'firebase-admin/app'
import { getDatabase } from 'firebase-admin/database'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { defineSecret } from 'firebase-functions/params'
import { askOpenAI, contextForAI, validImage } from './engineering.mjs'

const key = defineSecret('SIGNALPLAN_OPENAI_API_KEY')
const db = getDatabase(initializeApp())
const serviceOrigin = 'https://gabelebron.github.io'
export const signalplanRead = onCall(
  {
    region: 'us-central1',
    secrets: [key],
    cors: [serviceOrigin],
    timeoutSeconds: 250,
    memory: '512MiB',
    minInstances: 0,
    maxInstances: 2,
    concurrency: 3,
  },
  async (request) => {
    // Callable authentication verifies the Firebase ID token. The live database
    // rules decide membership, including any future revocation, on every call.
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in first.')
    const token = request.rawRequest.headers.authorization
    if (!token || !token.startsWith('Bearer ')) throw new HttpsError('unauthenticated', 'Sign in again.')
    const membership = new URL(
      'https://avantor-site-budget-planner-default-rtdb.firebaseio.com/signalplan/migrated.json',
    )
    membership.searchParams.set('auth', token.slice(7))
    const allowed = await fetch(membership, { redirect: 'error', signal: AbortSignal.timeout(8000) })
      .then((r) => r.ok)
      .catch(() => false)
    if (!allowed) throw new HttpsError('permission-denied', 'SignalPlan team membership is required.')
    if (!key.value()?.startsWith('sk-'))
      throw new HttpsError('failed-precondition', 'Ask the administrator to check the service key.')
    if (request.data?.check === true) return { ready: true, model: 'gpt-6.3-astra' }
    if (!validImage(request.data?.image)) throw new HttpsError('invalid-argument', 'Check the floor image.')
    let context
    try {
      context = contextForAI(request.data.brief)
    } catch {
      throw new HttpsError('invalid-argument', 'Check the site instructions.')
    }
    const date = new Date().toISOString().slice(0, 10)
    const quota = await db
      .ref('signalplan/usage/' + date)
      .transaction((used) => (Number(used) >= 30 ? undefined : (Number(used) || 0) + 1))
    if (!quota.committed)
      throw new HttpsError(
        'resource-exhausted',
        'The team reached 30 requests today. The limit resets at midnight UTC.',
      )
    try {
      return await askOpenAI(request.data.image, key.value(), AbortSignal.timeout(230000), context)
    } catch (e) {
      throw new HttpsError(
        'unavailable',
        /^(Check your OpenAI|This API project|No complete result)/.test(e.message)
          ? e.message
          : 'Check team API access, the key and the floor image.',
      )
    }
  },
)
