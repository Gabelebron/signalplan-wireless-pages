import { makePlan } from './imports.mjs'
import { rectPoints } from './engine.mjs'

export function sample() {
  const p = makePlan('Distribution center', 1160, 744)
  p.demo = true
  p.ppm = 10
  p.source = 'Sample drawing'
  p.outline = rectPoints({ x: 60, y: 62, w: 1040, h: 620 })
  const wall = (x, y, u, v, material = 'Drywall') =>
    p.walls.push({ a: { x, y }, b: { x: u, y: v }, material, loss: material === 'Brick' ? 8 : 3 })
  for (const [a, b] of [
    [62, 188],
    [210, 391],
    [413, 555],
    [577, 682],
  ])
    wall(296, a, 296, b, 'Brick')
  for (const y of [214, 360, 500]) {
    wall(60, y, 214, y)
    wall(236, y, 296, y)
  }
  wall(247, 62, 247, 151)
  wall(247, 173, 247, 214)
  wall(247, 360, 247, 394)
  wall(247, 415, 247, 500)
  wall(60, 566, 122, 566)
  wall(145, 566, 199, 566)
  wall(199, 500, 199, 566)
  for (const x of [371, 485, 599, 713, 827, 941])
    for (const y of [152, 365]) p.racks.push({ x, y, w: 54, h: 160, material: 'Stocked rack', loss: 9 })
  p.rooms = [
    { x: 271, y: 107, id: 'MDF1' },
    { x: 1060, y: 621, id: 'IDF1' },
  ]
  p.aps = [
    [147, 128],
    [167, 301],
    [148, 450],
    [187, 613],
    [368, 106],
    [623, 107],
    [853, 107],
    [1039, 166],
    [338, 294],
    [454, 224],
    [565, 338],
    [686, 243],
    [796, 344],
    [912, 247],
    [1035, 382],
    [456, 458],
    [686, 465],
    [912, 460],
    [354, 610],
    [575, 599],
    [795, 608],
    [989, 562],
  ].map(([x, y], i) => ({ x, y, id: i + 1 }))
  Object.assign(p.cfg, { spacing: 18, target: -65, height: 7.5, client: 12 })
  return p
}

const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('')
export function drawing() {
  const desk = (x, y) =>
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ')"><rect width="43" height="19" rx="1"/><rect x="16" y="20" width="12" height="10" rx="3"/><path d="M14 4h14v3H14z M19 9h5"/></g>'
  const door = (x, y, angle) =>
    '<path transform="translate(' + x + ' ' + y + ') rotate(' + angle + ')" d="M0 0v22a22 22 0 0 0 22-22"/>'
  const label = (x, y, name) => '<text x="' + x + '" y="' + y + '">' + name + '</text>'
  const zone = (x, y) =>
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ')"><rect width="66" height="55" rx="1"/><path d="M22 0v55m22-55v55M0 27.5h66" /></g>'
  return `<g stroke="#65778b" stroke-width="1.25" fill="none">
     <path fill="#ffffff" stroke="#36495d" stroke-width="7" d="M60 62H1100V682H60Z"/>
     <path stroke-width="1" d="M54 56H1106V688H54Z"/>
     <g stroke="#8a9baa" stroke-width="1">
       <path d="M60 44V22M1100 44V22M60 32H508M652 32H1100M32 62V337M32 405V682M21 62H47M21 682H47"/>
       <path d="M55 37l10-10M1095 37l10-10M27 67l10-10M27 687l10-10" stroke-width="2"/>
       ${repeat(6, (i) => '<path d="M' + (355 + i * 130) + ' 48v14m0 620v15"/>')}
       <g fill="#55687e" font-size="16" text-anchor="middle" stroke="none" font-weight="550">
         <text x="580" y="37">341.2 ft</text><text transform="translate(37 372) rotate(-90)">203.4 ft</text>
       </g>
     </g>
     <g stroke="#7b8997" stroke-width="1.3" fill="#f5f9fd">
       ${repeat(3, (i) => desk(74 + i * 54, 75) + desk(74 + i * 54, 166))}
       ${repeat(3, (i) => desk(75 + i * 57, 372) + desk(75 + i * 57, 453))}
       <rect x="104" y="262" width="120" height="44" rx="16"/>
       ${repeat(5, (i) => '<rect x="' + (113 + 23 * i) + '" y="248" width="12" height="10" rx="3"/><rect x="' + (113 + 23 * i) + '" y="310" width="12" height="10" rx="3"/>')}
       <path d="M70 252h11v62H70zM260 76h23v14h-23zM260 94h23v14h-23zM260 112h23v14h-23z"/>
       ${repeat(9, (i) => '<path d="M' + (70 + i * 13) + ' 512v43"/>')}
       <path d="M70 512h104v43H70zM83 534h76m-8-7 8 7-8 7"/>
       <path d="M75 646V583h32v35h52v28zM216 644v-34h53v34z"/>
       ${repeat(3, (i) => '<path d="M' + (221 + i * 20) + ' 611v33"/>')}
     </g>
     ${[214, 360, 500].map((y) => door(214, y, 0)).join('')}
     ${[188, 391, 555].map((y) => door(296, y, 90)).join('')}
     ${door(247, 151, 90) + door(247, 394, 90) + door(122, 566, 0)}
     <g stroke-dasharray="5 5" stroke-width="1.1" stroke="#8c9aae">
       ${repeat(7, (i) => '<path d="M' + (340 + i * 114) + ' 141v396"/>')}
       <path d="M316 137H1083M316 540H1083M316 564H1083"/>
     </g>
     <g fill="#607287" stroke="none">
       ${repeat(7, (i) => repeat(3, (j) => '<rect x="' + (330 + i * 114) + '" y="' + (132 + j * 201) + '" width="7" height="7" rx="1"/>'))}
     </g>
     <g stroke="#798a9a">
       ${repeat(6, (i) => zone(382 + i * 108, 594))}
       ${repeat(6, (i) => '<g transform="translate(' + (385 + i * 108) + ' 680)"><path d="M0 0h60" stroke="white" stroke-width="10"/><path d="M-4-10h68v14H-4zM2-6h56M2-1h56M3 5v24h54V5M9 5v21m42-21v21" /></g>')}
       ${repeat(4, (i) => '<path d="M1099 ' + (156 + i * 117) + 'v75" stroke="#bacbd3" stroke-width="6"/>')}
     </g>
     <g font-size="12.5" letter-spacing="1.2" font-weight="650" fill="#53657a" stroke="none" text-anchor="middle">
       ${label(199, 148, 'OFFICE') + label(164, 341, 'MEETING') + label(162, 430, 'OPERATIONS') + label(180, 665, 'LOBBY') + label(690, 92, 'STORAGE') + label(691, 585, 'SHIPPING  /  RECEIVING')}
       ${repeat(6, (i) => label(398 + i * 114, 342, 'R0' + (i + 1)))}
     </g>
   </g>`
}
