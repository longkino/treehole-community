import { cream, deep, dot, ink, paints, path, rect, shield, star, type Pen } from './art'
import { starts, tile } from './route.js'

// One coordinate system for the tabletop, aircraft, route previews and input.
// Every quadrant contributes 13 stops to the shared 15-by-15 cross.
export const pitch = 44
export type Point = { x: number; y: number }
const arm = [
  [1, 6],
  [2, 6],
  [3, 6],
  [4, 6],
  [5, 6],
  [6, 5],
  [6, 4],
  [6, 3],
  [6, 2],
  [6, 1],
  [6, 0],
  [7, 0],
  [8, 0],
]
function grid(x: number, y: number, turns = 0): Point {
  for (let i = 0; i < turns; i++) [x, y] = [14 - y, x]
  return { x: 360 + (x - 7) * pitch, y: 360 + (y - 7) * pitch }
}
export function spot(i: number): Point {
  const n = ((i % 52) + 52) % 52
  const [x, y] = arm[n % 13]
  return grid(x, y, Math.floor(n / 13))
}
export function airport(seat: number, expanded: boolean) {
  const aux = seat >= 4
  const half = aux || (expanded && seat % 2 === 0)
  const quadrant = aux ? (seat - 4) * 2 : seat
  const center = half ? grid(aux ? 4.08 : 1.06, aux ? 1.06 : 4.08, quadrant) : grid(2.5, 2.5, quadrant)
  return { ...center, half, quadrant }
}
export function point(seat: number, distance: number, plane: number, expanded: boolean): Point {
  if (distance < 0) {
    const port = airport(seat, expanded)
    const d = port.half ? 28 : 40
    return { x: port.x + (plane % 2 ? d : -d), y: port.y + (plane < 2 ? -d : d) }
  }
  if (distance <= 50) return spot(starts[seat] + distance)
  if (seat < 4) return grid(distance - 50, 7, seat)
  return grid(56 - distance, 56 - distance, (seat - 4) * 2)
}

// These colors are shared by the painted surfaces and the solid beveled edges.
export const worlds = [
  {
    sky: '#2cb2d3',
    sea: '#56dcdf',
    tide: '#b0ffec',
    land: '#ffdb82',
    shore: '#dc8e53',
    green: '#79cd6a',
    grass: '#0e9573',
    rock: '#d58c51',
    dark: '#185781',
    edge: '#ffce50',
  },
  {
    sky: '#ed975f',
    sea: '#ffd27b',
    tide: '#fff5a7',
    land: '#ffd282',
    shore: '#be5836',
    green: '#b7c94c',
    grass: '#809841',
    rock: '#bf6545',
    dark: '#752f35',
    edge: '#ffd967',
  },
  {
    sky: '#5468bf',
    sea: '#66d5f5',
    tide: '#c6f8ff',
    land: '#f0fcff',
    shore: '#65a6ee',
    green: '#cdf0ff',
    grass: '#95caec',
    rock: '#6ea3dc',
    dark: '#3b4483',
    edge: '#b1f0ff',
  },
]
export function vertices(expanded: boolean) {
  const tiles = Array.from({ length: 52 }, (_, i) => ({ ...spot(i), i, seat: -1, d: 0 }))
  for (let seat = 0; seat < (expanded ? 6 : 4); seat++) {
    for (let d = 51; d <= 56; d++) tiles.push({ ...point(seat, d, 0, expanded), i: -1, seat, d })
  }
  return tiles
}

const quarter = Math.PI / 2
const light = ['#ffafa0', '#87ceff', '#ffdb80', '#d1aaff', '#93ffca', '#ffb0db']
const approach = [0, quarter, Math.PI, -quarter, -quarter * 1.5, quarter * 0.5]

