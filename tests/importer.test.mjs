import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pdfLabels,
  parseLength,
  uniqueReferences,
  scaleEvidence,
  readDimensions,
} from '../studio/dimensions.mjs'
import { planPanel, omitDimensionLines } from '../studio/sheet.mjs'
import { makePlan, validate } from '../studio/imports.mjs'
import { observations } from '../studio/analysis.mjs'
import { createBridge, requestBody } from '../scripts/signalplan-ai.mjs'

const point = (x, y) => ({ x, y })
const ref = (label, x, y, u, v, origin = 'PDF') => ({ label, a: point(x, y), b: point(u, v), origin })
test('parse explicit architectural and metric lengths and reject unrelated labels', () => {
  for (const [label, metres] of [
    ['49′-9″', 49.75 * 0.3048],
    ['12\' 4 1/2"', 12.375 * 0.3048],
    ['60 ft', 60 * 0.3048],
    ['42"', 42 * 0.0254],
    ['5,200 mm', 5.2],
    ['5.6 m', 5.6],
  ])
    assert.ok(Math.abs(parseLength(label) - metres) < 1e-7, label)
  for (const s of [
    '12',
    '104 A',
    '1:100',
    '2,402 S.F.',
    "12' TYP.",
    '1/4" = 1 ft',
    '3 ft²',
    '12\'-14"',
    '-2"',
    '0 ft',
    '20 ft × 50 ft',
    '<b>5 m</b>',
  ])
    assert.equal(parseLength(s), null, s)
})
test('rendered PDF label sets correct direction and joins adjacent text fragments', () => {
  const items = [
    { str: "30'", width: 16, height: 9, transform: [9, 0, 0, 9, 25, 70] },
    { str: '-6"', width: 12, height: 9, transform: [9, 0, 0, 9, 41, 70] },
  ]
  const [r] = pdfLabels(items, { transform: [0, 2, 2, 0, 0, 0] })
  assert.equal(r.label, '30\'-6"')
  assert.equal(r.vertical, true)
  assert.equal(r.y, 78)
})
test('match printed line endpoints, including perpendicular labels, reject unticked walls', () => {
  const w = 800,
    h = 600,
    mask = new Uint8Array(w * h)
  for (let x = 50; x <= 650; x++) mask[100 * w + x] = 1
  const label = { label: '60 ft', x: 350, y: 90, w: 43, h: 12 }
  assert.equal(readDimensions({ mask, width: w, height: h }, [label], 'PDF').length, 0)
  for (let y = 88; y <= 110; y++) mask[y * w + 50] = mask[y * w + 650] = 1
  for (let y = 150; y <= 450; y++) if (y < 290 || y > 310) mask[y * w + 700] = 1
  for (let x = 690; x <= 710; x++) mask[150 * w + x] = mask[450 * w + x] = 1
  const refs = readDimensions(
    { mask, width: w, height: h },
    [label, { label: '30 ft', x: 700, y: 300, w: 43, h: 12 }],
    'PDF',
  )
  assert.deepEqual(refs, [ref('60 ft', 50, 100, 650, 100), ref('30 ft', 700, 150, 700, 450)])
})
test('independent PDF dimensions can agree while NTS, OCR, AI or conflicts stay in review', () => {
  const p = makePlan('Study', 950, 800)
  p.references = [ref('30 ft', 50, 30, 350, 30), ref('20 ft', 50, 45, 50, 245)]
  const ev = scaleEvidence(p)
  assert.equal(ev.auto, true)
  assert.ok(Math.abs(ev.ppm - 10 / 0.3048) < 1e-5)
  assert.equal(scaleEvidence({ ...p, scaleHint: { warning: 'variable or unscaled view' } }).auto, false)
  assert.equal(scaleEvidence({ ...p, scaleHint: { ratio: 100, ppm: 48 } }).auto, false)
  assert.equal(uniqueReferences([...p.references, ref('30 ft', 350, 30, 50, 30)]).length, 2)
  for (const origin of ['AI', 'OCR'])
    assert.equal(scaleEvidence({ ...p, references: p.references.map((t) => ({ ...t, origin })) }).auto, false)
  p.references.push(ref('20 ft', 40, 80, 480, 80))
  assert.equal(scaleEvidence(p).conflict, true)
  assert.equal(scaleEvidence(p).auto, false)
})
test('floor and rack elevation split only with a real page divider', () => {
  const mask = new Uint8Array(1000 * 680)
  const items = [
    { str: 'FLOOR PLAN', transform: [1, 0, 0, 1, 30, 550] },
    { str: 'Rack elevations', transform: [1, 0, 0, 1, 680, 200] },
  ]
  const vp = { convertToViewportPoint: (x, y) => [x, y] }
  const raster = { mask, width: 1000, height: 680 }
  assert.equal(planPanel(raster, items, vp), null)
  for (let y = 0; y < 680; y++) mask[y * 1000 + 550] = 1
  const frame = planPanel(raster, items, vp)
  assert.ok(frame.x + frame.w < 550)
  const walls = [ref('', 10, 5, 790, 5), ref('', 10, 50, 790, 50), ref('', 10, 590, 790, 590)]
  const clean = omitDimensionLines({ walls, racks: [] }, [ref('65 ft', 10, 5, 790, 5)], 800, 600)
  assert.equal(clean.walls.length, 2)
  assert.equal(clean.outline[0].y, 50)
})
test('model output is bounded, duplicate marks are removed, and unlabelled closets are rejected', () => {
  const p = makePlan('Study', 1800, 1200)
  p.image = 'data:image/png;base64,QUJD'
  const line = ref('52 ft', 100, 200, 500, 200)
  const { references, suggestions } = observations(p, {
    dimensions: [line, ref('1244', 50, 50, 998, 50)],
    walls: [line, line],
    racks: [line],
    closets: [
      { position: point(20, 60), kind: 'MDF' },
      { position: point(300, 90), kind: 'office' },
      { position: point(1001, 500), kind: 'IDF' },
    ],
  })
  assert.equal(references[0].origin, 'AI')
  assert.deepEqual(references[0].b, point(900, 240))
  assert.equal(references.length, 1)
  assert.equal(suggestions.rooms.length, 1)
  assert.equal(suggestions.walls.length, 1)
  assert.equal(suggestions.racks.length, 0)
  assert.equal(p.walls.length, 0)
  validate({ ...p, references, suggestions })
  assert.throws(() => validate({ ...p, references: [ref('<i>5 ft</i>', 10, 100, 20, 600)] }))
})
test('bridge rejects the wrong site, missing pairing and remote image URLs, and forwards only a paired image', async () => {
  let received
  const server = createBridge({
    code: '12345678',
    analyze: async (image) => {
      received = image
      return { dimensions: [] }
    },
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const post = async (path, token, image, origin = 'https://gabelebron.github.io') => {
      const http = await import('node:http')
      const body = JSON.stringify({ image })
      return new Promise((resolve, reject) => {
        const r = http.request(
          {
            host: '127.0.0.1',
            port: server.address().port,
            path,
            method: 'POST',
            headers: {
              Host: '127.0.0.1:8765',
              Origin: origin,
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
            },
          },
          (res) => {
            let text = ''
            res.on('data', (chunk) => (text += chunk))
            res.on('end', () => resolve({ status: res.statusCode, ...JSON.parse(text) }))
          },
        )
        r.on('error', reject)
        r.end(body)
      })
    }
    const example = 'data:image/png;base64,QUJD'
    assert.equal((await post('/pair', '12345678', null, 'https://example.com')).status, 403)
    assert.equal((await post('/pair', '00000000', null)).status, 403)
    assert.equal((await post('/read', '', example)).status, 401)
    const { session } = await post('/pair', '12345678')
    assert.equal(session.length, 64)
    assert.equal((await post('/read', session, 'https://example.com')).status, 400)
    assert.equal(received, undefined)
    assert.equal((await post('/read', session, example)).status, 200)
    assert.equal(received, example)
    const data = requestBody(received)
    assert.equal(data.store, false)
    assert.equal(data.text.format.strict, true)
    assert.equal(data.input[0].content[1].image_url, example)
  } finally {
    server.close()
  }
})
