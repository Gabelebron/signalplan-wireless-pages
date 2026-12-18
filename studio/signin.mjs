import { login, resetPassword } from './team.mjs'
import { workEmail } from './access.mjs'

const $ = (id) => document.getElementById(id)
const form = $('signin')
const email = $('workEmail')
const password = $('password')
const submit = $('loginButton')
const warning = $('loginWarning')
const views = {
  login: ['Team sign-in', 'Sign in to open your team’s shared floor plans.', 'Sign in'],
  reset: [
    'Reset your password',
    'Enter your work email. Your new password will apply to all Avantor planners that use this account.',
    'Send reset link',
  ],
  sent: [
    'Check your email',
    'If this address belongs to an approved account, you’ll receive a reset link from the Avantor planner. Check your spam folder if needed. After resetting your password, return here to sign in.',
    'Back to sign in',
  ],
}
let view = 'login'
let lastRequest

function mask(hidden) {
  password.type = hidden ? 'password' : 'text'
  const label = hidden ? 'Show password' : 'Hide password'
  $('revealPassword').title = label
  $('revealPassword').setAttribute('aria-label', label)
  $('eyeSlash').toggleAttribute('hidden', hidden)
}
function busy(message) {
  submit.textContent = message || views[view][2]
  form.setAttribute('aria-busy', String(Boolean(message)))
  for (const button of form.querySelectorAll('button')) button.disabled = Boolean(message)
  email.readOnly = password.readOnly = Boolean(message)
}
function show(mode, message = '') {
  view = mode
  const [title, hint] = views[view]
  $('signTitle').textContent = title
  $('signHint').textContent = hint
  $('emailField').hidden = email.disabled = view === 'sent'
  $('passwordField').hidden = password.disabled = view !== 'login'
  $('returnToLogin').hidden = view !== 'reset'
  password.value = ''
  mask(true)
  warning.textContent = message
  busy()
}
export function showSignIn(message, active = true) {
  $('login').hidden = false
  show('login', message)
  if (!active) busy('Service unavailable')
}
export function openingWorkspace() {
  password.value = ''
  email.value = ''
  busy('Opening workspace…')
}

$('forgot').addEventListener('click', () => {
  show('reset')
  email.focus()
})
function back() {
  show('login')
  if (workEmail(email.value)) password.focus()
  else email.focus()
}
$('returnToLogin').addEventListener('click', back)
$('revealPassword').addEventListener('click', () => mask(password.type === 'text'))
form.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && view !== 'login' && !submit.disabled) back()
})
form.addEventListener('input', () => {
  warning.textContent = ''
  email.setCustomValidity('')
})
const formatHint = 'Enter your full @avantorsciences.com work email.'
email.addEventListener('invalid', () => {
  email.setCustomValidity(formatHint)
  warning.textContent = formatHint
})

async function recover(address) {
  // Smooth out quick local rejections and accidental repeat requests.
  const wait = new Promise((resolve) => setTimeout(resolve, 950))
  if (lastRequest?.address !== address || Date.now() - lastRequest.time >= 60_000) {
    await resetPassword(address)
    lastRequest = { address, time: Date.now() }
  }
  await wait
  show('sent')
  $('signTitle').focus()
}

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  if (submit.disabled) return
  if (view === 'sent') return back()
  const address = workEmail(email.value)
  if (!address) {
    warning.textContent = formatHint
    email.focus()
    return
  }
  email.value = address
  const pass = view === 'login' ? password.value : ''
  password.value = ''
  mask(true)
  warning.textContent = ''
  busy(view === 'reset' ? 'Requesting link…' : 'Signing in…')
  try {
    if (!navigator.onLine) throw Object.assign(Error('Offline'), { code: 'auth/network-request-failed' })
    if (view === 'reset') return await recover(address)
    if (pass.startsWith('sk-')) throw Error('key')
    await login(address, pass)
  } catch (e) {
    busy()
    if (e.message === 'key') warning.textContent = 'Use your planner password. Never enter an API key here.'
    else if (e.code === 'auth/network-request-failed')
      warning.textContent = 'Check your internet connection and try again.'
    else if (e.code === 'auth/too-many-requests')
      warning.textContent = 'Too many attempts. Please wait and try again.'
    else
      warning.textContent =
        view === 'reset'
          ? 'Couldn’t request a link right now. Try again later.'
          : 'Check your work email and password.'
    if (view === 'login') password.focus()
  }
})
