import template from './materials-template.mjs'
import { zipSync, strToU8 } from './vendor/fflate.mjs'
import { models, countModel } from './takeoff.mjs'

export function quantities(rows) {
  const [campus, external, haz] = models.map(m => countModel(rows, m))
  const indoor = campus + external, total = indoor + haz
  if (!total || total !== rows.length || total > 500)
    throw new Error('The equipment list requires 1–500 APs with supported model numbers.')
  const needed = [campus, external, haz, total, external * 4, indoor, haz]
  const ordered = [...needed]
  ordered[5] = Math.ceil(indoor / 10)
  return { needed, ordered, spare: ordered[5] * 10 - indoor }
}

// Update the preformatted cells of our own static workbook. All outside values
// are literal strings or numbers. Only the compiled template supplies formulas.
const xml = v => String(v).replace(/[\x00-\x1f\ufffe\uffff]/g, ' ')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function fill(part, values) {
  return part.replace(/<x:c r="([A-F]\d+)" s="(\d+)" t="[^"]+">(<x:f>.*?<\/x:f>)?<x:v>.*?<\/x:v><\/x:c>/g,
    (cell, ref, style, formula) => {
      if (!Object.hasOwn(values, ref)) return cell
      const value = values[ref]
      const type = typeof value === 'number' ? 'n' : 'str'
      return '<x:c r="' + ref + '" s="' + style + '" t="' + type + '">' +
        (formula || '') + '<x:v>' + xml(value) + '</x:v></x:c>'
    })
}

function printLayout(part, single) {
  return part.replace('<x:sheetViews>', '<x:sheetPr><x:pageSetUpPr fitToPage="1"/></x:sheetPr><x:sheetViews>')
    .replace(/<x:pageMargins [^>]*\/>/, '<x:printOptions horizontalCentered="1"/>' +
      '<x:pageMargins left="0.3" right="0.3" top="0.35" bottom="0.45" header="0.15" footer="0.2"/>' +
      '<x:pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="' + (single ? 1 : 0) + '"/>' +
      '<x:headerFooter><x:oddFooter>&amp;LSignalPlan   /   &amp;A&amp;R&amp;P of &amp;N</x:oddFooter></x:headerFooter>')
}
function notes(q) {
  if (q.note) return q.note
  return [
    q.status === 'over' ? 'Over limit' : q.status === 'unchecked' ? 'Length pending' : q.method,
    q.estimated && 'Estimated height',
    q.crossing && 'Check crossing',
    q.model === 'AP-565EX' && 'Verify HazLoc',
  ].filter(Boolean).join('  /  ')
}

export function materialsXlsx(d) {
  const { needed, ordered, spare } = quantities(d.rows)
  const parts = { ...template }
  const bom = 'xl/worksheets/sheet1.xml', aps = 'xl/worksheets/sheet2.xml'
  const title = '   ' + d.title
  const summary = {
    A2: title,
    A3: '   ' + d.date + '     /     ' + (d.sourceNote ? 'Historical survey' : 'Current map') +
      '     /     Quantities follow the models on the AP list. Skip zero quantities.',
    B12: d.rows.length, E12: spare,
    A14: '   ' + (d.review || 'Confirm regional SKUs, license term and mounting surfaces. Check hazardous-area approval and the exact mount for each AP-565EX.'),
    A15: '   ' + (d.mountNote || 'Check existing stock and site-specific enclosures, supports, cable and PoE capacity separately. No extra APs are included.'),
    A16: '   ' + (d.reference || 'Planning quantities only. Check current products and availability with the supplier. Print Materials for purchasing and AP list for reconciliation.'),
  }
  if (needed[1] && d.customGain) {
    summary.F9 = 'Custom gain selected. Verify the antenna model and quantity before using this four-per-AP estimate.'
  }
  needed.forEach((n, i) => {
    summary['C' + (5 + i)] = n
    summary['D' + (5 + i)] = ordered[i]
  })
  parts[bom] = printLayout(fill(parts[bom], summary), true)
  const samples = parts[aps].match(/<x:row r="[56]"[^>]*>.*?<\/x:row>/g)
  const rows = d.rows.map((q, i) => {
    const row = samples[i % 2].replace(/ r="([A-F]?)[56]"/g, (_, col) => ' r="' + col + (i + 5) + '"')
    const cells = [q.id, q.model, q.room, q.height ?? 'Unknown', q.total ?? 'Pending', notes(q)]
    return fill(row, Object.fromEntries(cells.map((v, j) => ['ABCDEF'[j] + (i + 5), v])))
  })
  const headings = {
    A2: title,
    A3: '   ' + d.date + '     /     ' + (d.sourceNote ? 'Historical lengths from the survey. Mount heights were not listed.'
      : 'Mount height is above the floor. Channel includes patch cords. Confirm routes and estimated heights on site.'),
    E4: d.sourceNote ? 'Survey (ft)' : 'Channel (ft)',
  }
  const register = parts[aps].replace(samples.join(''), () => rows.join(''))
  parts[aps] = printLayout(fill(register, headings), false)
    .replace('</x:sheetData>', '</x:sheetData><x:autoFilter ref="A4:F' + (4 + rows.length) + '"/>')
    .replace('</x:mergeCells>', '</x:mergeCells><x:dataValidations count="1"><x:dataValidation type="list" sqref="B5:B' +
      (rows.length + 4) + '" showErrorMessage="1" error="Choose a supported AP model."><x:formula1>"' +
      models.join(',') + '"</x:formula1></x:dataValidation></x:dataValidations>')
  const book = 'xl/workbook.xml'
  parts[book] = parts[book].replace('</x:workbook>',
    '<x:definedNames><x:definedName name="_xlnm.Print_Titles" localSheetId="1">\'AP list\'!$1:$4</x:definedName>' +
    '</x:definedNames><x:calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1"/></x:workbook>')
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, strToU8(value)])))
}
