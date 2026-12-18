const workDomain = 'avantorsciences.com'

export function workEmail(value) {
  const email = String(value ?? '')
    .trim()
    .toLowerCase()
  const [local, domain, extra] = email.split('@')
  if (extra !== undefined || domain !== workDomain || !local || local.length > 64) return ''
  return /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/.test(local) ? email : ''
}

// A UI recipient filter for this planner, not an authorization boundary.
// Avoid embedding the directory in public pages. Firebase Auth checks account
// existence before delivery. Project authorization always uses server-side UIDs.
const recipients = new Set([
  '0e929721c7a9f5f37ac69c70ac99f42815e0286d01aae997dd19f0238d87f576',
  '210c3159785a04932126431f3e6e6bc2aa0ef95b0c6c5c0379609ac675a4606d',
  '6c7bb92c21ac1630f01b9ec2a27efce6a0bd124b2e3e0ff5894c31ea91429746',
  '93918286a67c9f2342bfa3fe02393b484002123f060479d41061c8ffc6631e6f',
])

export async function recipientDigest(email) {
  const bytes = new TextEncoder().encode('SignalPlan/recovery/v1/' + workEmail(email))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function requestReset(value, send, approved = recipients) {
  const email = workEmail(value)
  if (!email || !approved.has(await recipientDigest(email))) return
  try {
    await send(email)
  } catch (e) {
    // Keep account-specific outcomes indistinguishable, including on older projects.
    if (!['auth/user-not-found', 'auth/user-disabled', 'auth/invalid-email'].includes(e.code)) throw e
  }
}
