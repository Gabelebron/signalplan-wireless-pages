import { createServer } from 'node:http'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomInt, randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'

import { askOpenAI, contextForAI, validImage } from '../backend/engineering.mjs'
export { requestBody } from '../backend/engineering.mjs'

const origin = 'https://gabelebron.github.io'
const port = 8765
const maxSize = 12500000

// The only client credential is a session token. No key, image or result is written to disk.
export function createBridge({ code, analyze, allowedOrigin = origin }) {
  let session,
    tries = 0,
    running = false,
    last = 0
  return createServer(async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (req.headers.host !== '127.0.0.1:' + port || req.headers.origin !== allowedOrigin)
      return reply(403, { error: 'Unexpected site.' })
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin)
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
      return reply(400, { error: 'Expected JSON.' })
    if (req.url === '/pair') {
      if (tries >= 6) return reply(403, { error: 'Restart the helper to get a new code.' })
      if (req.headers.authorization !== 'Bearer ' + code) {
        tries++
        return reply(403, { error: 'Check the eight digits in the helper window.' })
      }
      session = randomBytes(32).toString('hex')
      tries = 0
      return reply(200, { session, protocol: 2 })
    }
    if (req.url !== '/read' || !session || req.headers.authorization !== 'Bearer ' + session)
      return reply(401, { error: 'Reconnect the local helper.' })
    if (running || Date.now() - last < 3000)
      return reply(429, { error: 'One drawing at a time. Try again in a few seconds.' })
    if (!Number(req.headers['content-length']) || Number(req.headers['content-length']) > maxSize)
      return reply(413, { error: 'Choose a smaller floor image.' })
    running = true
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const timer = setTimeout(() => controller.abort(), 230000)
    try {
      req.setEncoding('utf8')
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > maxSize) return reply(413, { error: 'Image too large.' })
      }
      const { image, brief } = JSON.parse(raw)
      if (!validImage(image)) return reply(400, { error: 'Expected a floor image.' })
      let design
      try {
        design = contextForAI(brief)
      } catch {
        return reply(400, { error: 'Check your design instructions.' })
      }
      last = Date.now()
      const result = await analyze(image, controller.signal, design)
      return reply(200, result)
    } catch (e) {
      const msg = /^(Check (the|your) OpenAI|This API project|OpenAI could not|No complete result)/.test(
        e.message,
      )
        ? e.message
        : 'The analysis could not finish. Check the connection or try a smaller drawing.'
      return reply(502, { error: msg })
    } finally {
      clearTimeout(timer)
      running = false
    }
  })
}
// The secret travels through anonymous pipes, never command-line arguments.
export function windowsKey(input, protect) {
  const command =
    "$ErrorActionPreference='Stop'; [void][Reflection.Assembly]::LoadWithPartialName('System.Security'); $raw=[Console]::In.ReadToEnd(); $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; " +
    (protect
      ? '$b=[Text.Encoding]::UTF8.GetBytes($raw); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,$scope)))'
      : '$b=[Convert]::FromBase64String($raw); [Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,$scope)))')
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    input,
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.status !== 0 || !result.stdout)
    throw Error('Windows could not open the saved key. Use Forget saved key.cmd to reset it.')
  return result.stdout
}
async function start() {
  console.log(
    'SignalPlan  |  Private OpenAI connection\nKeep this window open while you use the planner. Close it to disconnect.',
  )
  const storage =
    process.platform === 'win32' && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'SignalPlan', 'openai.dpapi')
      : null
  if (process.argv.includes('--forget')) {
    if (storage && existsSync(storage)) unlinkSync(storage)
    console.log('Saved key cleared. Close any running helper to clear its memory.')
    return
  }
  let key = process.env.OPENAI_API_KEY?.trim(),
    entered = false
  if (!key && storage && existsSync(storage)) {
    key = windowsKey(readFileSync(storage, 'utf8'), false)
    console.log('Loaded your encrypted Windows key.')
  }
  if (!key) {
    if (!process.stdin.isTTY) throw Error('Run this helper in a terminal.')
    const muted = new Writable({
      write(chunk, encoding, done) {
        done()
      },
    })
    const prompt = createInterface({ input: process.stdin, output: muted, terminal: true })
    process.stdout.write('Paste your OpenAI API key and press Enter (hidden): ')
    try {
      key = (await prompt.question('')).trim()
      entered = true
    } finally {
      prompt.close()
      console.log('')
    }
  }
  if (!key || !key.startsWith('sk-') || /\s/.test(key)) throw Error('Enter a valid OpenAI API key.')
  if (entered && storage) {
    const remember = createInterface({ input: process.stdin, output: process.stdout })
    try {
      if (
        /^y(es)?$/i.test(
          (await remember.question('Remember this key encrypted for your Windows account? [y/N] ')).trim(),
        )
      ) {
        const encrypted = windowsKey(key, true)
        mkdirSync(dirname(storage), { recursive: true })
        writeFileSync(storage, encrypted, { mode: 0o600 })
        console.log('Remembered. Use Forget saved key.cmd to remove it.')
      }
    } finally {
      remember.close()
    }
  }
  const code = String(randomInt(10000000, 100000000))
  let requests = 0
  const server = createBridge({
    code,
    analyze: (image, signal, brief) => {
      if (++requests > 30)
        throw Error(
          'This API project reached the helper limit of 30 analyses. Restart the helper to reset it.',
        )
      console.log('Starting team analysis', requests, 'of 30 for this session.')
      return askOpenAI(image, key, signal, brief)
    },
  })
  server.on('error', () => {
    console.error('Port 8765 is busy. Check for an existing helper window.')
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.log('In SignalPlan choose Analyze with OpenAI. Enter this pairing code:', code)
    console.log('Signed-in teammates can now request paid analyses while your host tab is connected.')
    console.log('Press Ctrl+C or close this window to stop.')
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  start().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
