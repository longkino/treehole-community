import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SRGBColorSpace,
} from 'three'
import { airport, atlas, vertices, worlds } from './atlas'
import { cream, deep, ink, paints, type Pen } from './art'

type V = [x: number, h: number, z: number]
const tau = 2 * Math.PI
const gold = '#ffb527'
const sun = '#ffe465'

// Horizontal outlines run clockwise as viewed from the camera. Their height
// is independent of the planar texture, so all the tops share one UV atlas.
function ring(x: number, z: number, h: number, r: number, n: number): V[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (tau * (i + 0.5)) / n
    return [x + Math.cos(a) * r, h, z + Math.sin(a) * r]
  })
}
function square(x: number, z: number, h: number, size: number, r: number, steps = 3): V[] {
  const v: V[] = []
  for (let q = 0; q < 4; q++) {
    const dx = (size - r) * (q === 0 || q === 3 ? 1 : -1)
    const dz = (size - r) * (q < 2 ? 1 : -1)
    for (let i = 0; i <= steps; i++) {
      const a = ((q + i / steps) * tau) / 4
      v.push([x + dx + Math.cos(a) * r, h, z + dz + Math.sin(a) * r])
    }
  }
  return v
}

// One draw for printed surfaces, one for the solid geometry. Landmarks and
// individual tiles have no scene nodes, listeners or per-frame update work.
class Model {
  private points: number[] = []
  private colors: number[] = []
  private tops: number[] = []
  private uv: number[] = []
  private palette = new Map<string, Color>()

  triangle(a: V, b: V, c: V, tint?: string) {
    if (!tint) {
      this.tops.push(...a, ...b, ...c)
      for (const v of [a, b, c]) this.uv.push(v[0] / 720, 1 - v[2] / 720)
      return
    }
    let color = this.palette.get(tint)
    if (!color) this.palette.set(tint, (color = new Color(tint)))
    const { r, g, b: blue } = color
    this.points.push(...a, ...b, ...c)
    this.colors.push(r, g, blue, r, g, blue, r, g, blue)
  }
  wall(bottom: V[], top: V[], color: string) {
    for (let i = 0; i < bottom.length; i++) {
      const j = (i + 1) % bottom.length
      this.triangle(bottom[i], top[i], bottom[j], color)
      this.triangle(bottom[j], top[i], top[j], color)
    }
    return top
  }
  cap(v: V[], tint?: string) {
    for (let i = 1; i < v.length - 1; i++) this.triangle(v[0], v[i + 1], v[i], tint)
  }
  // The profile lists height, radius and the side color up to that height.
  stack(x: number, z: number, h: number, r: number, n: number, levels: [number, number, string][]) {
    let v = ring(x, z, h, r, n)
    for (const [y, radius, color] of levels) v = this.wall(v, ring(x, z, y, radius, n), color)
    this.cap(v, levels[levels.length - 1][2])
  }
  box(x: number, z: number, h: number, w: number, d: number, height: number, color: string) {
    const outline = (y: number): V[] => [
      [x + w / 2, y, z + d / 2],
      [x - w / 2, y, z + d / 2],
      [x - w / 2, y, z - d / 2],
      [x + w / 2, y, z - d / 2],
    ]
    this.cap(this.wall(outline(h), outline(h + height), color), color)
  }
  build(texture: CanvasTexture) {
    const solid = new BufferGeometry()
    solid.setAttribute('position', new Float32BufferAttribute(this.points, 3))
    solid.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    solid.computeVertexNormals()
    const top = new BufferGeometry()
    top.setAttribute('position', new Float32BufferAttribute(this.tops, 3))
    top.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    const group = new Group()
    group.name = 'airfields'
    group.add(
      new Mesh(solid, new MeshLambertMaterial({ vertexColors: true })),
      new Mesh(top, new MeshBasicMaterial({ map: texture })),
    )
    return group
  }
}

function shade(c: Pen, x: number, z: number, r: number) {
  c.fillStyle = '#1532513b'
  c.beginPath()
  c.ellipse(x + r * 0.2, z + r * 0.16, r, r * 0.78, -0.2, 0, tau)
  c.fill()
}

