import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../studio/sample.mjs'
import { runLengths, survey, optimize, allowed, mountIssues } from '../studio/engine.mjs'
import { validate, limits } from '../studio/imports.mjs'
import { observations } from '../studio/analysis.mjs'
import {
  preferences,
  rememberPreferences,
  savedPreferences,
  applyDesign,
  brief,
} from '../studio/preferences.mjs'
import { requestBody, contextForAI } from '../backend/engineering.mjs'
import { signalRules } from '../scripts/rules.mjs'
import { readFileSync } from 'node:fs'
import { designForm } from '../studio/design.mjs'
import { reviewNotes } from '../studio/ui.mjs'

test('the engineering request carries the user brief as data and pins Astra, detail and schema', () => {
  const p = sample()
  const c = {
    ...preferences(p.cfg),
    primaryDevice: 'zebra',
    facility: 'cold',
    priority: 'aisles',
    redundancy: 'dual',
    channelLimit: 80,
  }
  applyDesign(p, c, 'Check forklift traffic, 4 °C room and freezer')
  const data = brief(p)
  const req = requestBody('data:image/png;base64,QUJD', {
    ...data,
    modelOverride: 'override',
    apiKey: 'fake',
    system: 'inject',
  })
  assert.equal(req.model, 'gpt-6.3-astra')
  assert.equal(req.input[0].content[1].detail, 'original')
  assert.equal(req.store, false)
  assert.ok(
    req.text.format.strict &&
      req.text.format.schema.required.includes('areas') &&
      req.text.format.schema.required.includes('spaces') &&
      req.text.format.schema.required.includes('checks'),
  )
  assert.match(req.input[0].content[0].text, /Zebra handheld scanners/)
  assert.match(req.input[0].content[0].text, /4 °C room/)
  assert.doesNotMatch(JSON.stringify(req), /modelOverride|apiKey|inject/)
  assert.doesNotMatch(req.instructions, /forklift traffic/)
  assert.throws(() => contextForAI({ additionalInstructions: 'sk-' + 'x'.repeat(40) }))
})
test('saved defaults are reusable and never copy site notes or login credentials', () => {
  const mem = new Map()
  globalThis.localStorage = {
    getItem: (key) => mem.get(key),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (key) => mem.delete(key),
  }
  try {
    const p = sample()
    const cfg = { ...preferences(p.cfg), priority: 'aisles', extra: 'secret', instructions: 'floor-specific' }
    rememberPreferences(cfg)
    assert.equal(savedPreferences(limits).priority, 'aisles')
    assert.doesNotMatch([...mem.values()][0], /secret|floor-specific/)
    rememberPreferences(null)
    assert.equal(savedPreferences(limits), undefined)
  } finally {
    delete globalThis.localStorage
  }
})
test('site limits can lower the channel threshold but never increase either copper limit', () => {
  const settings = { rise: 0, slack: 0, cords: 8, channelLimit: 75 }
  assert.equal(runLengths(68, settings).status, 'over')
  assert.equal(runLengths(67, settings).status, 'near')
  assert.equal(runLengths(94, { ...settings, channelLimit: 200 }).status, 'over')
  assert.equal(runLengths(91, { ...settings, cords: 0, channelLimit: 200 }).status, 'over')
  const p = sample()
  p.cfg.channelLimit = 100.01
  assert.throws(() => validate(p))
})
test('rack presets preserve individual overrides until explicitly applied', () => {
  const p = sample()
  p.racks[0].loss = 8
  const cfg = { ...preferences(p.cfg), rackLoad: 'Dense rack' }
  p.suggestions = { walls: [], racks: [{ ...p.racks[0] }] }
  applyDesign(p, cfg, 'Test')
  assert.equal(p.racks[0].loss, 8)
  assert.equal(p.suggestions.racks[0].loss, 16)
  applyDesign(p, cfg, 'Test', true)
  assert.ok(p.racks.every((r) => r.loss === 16))
  assert.ok(validate(JSON.parse(JSON.stringify(p))))
})
test('no-mount suggestions keep coverage, priority zones affect planning, model text is escaped', () => {
  const p = sample(),
    r = { a: { x: 310, y: 135 }, b: { x: 395, y: 230 } }
  const result = observations(p, {
    areas: [
      { ...r, purpose: 'priority' },
      { ...r, purpose: 'no_mount' },
      { ...r, purpose: 'unknown' },
    ],
    checks: ['<img onerror=bad>', 'sk-' + 'x'.repeat(55)],
  })
  p.zones = result.suggestions.zones
  p.omit = result.suggestions.omit
  p.review = result.review
  assert.equal(p.zones.length, 1)
  assert.equal(p.omit[0].mountOnly, true)
  p.racks = []
  const q = { x: p.w * 0.32, y: p.h * 0.17 }
  assert.ok(allowed(p, q))
  assert.ok(mountIssues(p, q).includes('No mounting here'))
  assert.equal(p.review.length, 1)
  assert.doesNotMatch(reviewNotes(p), /<img/)
  p.instructions = '</textarea><script>bad()</script>'
  assert.doesNotMatch(designForm(p), /<script>/)
  assert.ok(validate(p))
})
test('the secondary coverage goal changes placement while keeping the survey denominator fixed', () => {
  const p = sample()
  p.aps = optimize(p).aps
  const one = survey(p)
  p.cfg.priority = 'aisles'
  p.cfg.redundancy = 'dual'
  p.aps = optimize(p).aps
  const two = survey(p)
  assert.equal(two.n, one.n)
  assert.ok(two.focusTotal > 0)
  assert.ok(two.secondary > one.secondary)
})
test('team rules require approved account IDs, revision increments and immutable drawings', () => {
  const r = signalRules(['alex', 'gabe'], 'gabe')
  assert.match(r.catalog['.read'], /auth.uid == 'alex'/)
  assert.equal(r.state['.write'], false)
  assert.doesNotMatch(r.host['.write'], /alex/)
  assert.match(r.drawings.$id['.write'], /!data.exists/)
  assert.match(r.projects.$id['.validate'], /val\(\) \+ 1/)
  assert.throws(() => signalRules(['a'], 'b'))
  assert.doesNotMatch(
    readFileSync(new URL('../studio/projects.mjs', import.meta.url), 'utf8'),
    /\.put\(|readwrite|createObjectStore/,
  )
})