function coast(c: Pen, theme: number) {
  const w = worlds[theme]
  const water = c.createLinearGradient(50, 30, 620, 700)
  water.addColorStop(0, w.sky)
  water.addColorStop(0.55, w.sea)
  water.addColorStop(1, w.sky)
  c.fillStyle = water
  c.fillRect(0, 0, 720, 720)
  // Scalloped foam, sand ridges or small drifting ice floes.
  for (let i = 0; i < 228; i++) {
    const x = (i * 353 + Math.sin(i * 8) * 43 + 720) % 720,
      y = (i * 443 + Math.sin(i * 3) * 41 + 720) % 720
    const f = 2 + (i % 7)
    if (theme === 2) {
      path(
        c,
        [x - f, y, x - f * 0.55, y - f * 0.58, x + f * 0.5, y - f * 0.57, x + f, y + f * 0.43, x, y + f * 0.62],
        i % 2 ? '#ffffff58' : '#174e9230',
      )
    } else {
      c.beginPath()
      c.moveTo(x - f, y)
      c.quadraticCurveTo(x - f / 2, y + f * 0.47, x, y)
      c.quadraticCurveTo(x + f / 2, y + f * 0.47, x + f, y)
      c.strokeStyle = i % 3 ? '#fffbd76b' : '#16426429'
      c.lineWidth = 1.4 + (i % 2)
      c.stroke()
    }
    if (i % 4 === 0) dot(c, x + 9, y - 5, 1.8, '#fff8')
  }
}
function vecArrow(c: Pen, a: number, b: number, r: number, fill: string, stroke = '') {
  path(
    c,
    [
      a - r * 0.64,
      b - r,
      a + r * 0.49,
      b,
      a - r * 0.64,
      b + r,
      a - r * 0.14,
      b + r,
      a + r,
      b,
      a - r * 0.14,
      b - r,
    ],
    fill,
    stroke,
    r * 0.075,
  )
}
function special(c: Pen, kind: string, seat: number, angle: number) {
  if (kind === 'gate') {
    shield(c, 0, 0, 14, '#fffeba', ink)
    star(c, 0, -1, 7, '#ffb626', '#9a4523', 1.3)
  } else if (kind === 'coin') {
    dot(c, 0, 0, 13.9, '#f7a52b', '#824320', 1.9)
    dot(c, 0, -0.8, 10.8, '#ffc334', '#fff285', 2.8)
    rect(c, -2.8, -7.3, 5.6, 13.7, 2, '#a6502a')
    rect(c, -1.9, -6.7, 4.2, 12.3, 1.5, '#fff78f')
  } else if (kind === 'crate') {
    rect(c, -12, -12, 24, 24, 5, '#22cebd', '#125170', 1.8)
    rect(c, -13, -13, 26, 7, 2.5, '#fff585', '#125170', 1.6)
    rect(c, -3, -13, 6, 25, 1, '#ff795b', '#125170', 1.2)
    path(c, [-11, -1, -5, 7, -11, 7], '#c6ffda')
    path(c, [11, -1, 5, 7, 11, 7], '#128ca3')
  } else if (kind === 'storm') {
    dot(c, 0, -2, 11, '#683f8b', ink, 2)
    path(c, [2, -11, -6, 2, 0, 2, -4, 13, 8, -3, 2, -3, 6, -11], '#ffdf4c', ink, 1.3)
  } else if (kind === 'portal') {
    // Paired white wings and a contrail represent a twelve-cell airlift.
    c.rotate(angle + quarter)
    path(
      c,
      [
        0, -15, 5, -5, 14, 1, 14, 6, 4, 3, 4, 9, 8, 12, 8, 14, 0, 12, -8, 14, -8, 12, -4, 9, -4, 3, -14, 6, -14,
        1, -5, -5,
      ],
      cream,
      ink,
      1.8,
    )
    dot(c, 0, -6, 2.5, '#29aff7')
  } else {
    c.rotate(angle)
    vecArrow(c, 0, 0, 9.6, deep[seat])
  }
}
function stamp(c: Pen, i: number, seat: number, d: number, expanded: boolean) {
  const home = seat !== -1
  const gate = starts.indexOf(i)
  const specialType = home ? 'runway' : tile(i)
  const team = home ? seat : i % 4
  const base = deep[team]
  // A color-coded outer rim stays visible around every event glyph.
  rect(c, -19.4, -19.4, 38.8, 38.8, 7.3, paints[team])
  rect(c, -18, -18, 36, 19, 7, light[team])
  if (home) {
    if (d === 56) {
      rect(c, -15, -15, 30, 30, 6, base)
      star(c, 0, 0, 14, '#ffe45c', cream, 1.7)
    } else {
      c.rotate(approach[seat])
      vecArrow(c, -6, 0, 10, base)
      vecArrow(c, 2, 0, 10, cream, base)
    }
    return
  }
  const a = spot(i),
    b = spot(i + (specialType === 'portal' ? 12 : 1))
  const theta = Math.atan2(b.y - a.y, b.x - a.x)
  const eventFill =
    specialType === 'gate'
      ? gate >= 4 && expanded
        ? paints[gate]
        : paints[team]
      : specialType === 'portal'
        ? '#774ec5'
        : specialType === 'storm'
          ? '#e9caff'
          : '#fff8e4'
  rect(c, -15, -15, 30, 30, 5.5, eventFill, base, 1.3)
  special(c, specialType, team, theta)
}
function apron(c: Pen, seat: number, expanded: boolean, model: boolean) {
  const port = airport(seat, expanded)
  const body = port.half ? 58 : 86
  const r = port.half ? 21 : 29
  const tone = deep[seat]
  c.save()
  c.translate(port.x, port.y)
  rect(c, -body, -body, body * 2, body * 2, 25, tone)
  rect(c, -body + 2, -body + 2, body * 2 - 4, body * 2 - 4, 23, paints[seat])
  rect(c, -body + 5, -body + 5, body * 2 - 10, body * 2 - 10, 21, '', light[seat], 2)
  // Painted apron markings and four numbered parking bays.
  c.setLineDash([6, 5])
  path(c, [-body + 11, 0, body - 11, 0], '', cream, 2)
  path(c, [0, -body + 11, 0, body - 11], '', cream, 2)
  c.setLineDash([])
  for (let n = 0; n < 4; n++) {
    const p = point(seat, -1, n, expanded),
      x = p.x - port.x,
      y = p.y - port.y
    dot(c, x, y, r + 3, tone)
    dot(c, x, y, r + 1.5, cream)
    dot(c, x, y, r - 1, light[seat])
    dot(c, x, y, r - 4, cream)
    c.fillStyle = tone
    c.font = '900 ' + (port.half ? 15 : 22) + 'px system-ui,sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(String(n + 1), x, y + 1)
  }
  // Threshold bars point from each airfield towards its own take-off square.
  c.rotate((port.quadrant - (seat >= 4 ? 1 : 0)) * quarter)
  if (port.half) {
    for (let i = 0; i < 5; i++) rect(c, -20 + i * 9, body - 8, 5, 6, 1, cream)
  } else for (let i = 0; i < 5; i++) rect(c, -68 + i * 12, body - 12, 6, 9, 1, cream)
  if (!model) {
    dot(c, 0, 0, 6, tone)
    dot(c, 0, 0, 4, '#ffe8ae')
  }
  c.restore()
}