// Towers sit on the outermost corners to keep aircraft and gates unoccluded.
function controlTower(m: Model, x: number, z: number, seat: number) {
  const team = paints[seat]
  m.stack(x, z, -6, 17, 8, [
    [-1, 17, ink],
    [1, 15, cream],
    [2, 12, deep[seat]],
    [12, 11, team],
    [21, 10, cream],
    [30, 9, team],
    [32, 17, ink],
    [35, 18, cream],
    [44, 18, '#104c76'],
    [50, 18, '#18a2d8'],
    [52, 20, ink],
    [54, 20, cream],
    [59, 15, team],
    [60, 9, deep[seat]],
    [61, 8, cream],
  ])
  for (let i = 0; i < 8; i++) {
    const a = (tau * (i + 0.5)) / 8
    m.box(x + Math.cos(a) * 18, z + Math.sin(a) * 18, 35, 2.4, 2.4, 15, cream)
  }
  m.stack(x, z, 61, 1.5, 6, [
    [73, 1, ink],
    [74, 3, gold],
    [78, 2.5, '#ff5848'],
  ])
}
function hangar(m: Model, x: number, z: number, seat: number) {
  m.box(x, z, -5, 45, 22, 13, cream)
  m.box(x, z + 11, -5, 31, 1.5, 11, ink)
  for (let i = 0; i < 3; i++) m.box(x, z + 12, i * 3 - 3, 28, 1.5, 2, '#78bdd2')
  m.box(x, z, 8, 49, 26, 3, deep[seat])
  m.box(x, z, 11, 45, 23, 3, paints[seat])
  for (const s of [-1, 1]) {
    m.box(x + s * 15, z, 14, 3, 23, 1, deep[seat])
    m.box(x + s * 5, z, 14, 3, 14, 1, cream)
  }
  m.box(x, z, 14, 8, 3, 1, cream)
}
function windsock(m: Model, x: number, z: number, dir: number) {
  m.stack(x, z, -5, 6, 8, [
    [-1, 5, ink],
    [0, 3, cream],
    [1, 1.6, ink],
    [24, 1.5, cream],
  ])
  for (let i = 0; i < 5; i++) {
    const size = 9 - i
    m.box(x + dir * (i * 5 + 2), z, 22 - i, 5.2, size, size, i % 2 ? cream : '#ff512b')
  }
}
function palm(m: Model, x: number, z: number, s: number) {
  const h = 27 * s
  m.stack(x, z, -6, 5 * s, 7, [
    [6 * s, 3.5 * s, '#ab502f'],
    [9 * s, 4 * s, '#f1a74a'],
    [h, 2.3 * s, '#b96437'],
  ])
  for (let i = 0; i < 7; i++) {
    const a = (i * tau) / 7
    const leaf = (u: number, v: number, dy: number): V => [
      x + s * (u * Math.cos(a) - v * Math.sin(a)),
      h + dy * s,
      z + s * (u * Math.sin(a) + v * Math.cos(a)),
    ]
    const stem = leaf(0, 0, 0),
      tip = leaf(19, 0, i % 2 ? -6 : -10)
    const left = leaf(10, -6, 0),
      right = leaf(10, 6, 0),
      ridge = leaf(9, 0, i % 2 ? 6 : 4)
    m.triangle(stem, ridge, left, '#9de34d')
    m.triangle(stem, right, ridge, '#25ab63')
    m.triangle(left, ridge, tip, '#65d44c')
    m.triangle(right, tip, ridge, '#0e985c')
  }
  m.stack(x, z, h, 3 * s, 6, [[h + 4 * s, 2 * s, sun]])
}
function cactus(m: Model, x: number, z: number, s: number) {
  m.stack(x, z, -6, 6 * s, 7, [
    [23 * s, 6 * s, '#168a65'],
    [27 * s, 4 * s, '#76df62'],
  ])
  for (const side of [-1, 1]) {
    const y = (side === 1 ? 0 : 6) * s
    m.box(x + side * 6 * s, z, y, 11 * s, 7 * s, 6 * s, '#198852')
    m.stack(x + side * 11 * s, z, y, 3.8 * s, 6, [
      [y + 13 * s, 3.8 * s, '#42ba63'],
      [y + 16 * s, 2 * s, '#b3ec6a'],
    ])
  }
  m.stack(x, z, 26 * s, 2 * s, 6, [
    [29 * s, 4 * s, '#ff534e'],
    [32 * s, 2 * s, '#ff8597'],
  ])
}
function pine(m: Model, x: number, z: number, s: number) {
  m.stack(x, z, -6, 4 * s, 6, [[10 * s, 3 * s, '#7b4052']])
  for (let i = 0; i < 3; i++) {
    const y = (3 + 10 * i) * s,
      r = (17 - 3 * i) * s
    m.stack(x, z, y, r, 8, [
      [y + 4 * s, r * 0.77, '#186a77'],
      [y + 5 * s, r * 0.81, '#9fdfff'],
      [y + 19 * s, 0.4, '#ffffff'],
    ])
  }
}

