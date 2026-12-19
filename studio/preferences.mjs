import { validHeights } from './heights.mjs'
import { account } from './team.mjs'
import { modelLabel } from './markers.mjs'
import { models, materials, defaults, useArea, effectiveGain } from './engine.mjs'
import { inFeet, fromFeet } from './units.mjs'

export const choices = {
  facility: {
    warehouse: 'Distribution warehouse',
    mixed: 'Warehouse & offices',
    office: 'Office',
    factory: 'Manufacturing',
    cold: 'Cold storage',
  },
  primaryDevice: {
    mixed: 'Mixed devices',
    zebra: 'Zebra handheld scanners',
    voice: 'Voice handsets',
    laptop: 'Laptops',
    vehicle: 'Vehicle terminals',
  },
  rackLoad: { 'Light rack': 'Light · 4 dB', 'Stocked rack': 'Stocked · 9 dB', 'Dense rack': 'Dense · 16 dB' },
  priority: { balanced: 'Whole floor', aisles: 'Warehouse aisles', zones: 'Priority areas' },
  redundancy: { single: 'One AP at target', dual: 'Aim for two APs' },
  model: Object.fromEntries(Object.keys(models).map((x) => [x, 'Aruba ' + modelLabel(x)])),
}
export const fallback = {
  facility: 'mixed',
  primaryDevice: 'mixed',
  rackLoad: 'Stocked rack',
  priority: 'balanced',
  redundancy: 'single',
  channelLimit: 100,
}
export const profiles = {
  warehouse: {
    height: 27,
    spacing: 70,
    rise: 30,
    primaryDevice: 'zebra',
    priority: 'aisles',
    rackLoad: 'Stocked rack',
  },
  mixed: {
    height: 20,
    spacing: 60,
    rise: 25,
    primaryDevice: 'mixed',
    priority: 'balanced',
    rackLoad: 'Stocked rack',
  },
  office: {
    height: 10,
    spacing: 45,
    rise: 15,
    primaryDevice: 'laptop',
    priority: 'balanced',
    rackLoad: 'Light rack',
  },
  factory: {
    height: 22,
    spacing: 55,
    rise: 28,
    primaryDevice: 'mixed',
    priority: 'balanced',
    rackLoad: 'Dense rack',
  },
  cold: {
    height: 22,
    spacing: 50,
    rise: 28,
    primaryDevice: 'zebra',
    priority: 'aisles',
    rackLoad: 'Dense rack',
  },
}
// Suggested client budgets are adjustable design assumptions, not device specifications.
export const clientAssumptions = {
  mixed: [14, 4],
  zebra: [12, 4],
  voice: [12, 5],
  laptop: [14, 3],
  vehicle: [14, 7],
}
export const designKeys = [
  ...Object.keys(choices),
  'target',
  'height',
  'spacing',
  'rise',
  'client',
  'device',
  'gain',
  'channelLimit',
]
export const feetFields = ['height', 'spacing', 'rise', 'device', 'channelLimit']
export const preferences = (c) => ({
  ...Object.fromEntries(designKeys.map((k) => [k, c[k] ?? fallback[k] ?? defaults[k] ?? null])),
  byArea: useArea(c),
  ...(c.heights ? { heights: { ...c.heights } } : {}),
})
export const rackStyle = (cfg) => {
  const material = cfg.rackLoad ?? fallback.rackLoad
  return { material, loss: materials[material] }
}
export function checkDesign(c) {
  if (c.heights !== undefined && !validHeights(c.heights)) return false
  for (const [key, items] of Object.entries(choices)) {
    if (c[key] !== undefined && (typeof c[key] !== 'string' || !Object.hasOwn(items, c[key]))) return false
  }
  return (
    c.channelLimit === undefined ||
    (Number.isFinite(c.channelLimit) && c.channelLimit >= fromFeet(1) && c.channelLimit <= 100)
  )
}
export const notesOK = (text) =>
  typeof text === 'string' && text.length <= 1400 && !/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{8,}/i.test(text)
export function brief(p) {
  const c = preferences(p.cfg)
  const data = {}
  for (const [key, items] of Object.entries(choices)) data[key] = items[c[key]]
  for (const key of feetFields) data[key + 'Ft'] = inFeet(c[key], 2)
  if (c.heights) {
    delete data.heightFt
    delete data.riseFt
    for (const [k, name] of [
      ['warehouse', 'warehouseMountFt'],
      ['office', 'officeMountFt'],
      ['rack', 'rackTopFt'],
    ])
      if (Number.isFinite(c.heights[k])) data[name] = inFeet(c.heights[k])
  }
  const notes = p.instructions || ''
  // Ask for all printed classes even when not every row fits in the
  // response. Keep user notes intact within the existing service limit.
  const legend = 'Check every rack legend symbol. For each matching row use its printed height or the upper end of its range with units. Include each different height in checks as "[Type] rack legend gives [printed length or range with units]." Only use heights visible on this drawing.'
  const combined = [notes, legend].filter(Boolean).join('\n')
  return {
    ...data,
    targetDbm: c.target,
    clientEirpDbm: c.client,
    model: useArea(c) ? 'Office AP-635 / warehouse AP-634' : c.model,
    externalGainDbi: useArea(c) || c.model === 'AP-634' ? effectiveGain(c, 'AP-634') : null,
    additionalInstructions: combined.length <= 1400 ? combined : notes,
  }
}
const storageKey = () => 'signalplan.designDefaults.v1.' + (account?.uid || 'guest')
export function savedPreferences(limits) {
  try {
    const c = JSON.parse(localStorage.getItem(storageKey()))
    if (!c || !checkDesign(c) || !Object.hasOwn(models, c.model)) return
    for (const k of designKeys) {
      if (!limits[k] || (k === 'gain' && c[k] === null)) continue
      const [lo, hi] = limits[k]
      if (!Number.isFinite(c[k]) || c[k] < lo || c[k] > hi) return
    }
    return preferences(c)
  } catch {}
}
export function rememberPreferences(cfg) {
  if (cfg) localStorage.setItem(storageKey(), JSON.stringify(preferences(cfg)))
  else localStorage.removeItem(storageKey())
}
export function applyDesign(p, cfg, instructions, updateRacks = false) {
  Object.assign(p.cfg, preferences(cfg))
  p.instructions = instructions
  if (updateRacks) for (const r of p.racks) Object.assign(r, rackStyle(p.cfg))
  for (const r of p.suggestions?.racks || []) Object.assign(r, rackStyle(p.cfg))
}