// Mark the four inside bends of the shared route. At each junction the
// direction of the outer lane is independent of the adjoining home stretch.
function taxiways(c: Pen, expanded: boolean, model: boolean) {
  c.save()
  c.translate(360, model ? 354 : 360)
  for (let i = 0; i < 4; i++) {
    c.beginPath()
    c.moveTo(-88, -44)
    c.lineTo(-68, -44)
    c.quadraticCurveTo(-44, -44, -44, -68)
    c.lineTo(-44, -88)
    for (const [width, color] of [
      [30, ink],
      [25, cream],
      [20, '#4b91aa'],
    ] as const) {
      c.strokeStyle = color
      c.lineWidth = width
      c.stroke()
    }
    c.save()
    c.translate(-50, -50)
    c.rotate(-quarter / 2)
    vecArrow(c, 0, 0, 7.5, cream)
    c.restore()
    c.rotate(quarter)
  }
  c.restore()
  if (expanded) {
    for (let seat = 4; seat < 6; seat++) {
      const a = point(seat, 51, 0, true),
        b = point(seat, 56, 0, true)
      path(c, [a.x, a.y, b.x, b.y], '', deep[seat], 21)
      path(c, [a.x, a.y, b.x, b.y], '', paints[seat], 16)
      path(c, [a.x, a.y, b.x, b.y], '', cream, 3)
    }
  }
}

// Surface atlas is generated only when switching boards, sizes or player count.
// The 3D renderer reuses the top-down artwork as UVs on actual solid pieces.
export function atlas(c: Pen, expanded: boolean, theme: number, model = false) {
  const w = worlds[theme]
  c.save()
  c.lineJoin = c.lineCap = 'round'
  rect(c, 0, 0, 720, 720, 46, '#16486c')
  c.clip()
  coast(c, theme)
  rect(c, 10, 10, 700, 700, 35, '', w.tide, 3)
  const places = expanded ? 6 : 4
  for (let seat = 0; seat < places; seat++) {
    const { x, y, half } = airport(seat, expanded)
    const r = half ? 62 : 119
    rect(c, x - r - 4, y - r - 3, r * 2 + 8, r * 2 + 12, 40, '#0f3f7044')
    rect(c, x - r - 3, y - r - 3, r * 2 + 6, r * 2 + 6, 40, w.tide)
    rect(c, x - r, y - r, r * 2, r * 2, 36, w.land)
    if (!half) {
      rect(c, x - r + 8, y - r + 8, r * 2 - 16, r * 2 - 16, 32, w.green)
      for (let i = 0; i < 130; i++) {
        const dx = x + Math.sin(i * 36) * 102,
          dy = y + Math.cos(i * 57) * 99
        dot(c, dx, dy, 1 + (i % 3), i % 3 === 0 ? w.tide + '66' : w.grass + '50')
      }
      rect(c, x - 91, y - 88, 182, 185, 26, '#14395350')
    }
    apron(c, seat, expanded, model)
  }
  taxiways(c, expanded, model)
  const tiles = vertices(expanded)
  for (const { x, y } of tiles) {
    rect(c, x - 22, y - 21, 45, 45, 10, w.dark + 'b3')
    rect(c, x - 21, y - 21, 42, 42, 9, '#11314dab')
  }
  for (const { x, y, i, seat, d } of tiles) {
    c.save()
    c.translate(x, y)
    if (!model) {
      rect(c, -20.8, -20.8, 41.6, 42.7, 8.6, ink)
      rect(c, -20, -20.5, 40, 41, 8, cream)
    }
    stamp(c, i, seat, d, expanded)
    c.restore()
  }
  dot(c, 360, 360, 19, ink)
  dot(c, 360, 360, 16, '#fde166')
  if (!model) star(c, 360, 360, 14, '#ff9a19', ink, 1.4)
  c.restore()
}
