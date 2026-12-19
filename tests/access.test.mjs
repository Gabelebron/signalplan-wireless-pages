import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { recipientDigest, workEmail, requestReset } from '../studio/access.mjs'
import { login } from '../studio/team.mjs'
import { top } from '../studio/ui.mjs'
import { report } from '../studio/storage.mjs'
import { cable, checkAll } from '../studio/engine.mjs'
import { sample } from '../studio/sample.mjs'

const address = (id) => 'fixture' + id + '@avantorsciences.com'
const member = address(1)

test('only full work addresses are accepted, regardless of case or surrounding spaces', () => {
  assert.equal(workEmail(' ' + member.toUpperCase() + ' '), member)
  for (const invalid of [
    null,
    '',
    'fixture1',
    'x@domain.test',
    member + '.test',
    'x@' + member,
    'fixture 1@avantorsciences.com',
    '@avantorsciences.com',
    'x..y@avantorsciences.com',
  ]) {
    assert.equal(workEmail(invalid), '')
    assert.throws(() => login(invalid, 'sample'), /Invalid work email/)
  }
})

test('a reset requests one matching mailbox only, without disclosing unapproved or removed accounts', async () => {
  const approvals = new Set(await Promise.all([1, 2, 3, 4].map((i) => recipientDigest(address(i)))))
  const sent = []
  const sender = async (email) => {
    sent.push(email)
  }
  for (const value of ['fixture1', 'other@example.com', address(5), 'fixture1+other@avantorsciences.com']) {
    assert.equal(await requestReset(value, sender, approvals), undefined)
  }
  assert.deepEqual(sent, [])
  for (let i = 1; i <= 4; i++) {
    assert.equal(await requestReset('  ' + address(i).toUpperCase(), sender, approvals), undefined)
    assert.equal(sent.length, i)
    assert.equal(sent.at(-1), address(i))
  }
  for (const code of ['auth/user-not-found', 'auth/user-disabled']) {
    assert.equal(
      await requestReset(
        member,
        async () => {
          throw { code }
        },
        approvals,
      ),
      undefined,
    )
  }
  await assert.rejects(
    requestReset(
      member,
      async () => {
        throw Error('offline')
      },
      approvals,
    ),
    /offline/,
  )
})

test('the public UI uses work email and password recovery, with no account directory in the page', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const access = readFileSync(new URL('../studio/access.mjs', import.meta.url), 'utf8')
  assert.match(page, /id="workEmail"\s+type="email"/)
  assert.match(page, /Forgot password\?/)
  assert.doesNotMatch(page, /username/i)
  assert.doesNotMatch(access, /[\w.+-]+@avantorsciences\.com/i)
  const fingerprints = access.match(/'[0-9a-f]{64}'/g)
  assert.equal(new Set(fingerprints).size, 4)
  assert.match(page, /alt="Avantor"/)
})

test('the planner and all three report sections use the Avantor logo', () => {
  const plan = sample()
  const state = { wires: plan.aps.map((a) => cable(plan, a)), issues: checkAll(plan) }
  const paper = {}
  let prints = 0
  globalThis.document = { getElementById: (id) => id === 'paper' && paper }
  globalThis.window = { print: () => prints++ }
  try {
    assert.match(top(plan, state), /alt="Avantor"/)
    report(plan, state)
    assert.equal(prints, 1)
    assert.equal(paper.innerHTML.match(/alt="Avantor"/g)?.length, 3)
    assert.match(paper.innerHTML, /Copper routes/)
    assert.match(paper.innerHTML, /9\.8 ft loops/)
    assert.match(paper.innerHTML, /5\.0 ft total for patch cords at both ends of each run/)
    assert.match(paper.innerHTML, /AP and cable schedule/)
  } finally {
    delete globalThis.document
    delete globalThis.window
  }
})
