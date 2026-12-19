import { account, admin, value, path, sdk } from './team.mjs'
import { mapName, projectId } from './maps.mjs'
import { sharedRead } from './projects.mjs'
import { esc, btn, note } from './ui.mjs'
import { takeoff } from './takeoff.mjs'
import { openPdf } from './imports.mjs'
import { editions, verifyGuide, guidePath, encodeGuide, readGuide, summarize, handoffPages } from './vendor-guide.mjs'

export function installGuides({ modal, dialog, current }) {
  if (!admin) return
  dialog('Cabling standards',
    '<div class="aiSetup"><p>Install the two prepared PDF editions for signed-in teammates. Only matching guides are accepted. This leaves all maps unchanged.</p>' +
    '<label>Vendor guide PDFs<input class="wide" type="file" multiple accept="application/pdf,.pdf" id="guideInput"></label>' +
    '<p id="guideStatus" role="status">Select one or both editions.</p>' +
    '<button id="installGuides" class="wide primary" disabled>Install for team</button></div>')
  const input = modal.querySelector('#guideInput')
  const button = modal.querySelector('#installGuides')
  const status = modal.querySelector('#guideStatus')
  const active = () => input.isConnected && current() && admin
  let selected = []
  input.onchange = async () => {
    button.disabled = input.disabled = true
    try {
      const files = [...input.files]
      if (!files.length || files.length > 2 || files.some(f => f.size > 10000000)) throw Error('Choose one or both prepared PDF editions.')
      selected = await Promise.all(files.map(async f => {
        const bytes = new Uint8Array(await f.arrayBuffer())
        return { key: await verifyGuide(bytes), bytes }
      }))
      if (new Set(selected.map(x => x.key)).size !== files.length) throw Error('Choose each edition once.')
      status.textContent = 'Verified · ' + selected.map(g => editions[g.key].title).join(' and ')
      button.disabled = false
    } catch (e) { status.textContent = e.message }
    finally { input.disabled = false }
  }
  button.onclick = async () => {
    button.disabled = input.disabled = true
    status.textContent = 'Checking team copies…'
    try {
      for (const { key, bytes } of selected) {
        if (!active()) return
        const existing = await readGuide(key, value)
        if (!active()) return
        if (!existing) {
          status.textContent = 'Installing ' + editions[key].title + '…'
          await sdk.set(path(guidePath(key)), encodeGuide(bytes))
          if (!await readGuide(key, value)) throw Error('Check the connection and try again.')
        }
      }
      status.textContent = 'Installed and verified · ' + selected.map(g => editions[g.key].title).join(' and ')
    } catch { status.textContent = 'Could not verify installation. Reconnect and choose the prepared editions again.' }
    finally { input.disabled = false }
  }
}

export function reviewMaps(plan, revision, records) {
  const list = revision ? records.filter(r => !r.trashed && projectId(r) === projectId(plan)) : []
  const here = list.find(r => r.id === plan.key)
  if (revision && here?.revision !== revision) throw Error('The team changed this map. Reopen the current version before exporting.')
  return [{ id: plan.key, revision, name: mapName(plan), aps: plan.aps.length },
    ...list.filter(r => r.id !== plan.key).map(r => ({ ...r, name: mapName(r) }))]
}

// Stage a user-selected save. A stale selection must never replace the destination.
export async function writeHandoff(handle, file, check) {
  check()
  const stream = await handle.createWritable()
  try {
    await stream.write(file)
    check()
    await stream.close()
  } catch (e) {
    await stream.abort().catch(() => {})
    throw e
  }
  const copy = await handle.getFile()
  if (copy.size !== file.size) throw Error('Incomplete save')
  return copy.name
}