function trophy(m: Model) {
  m.stack(360, 365, -12, 19, 12, [
    [-2, 19, ink],
    [0, 18, gold],
    [2, 16, ink],
    [6, 12, ink],
    [7, 11, sun],
    [9, 5, gold],
    [14, 4, '#da7331'],
    [16, 8, gold],
    [21, 13, '#f7961f'],
    [30, 15, gold],
    [31, 16, sun],
    [33, 16, sun],
    [33, 12, '#ffed90'],
    [29, 10, '#b45627'],
  ])
  for (const side of [-1, 1]) {
    m.box(360 + 17 * side, 365, 27, 10, 4, 3, sun)
    m.box(360 + 20 * side, 365, 19, 3, 4, 10, gold)
    m.box(360 + 15 * side, 365, 18, 11, 4, 3, gold)
  }
}

export function terrain(expanded: boolean, theme: number): Group {
  const sheet =
    typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1440, 1440) : document.createElement('canvas')
  if (sheet.width !== 1440) sheet.width = sheet.height = 1440
  const c = sheet.getContext('2d') as Pen
  c.scale(2, 2)
  atlas(c, expanded, theme, true)
  const w = worlds[theme]
  const m = new Model()
  const deck = (h: number, size: number) => square(360, 360, h, size, 46, 9)
  let rim = deck(-54, 341)
  rim = m.wall(rim, deck(-46, 355), ink)
  rim = m.wall(rim, deck(-33, 357), w.dark)
  rim = m.wall(rim, deck(-30, 361), w.edge)
  rim = m.wall(rim, deck(-25, 361), w.edge)
  rim = m.wall(rim, deck(-17, 362), w.dark)
  m.cap(m.wall(rim, deck(-12, 360), w.tide))
  // Each route stop is a separate raised, chamfered playing tile.
  for (const { x, y: z, i, seat } of vertices(expanded)) {
    const team = seat < 0 ? i % 4 : seat
    const foot = square(x, z, -12, 21, 9, 2)
    const lip = m.wall(foot, square(x, z, -4, 21, 9, 2), deep[team])
    m.cap(m.wall(lip, square(x, z, 0, 19.4, 7.3, 2), cream))
  }
  for (let seat = 0; seat < (expanded ? 6 : 4); seat++) {
    const { x, y: z, half } = airport(seat, expanded)
    const r = half ? 62 : 119
    m.cap(m.wall(square(x, z, -12, r + 3, 38, 6), square(x, z, -7, r, 36, 6), w.shore))
    if (!half) m.cap(m.wall(square(x, z, -7, 113, 34, 6), square(x, z, -5, 111, 32, 6), w.grass))
    const pad = half ? 58 : 86
    const side = m.wall(square(x, z, -7, pad + 2, 27, 6), square(x, z, -2, pad + 2, 27, 6), deep[seat])
    m.cap(m.wall(side, square(x, z, 0, pad, 25, 6), cream))
    const sx = x < 360 ? -1 : 1,
      sz = z < 360 ? -1 : 1
    const tree = [palm, cactus, pine][theme]
    if (half) {
      // Split fields flank the extra diagonal runways.
      const aux = seat >= 4
      const tx = x + (aux ? 0 : 77 * sx),
        tz = z + (aux ? 77 * sz : 0)
      shade(c, tx, tz, 14)
      m.stack(tx, tz, -12, 17, 8, [
        [-8, 16, w.shore],
        [-5, 15, w.land],
      ])
      tree(m, tx, tz, 0.74)
      continue
    }
    const tx = x + 93 * sx,
      tz = z + 88 * sz
    shade(c, tx, tz, 24)
    controlTower(m, tx, tz, seat)
    shade(c, x, z - 98, 25)
    hangar(m, x, z - 98, seat)
    shade(c, x + 98 * sx, z, 12)
    windsock(m, x + 98 * sx, z, sx)
    for (const [dx, dz, s] of [
      [-96, 85, 1],
      [-97, 51, 0.63],
      [94, -78, 0.87],
      [98, -45, 0.52],
      [-59, 96, 0.5],
    ]) {
      const px = x + dx * sx,
        pz = z + dz * sz
      if (Math.hypot(px - tx, pz - tz) < 45) continue
      shade(c, px, pz, 17 * s)
      tree(m, px, pz, s)
    }
  }
  trophy(m)
  const texture = new CanvasTexture(sheet)
  texture.colorSpace = SRGBColorSpace
  return m.build(texture)
}