export async function reviewHandoff({ modal, dialog, current }, base, revision, state) {
  const choices = reviewMaps(base, revision, state().maps)
  const owner = account
  const hasLayout = choices.some(r => r.aps)
  dialog('Review cabling handoff',
    '<section class="handoff"><h3>' + esc(base.name) + '</h3>' +
    '<p>Include the maps you want in one vendor PDF.</p><div class="handoffMaps">' +
    choices.map((r,i) => '<label><input type="checkbox" value="' + i + '" ' +
      (r.aps ? 'checked' : 'disabled') + '><span>' + esc(r.name) + '</span><small>' +
      (r.aps ? r.aps + (r.aps === 1 ? ' AP' : ' APs') : 'No applied APs') + '</small></label>').join('') +
    '</div><div id="jobInfo" role="status"></div><div class="handoffActions">' +
    btn('export','ArrowLeft','Export options','ghost') +
    '<button id="getJob" disabled>Save full PDF</button>' +
    '<button class="primary" id="openJob" disabled>Open PDF</button></div>' +
    '<div id="jobSaved" role="status"></div>' +
    '<div id="jobSections" class="handoffSections" hidden></div>' +
    '<div id="guideView" hidden><div class="handoffNav"><button id="priorPage">Previous</button>' +
    '<select aria-label="Preview page" id="whichPage"></select><button id="nextPage">Next</button></div>' +
    '<canvas aria-label="Cabling handoff preview"></canvas></div></section>')
  const root = modal.querySelector('.handoff')
  const find = selector => root.querySelector(selector)
  const info = find('#jobInfo'), save = find('#getJob'), view = find('#guideView')
  const select = find('#whichPage'), back = find('#priorPage'), next = find('#nextPage')
  const active = () => current() && owner === account && root.isConnected
  const boxes = [...root.querySelectorAll('input')]
  const open = find('#openJob')
  const saved = find('#jobSaved'), sections = find('#jobSections')
  let generation = 0, pdf, report, task, paint = 0, chosen = []
  const release = () => {
    paint++
    task?.cancel()
    task = null
    pdf?.destroy?.().catch(() => {})
    pdf = report = null
    open.disabled = save.disabled = true
    open.textContent = 'Open PDF'
    saved.textContent = ''
    sections.hidden = true
  }
  const cleanup = () => {
    if (active()) return
    observer.disconnect()
    modal.removeEventListener('close', cleanup)
    release()
  }
  const observer = new MutationObserver(cleanup)
  observer.observe(modal, { childList: true })
  modal.addEventListener('close', cleanup)
  function checkRevision() {
    const s = state()
    if (s.pending || s.revision !== revision || (revision && chosen.some(item =>
      !s.maps.some(r => r.id === item.id && r.revision === item.revision && !r.trashed))))
      throw Error('A selected map changed. Reopen it and review the latest job before downloading.')
  }
  async function display(n) {
    if (!pdf || !active()) return
    const request = ++paint
    task?.cancel()
    select.value = String(n)
    back.disabled = n <= 1
    next.disabled = n >= pdf.numPages
    try {
      const page = await pdf.getPage(n)
      if (!active() || request !== paint) return
      const v = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(1580 / v.width, 1700 / v.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      canvas.setAttribute('aria-label', 'PDF preview page ' + n)
      task = page.render({ canvasContext: canvas.getContext('2d'), viewport })
      await task.promise
      if (active() && request === paint) find('canvas').replaceWith(canvas)
    } catch {
      if (active() && request === paint) {
        view.hidden = true
        info.insertAdjacentHTML('beforeend',note('Preview unavailable. Download the PDF to review the file.', 'warn'))
      }
    }
  }
  select.onchange = () => display(+select.value)
  back.onclick = () => display(+select.value - 1)
  next.onclick = () => display(+select.value + 1)
  async function deliver(inTab) {
    if (!active() || !report) return
    const file = report
    saved.textContent = ''
    try {
      checkRevision()
      if (!inTab && typeof window.showSaveFilePicker === 'function') {
        save.disabled = true
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: file.name,
            types: [{ description: 'Complete cabling handoff', accept: { 'application/pdf': ['.pdf'] } }],
          })
          if (!active() || report !== file) return
          const name = await writeHandoff(handle, file, () => {
            if (!active() || report !== file) throw Error('Selection changed')
            checkRevision()
          })
          if (active() && report === file) saved.textContent = 'Saved ' + name + ' · ' + pdf.numPages + ' pages.'
          return
        } catch (e) {
          if (!active() || report !== file) return
          if (e.name === 'AbortError') {
            saved.textContent = 'No file saved. Choose Open PDF to print or save all ' + pdf.numPages + ' pages from the viewer.'
            return
          }
          checkRevision()
          if (e.name !== 'SecurityError' && e.name !== 'NotAllowedError') {
            saved.textContent = 'Could not confirm the save. Use Open PDF to review and save the full document.'
            return
          }
        } finally { if (active() && report === file) save.disabled = false }
      }
      const link = document.createElement('a')
      const url = URL.createObjectURL(report)
      link.href = url
      if (inTab) {
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      } else {
        link.download = report.name
        saved.textContent = 'Download requested. If it does not finish, choose Open PDF to save from the viewer.'
      }
      root.append(link)
      try { link.click() } finally {
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 60000)
      }
    } catch (e) {
      open.disabled = save.disabled = true
      info.innerHTML = note(esc(e.message), 'warn')
    }
  }
  open.onclick = () => deliver(true)
  save.onclick = () => deliver(false)
  // The compiled bytes are both the review and the download. Cancel stale
  // previews on a scope change, close, sign-out or replacement of the modal.
  const guides = new Map()
  const maps = new Map()
  async function refresh() {
    const id = ++generation
    const live = () => id === generation && active()
    release()
    view.hidden = true
    const selected = boxes.filter(b => b.checked).map(b => choices[+b.value])
    if (!selected.length) {
      info.innerHTML = note(hasLayout ? 'Select at least one map.' : 'Place APs or apply a layout before exporting. A preview alone is not saved.', 'warn')
      return
    }
    info.textContent = 'Checking maps and AP assignments…'
    try {
      chosen = selected
      checkRevision()
      const floors = []
      for (const item of selected) {
        const { id, revision: version } = item
        if (!maps.has(id)) {
          const data = id === base.key ? { plan: base, revision } : await sharedRead(id)
          if (!live()) return
          if (data.revision !== version || projectId(data.plan) !== projectId(base))
            throw Error('A selected map was updated. Reopen the project and try again.')
          maps.set(id, { ...takeoff(data.plan), project: base.name })
        }
        item.title = maps.get(id).title
        floors.push(maps.get(id))
      }
      if (!live()) return
      const { key, count, mdfs, idfs, totals, unchecked, over, crossings } = summarize(floors)
      const entry = editions[key]
      const warnings = [
        !mdfs && 'No MDF marked on the selected maps.',
        unchecked && unchecked + ' cable lengths pending.',
        over && over + ' over the cable limit.',
        crossings && crossings + ' routes cross a wall or rack.',
        floors.some(d => d.rows.some(r => r.outside)) && 'Check paths outside the marked coverage boundary.',
        unchecked && 'Add a scale and an equipment room to show all cable paths.',
      ].filter(Boolean)
      info.innerHTML = '<div class="handoffFacts"><b>' + count + (count === 1 ? ' AP' : ' APs') +
        '</b><span>' + mdfs + (mdfs === 1 ? ' MDF' : ' MDFs') + (idfs ? ' · ' + idfs + (idfs === 1 ? ' IDF' : ' IDFs') : '') + '</span><span>' +
        entry.title + '</span></div>' + Object.entries(totals).map(([m,n]) => esc(m) + ' × ' + n).join(' &nbsp; · &nbsp; ') +
        (warnings.length ? note(warnings.join(' '), 'warn') : '') +
        '<p id="jobProgress">Preparing Avantor vendor standards and field sheets…</p>'
      if (!guides.has(key)) {
        const guide = await readGuide(key, value)
        if (!live()) return
        if (!guide) throw Error('The ' + entry.title + ' edition is missing. Ask the team administrator to install it under Team → Cabling standards.')
        guides.set(key, guide)
      }
      const { vendorPdf } = await import('./cabler.mjs')
      if (!live()) return
      const file = await vendorPdf(floors, guides.get(key))
      if (!live()) return
      checkRevision()
      const title = chosen.length === 1 ? chosen[0].title : base.name
      const pages = handoffPages(floors)
      const ready = new File([file], handoffName(title,pages.length), { type: 'application/pdf' })
      const result = await openPdf(ready)
      if (!live()) { await result.destroy?.(); return }
      if (result.numPages !== pages.length) {
        await result.destroy?.()
        throw Error('The handoff is missing pages. Check the standards and try again.')
      }
      pdf = result
      checkRevision()
      report = ready
      find('#jobProgress').textContent = 'Avantor Standards Guide for Cabling Vendors included · ' + pdf.numPages + ' pages total'
      open.textContent = 'Open PDF · ' + pdf.numPages + ' pages'
      open.disabled = save.disabled = false
      select.innerHTML = pages.map(({ name }, i) => {
        const n = i + 1
        return '<option value="' + n + '">' + n + ' / ' + pdf.numPages + ' · ' + esc(name) + '</option>'
      }).join('')
      sections.replaceChildren()
      for (const [kind, title] of [['guide','Standards'],['overview','Job overview'],['plan','AP map'],['cabling','All paths'],['routes','By room'],['record','Records']]) {
        const index = pages.findIndex(p => p.kind === kind)
        if (index < 0) continue
        const b = document.createElement('button')
        b.textContent = title + ' · ' + (index + 1)
        b.onclick = () => display(index + 1)
        sections.append(b)
      }
      sections.hidden = false
      view.hidden = false
      await display(1)
    } catch (e) {
      if (live()) info.innerHTML = note(report ? 'Preview unavailable. Open or download the PDF to review it.' : esc(e.message || 'Could not build the handoff.'), 'warn')
    }
  }
  for (const b of boxes) b.onchange = refresh
  await refresh()
}

export function handoffName(title, count) {
  const safe = String(title || '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _()-]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return (Array.from(safe).slice(0, 60).join('').trim() || 'SignalPlan') +
    ' - Avantor cabling standards and maps' + (count ? ' - ' + count + ' pages' : '') + '.pdf'
}
