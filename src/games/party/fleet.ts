// World units match the airfield grid. +Y is up and the nose points down -Z.
// All parts use geometry and vertex colours, including the markings on the dice.
import {
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhongMaterial,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { deep, paints } from './art'

const navy = '#143050',
  ivory = '#fff8df',
  yellow = '#ffcb35',
  steel = '#aac5d6'
const aqua = '#29b9dc',
  glass = '#195b88',
  orange = '#ff6941'
const pi = Math.PI,
  half = pi / 2
const white = '#ffffff'
const body = 'paint'
const accent = 'trim'

// Batch the solid parts before uploading. Components that move independently
// (propellers, exhaust, effects) each have their own mesh.
class Batch {
  private points: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private painted: [number, number, boolean][] = []
  add(g: BufferGeometry, color: string, x = 0, y = 0, z = 0, alpha: number | ((i: number) => number) = 1) {
    const base = this.points.length / 3
    const { position: p, normal: n } = g.attributes
    const team = color === body || color === accent
    if (team) this.painted.push([base, base + p.count, color === accent])
    const tint = new Color(team ? white : color)
    for (let i = 0; i < p.count; i++) {
      this.points.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z)
      this.normals.push(n.getX(i), n.getY(i), n.getZ(i))
      this.colors.push(tint.r, tint.g, tint.b, typeof alpha === 'number' ? alpha : alpha(i))
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.indices.push(base + g.index.getX(i))
    else for (let i = 0; i < p.count; i++) this.indices.push(i + base)
  }
  mesh(light: 'toy' | 'flat' | 'soft' = 'toy', seat = 0) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.points, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    const rgba = new Float32BufferAttribute(this.colors, 4)
    if (this.painted.length) {
      const base = new Color(paints[seat]),
        trim = new Color(deep[seat])
      for (const [start, end, dark] of this.painted) {
        const tint = dark ? trim : base
        for (let i = start; i < end; i++) rgba.setXYZ(i, tint.r, tint.g, tint.b)
      }
    }
    g.setAttribute('color', rgba)
    g.setIndex(this.indices)
    const soft = light === 'soft'
    const m =
      light === 'toy'
        ? new MeshPhongMaterial({ vertexColors: true, specular: 0x575057, shininess: 25 })
        : new MeshBasicMaterial({ vertexColors: true, transparent: soft, depthWrite: !soft, toneMapped: false })
    return new Mesh(g, m)
  }
  ball(color: string, x: number, y: number, z: number, w: number, h: number, d: number) {
    this.add(new SphereGeometry(1, 12, 8).scale(w, h, d), color, x, y, z)
  }
  tube(color: string, x: number, y: number, z: number, r: number, length: number, front = r) {
    this.add(new CylinderGeometry(front, r, length, 14).rotateX(-half), color, x, y, z)
  }
  // Polygon coordinates use (x, z) in plan view. The bevel catches highlights.
  wing(color: string, x: number, y: number, z: number, points: number[], thickness: number, bevel: number) {
    this.add(
      new ExtrudeGeometry(outline(points), {
        depth: thickness,
        bevelEnabled: bevel > 0,
        bevelSegments: 1,
        bevelSize: bevel,
        bevelThickness: bevel,
      }).rotateX(half),
      color,
      x,
      y + thickness / 2,
      z,
    )
  }
  fin(color: string, x: number, y: number, z: number, height: number) {
    const g = new ExtrudeGeometry(outline([-5, 0, 0, height * 0.82, 2, height, 4, height, 4.5, 0]), {
      depth: 1.2,
      bevelSize: 0.42,
      bevelThickness: 0.42,
      bevelSegments: 1,
    })
    this.add(g.rotateY(-half), color, x + 0.6, y, z)
  }
  hull(color: string, y: number, profile: number[]) {
    // The profile follows the fuselage from the tail to the nose.
    const pts = []
    for (let i = 0; i < profile.length; i += 2) pts.push(new Vector2(profile[i + 1], -profile[i]))
    this.add(new LatheGeometry(pts, 16).rotateX(-half), color, 0, y, 0)
  }
}

function outline(points: number[]) {
  const path = new Shape()
  path.moveTo(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) path.lineTo(points[i], points[i + 1])
  path.closePath()
  return path
}

function canopy(b: Batch, x: number, y: number, z: number, w: number, h: number, d: number) {
  b.ball(navy, x, y, z, w + 0.38, h, d + 0.35)
  b.ball(glass, x, y + 0.48, z, w, h, d)
  b.ball(aqua, x, y + 0.96, z - 0.24, w * 0.88, h * 0.94, d * 0.88)
  b.ball('#dbfbff', x - w * 0.33, y + h + 0.71, z - d * 0.24, w * 0.2, h * 0.1, d * 0.39)
}

function wheels(b: Batch) {
  for (const side of [-1, 1]) {
    b.add(new CylinderGeometry(2.35, 2.35, 1.7, 12).rotateZ(half), navy, side * 4, 2.36, -5.9)
    b.add(new CylinderGeometry(1.29, 1.29, 1.86, 12).rotateZ(half), steel, side * 4, 2.36, -5.9)
    b.add(new CylinderGeometry(0.52, 0.52, 4, 6).rotateZ(side * 0.35), navy, side * 3.42, 4.5, -5.9)
  }
}

function biplane(b: Batch, color: string, trim: string) {
  b.hull(color, 8, [17, 0, 16, 1.55, 9, 2.4, 0, 4.3, -6, 4.86, -11, 4.4, -13, 3.44, -13.3, 0])
  b.tube(white, 0, 8, -11.9, 4.63, 2.4, 4.2)
  b.tube(navy, 0, 8, -13.5, 4.2, 1.2, 3.75)
  b.tube(yellow, 0, 8, -14.32, 3.65, 0.65, 3.4)
  b.ball(yellow, 0, 8, -15.9, 2.55, 2.55, 3.2)
  b.ball(white, -0.95, 9.32, -17.93, 0.56, 0.55, 0.62)
  b.wing(color, 0, 8, 13.4, [-8, -1, -4, -2.7, 4, -2.7, 8, -1, 8, 2, 6, 2.8, -6, 2.8, -8, 2], 0.65, 0.5)
  b.fin(trim, 0, 8.8, 12, 7.5)
  b.ball(white, 0, 15.6, 14.7, 1.19, 1.28, 1.6)
  canopy(b, 0, 10.6, 0.8, 3.4, 3.2, 4.1)
  wheels(b)
  for (const side of [-1, 1]) {
    for (const level of [0, 1]) {
      const y = level ? 13.45 : 5.5,
        z = level ? -6 : -4
      b.wing(
        color,
        0,
        y,
        z,
        [
          0,
          -3.5,
          side * 14,
          -3.5,
          side * 16.7,
          -2.5,
          side * 17.45,
          -1,
          side * 17.45,
          1.4,
          side * 16,
          3.05,
          0,
          3.05,
        ],
        1.08,
        0.61,
      )
      b.wing(
        ivory,
        0,
        y + 1.22,
        z,
        [side * 10.4, -3.4, side * 13, -3.4, side * 13, 3.05, side * 10.4, 3.05],
        0.1,
        0,
      )
    }
    for (const z of [-7, -2.6]) {
      b.add(new CylinderGeometry(0.54, 0.54, 8.5, 6).rotateX(-0.23), navy, side * 9, 9.5, z)
    }
    b.ball(side < 0 ? '#fb4243' : '#4df1a9', side * 17.6, 13.5, -5.7, 0.66, 0.74, 1.1)
  }
  const blades = new Batch()
  for (const side of [-1, 1]) {
    blades.ball(navy, side * 4.35, 0, 0, 3.85, 1.05, 0.5)
    blades.ball(yellow, side * 7.4, 0, 0, 1.1, 0.83, 0.48)
  }
  return { batch: blades, name: 'propeller', y: 8, z: -15.36 }
}

function thrusters(xs: number[], y: number, z: number, r: number) {
  const plume = new Batch()
  for (const x of xs) {
    plume.ball(orange, x, 0, r * 1.35, r, r, 2.5 * r)
    plume.ball(yellow, x, 0.15 * r, 0.65 * r, r * 0.92, r * 0.95, 1.83 * r)
  }
  return { batch: plume, name: 'flame', y, z }
}

function jet(b: Batch, color: string, trim: string) {
  b.hull(color, 7, [16, 0, 14, 3.1, 5, 4.7, -3, 4.05, -11, 3.1, -15, 2, -18, 0])
  b.tube(ivory, 0, 7, -16, 2.14, 4.6, 0.43)
  b.ball(yellow, 0, 7, -18.45, 0.57, 0.57, 0.8)
  canopy(b, 0, 9.8, -6.7, 2.9, 2.38, 5.5)
  wheels(b)
  for (const side of [-1, 1]) {
    b.wing(color, 0, 6.9, 0, [0, -11, side * 17.6, 5, side * 17.6, 9, side * 4, 7.15, 0, 5], 0.86, 0.55)
    b.wing(ivory, 0, 7.96, 0, [side * 11, -0.65, side * 13.7, 1.87, side * 13.7, 8.5, side * 11, 8.06], 0.18, 0)
    b.tube(trim, side * 17.38, 6.9, 6.8, 1.15, 6.3, 0.64)
    b.ball(yellow, side * 17.38, 6.92, 3.48, 0.76, 0.68, 0.94)
    b.wing(trim, 0, 7, 13.3, [0, -4, side * 10.3, 0.4, side * 10.3, 2.8, 0, 2], 0.65, 0.4)
    b.tube(color, side * 4.62, 6.65, 6, 2.46, 14, 2.71)
    b.tube(steel, side * 4.62, 6.65, 13, 2.29, 2.2, 2.62)
    b.tube(navy, side * 4.62, 6.65, 14.3, 1.99, 0.62)
    b.tube(aqua, side * 4.62, 6.65, 14.69, 1.56, 0.34)
    b.fin(color, side * 4.47, 8.45, 9.3, 7.4)
  }
  return thrusters([-4.62, 4.62], 6.65, 14.9, 1.75)
}

function rocket(b: Batch, color: string, trim: string) {
  b.hull(color, 7.3, [14, 0, 13, 3.6, 6, 6, 0, 6.83, -7, 6.1, -11, 4.9, -14, 3.4, -18, 0.8, -18.2, 0])
  b.tube(ivory, 0, 7.3, -9, 6.24, 4.2, 5.01)
  b.tube(yellow, 0, 7.3, -15.9, 3.58, 4, 0.98)
  b.ball(yellow, 0, 7.3, -18, 0.99, 0.99, 1.45)
  b.tube(steel, 0, 7.3, 13.5, 4.6, 3.75, 3.97)
  b.tube(navy, 0, 7.3, 15.6, 3.5, 1.1)
  b.tube(orange, 0, 7.3, 16.4, 3.1, 0.74)
  b.ball(ivory, 0, 12.9, -5.25, 4.66, 2.3, 4.66)
  canopy(b, 0, 13.5, -5.4, 3.54, 1.75, 3.54)
  for (const side of [-1, 1]) {
    b.wing(
      trim,
      0,
      6,
      0,
      [side * 4, -4, side * 15, 5, side * 17.2, 13.6, side * 16, 14.8, side * 5.5, 11.5],
      1.18,
      0.65,
    )
    b.tube(color, side * 10.18, 6, 6, 3.15, 14.1, 3.15)
    b.ball(color, side * 10.18, 6, -0.97, 3.15, 3.15, 4.38)
    b.tube(yellow, side * 10.18, 6, 1.7, 3.26, 2.1)
    b.tube(ivory, side * 10.18, 6, 12.6, 3.17, 2)
    b.ball(navy, side * 10.18, 6, 13.66, 2.46, 2.46, 2.25)
  }
  return thrusters([-10.18, 0, 10.18], 6.3, 16.1, 2.27)
}

// The badge is a tiny solid mesh with an upright cut-out stencil digit. It
// follows the plane even with an orbit camera, with no DOM or texture atlas.
const glyphs = [
  [
    -3.8, 3.25, -0.5, 5.55, 2, 5.55, 2, -3.2, 4, -3.2, 4, -5.5, -3.25, -5.5, -3.25, -3.2, -1, -3.2, -1, 1.9,
    -3.8, 0.3,
  ],
  [
    -4, 3, -2.1, 5.5, 2.5, 5.5, 4.4, 3.4, 4.4, 1.3, -0.2, -2.7, 4.4, -2.7, 4.4, -5.5, -4.35, -5.5, -4.35, -2.7,
    1.2, 1.9, 1.2, 2.85, -0.95, 2.85, -2.1, 1.35,
  ],
  [
    -4.1, 4.3, -2.6, 5.5, 2.7, 5.5, 4.1, 4.2, 4.1, 1.25, 2.55, 0.1, 4.3, -0.96, 4.3, -3.8, 2.6, -5.5, -2.6,
    -5.5, -4.45, -3.8, -2.55, -1.8, -1, -2.85, 1.1, -2.85, 1.1, -1.25, -1.6, -1.25, -1.6, 1.26, 1, 1.26, 1, 2.8,
    -1, 2.8, -2.36, 2,
  ],
  [
    -1.35, 5.55, 1.1, 5.55, -1.7, -0.76, 0.65, -0.76, 0.65, 2.26, 3.65, 2.26, 3.65, -0.76, 4.9, -0.76, 4.9,
    -3.2, 3.65, -3.2, 3.65, -5.55, 0.65, -5.55, 0.65, -3.2, -4.6, -3.2, -4.6, -0.55,
  ],
]
function badge(index: number) {
  const b = new Batch()
  b.add(new CircleGeometry(9.25, 24), navy)
  b.add(new CircleGeometry(8.18, 24), white, 0, 0, 0.12)
  b.add(new ShapeGeometry(outline(glyphs[index])), navy, 0, 0, 0.28)
  const mesh = b.mesh('flat')
  mesh.name = 'number'
  mesh.position.set(0, 9.5, 0)
  const scale = new Vector3()
  const anchor = new Vector3()
  const offset = new Vector3()
  mesh.onBeforeRender = (_, __, camera) => {
    const parent = mesh.parent!.matrixWorld
    const size = scale.setFromMatrixScale(parent).x
    anchor.copy(mesh.position).applyMatrix4(parent)
    offset.set(9, -7, 17).applyQuaternion(camera.quaternion)
    mesh.matrixWorld
      .extractRotation(camera.matrixWorld)
      .scale(scale.setScalar(size))
      .setPosition(anchor.addScaledVector(offset, size))
  }
  return mesh
}

// Build the three moulds lazily. Only CPU-side data is retained here.
// Each plane owns its GPU buffers, so it can be retired independently.
function mould(style: number) {
  const shape = new Batch()
  const frame = style === 1 ? jet : style === 2 ? rocket : biplane
  return { shape, motor: frame(shape, body, accent) }
}
const moulds: ReturnType<typeof mould>[] = []
export function aircraft(seat: number, index: number, style: number): Group {
  const craft = new Group()
  const { shape, motor } = (moulds[style] ??= mould(style))
  const effect = motor.batch.mesh(motor.name === 'flame' ? 'flat' : 'toy')
  effect.name = motor.name
  effect.position.set(0, motor.y, motor.z)
  const shadow = new Batch()
  shadow.add(new CircleGeometry(1, 20).scale(18.5, 19.8, 1).rotateX(-half), navy, 0, 0.1, 0.5, (i) =>
    i === 0 ? 0.5 : 0,
  )
  const contact = shadow.mesh('soft')
  contact.name = 'shadow'
  contact.renderOrder = -2
  craft.name = 'aircraft'
  craft.add(shape.mesh('toy', seat), effect, contact, badge(index))
  animateCraft(craft, 0, false)
  return craft
}

export function animateCraft(group: Group, t: number, flying: boolean) {
  const [, effect, contact] = group.children
  contact.visible = !flying
  if (effect.name === 'propeller') effect.rotation.z = flying ? t * 27 : 0.43 + 0.07 * Math.sin(t * 3.5)
  else {
    effect.visible = flying
    if (flying) effect.scale.z = 1 + 0.18 * Math.sin(t * 52)
  }
}

// Opposite faces sum to seven. Both the mesh and its landing attitude are
// derived from these normals so rolled results never disagree with the die.
const faces = [
  new Vector3(0, 1, 0),
  new Vector3(1, 0, 0),
  new Vector3(0, 0, 1),
  new Vector3(0, 0, -1),
  new Vector3(-1, 0, 0),
  new Vector3(0, -1, 0),
].map((n) => new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), n))
const pipRows = [
  [[0, 0]],
  [
    [-1, 1],
    [1, -1],
  ],
  [
    [-1, 1],
    [0, 0],
    [1, -1],
  ],
  [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ],
  [
    [-1, 1],
    [1, 1],
    [0, 0],
    [-1, -1],
    [1, -1],
  ],
  [
    [-1, 1],
    [1, 1],
    [-1, 0],
    [1, 0],
    [-1, -1],
    [1, -1],
  ],
]

export function dice(): Group {
  const b = new Batch()
  b.add(new RoundedBoxGeometry(80, 80, 80, 3, 12), '#fffae9')
  for (const [idx, q] of faces.entries()) {
    const r = idx === 0 ? 12.9 : idx === 5 ? 6.3 : 7.5
    const red = idx === 0 || idx === 3
    for (const [px, py] of pipRows[idx]) {
      const x = px * 18.9,
        y = py * 18.9
      // A warm recess, light lower rim and dark upper lip imply inset pips.
      const disc = (radius: number, offset: number, z: number, color: string) => {
        b.add(new CircleGeometry(radius, 24).translate(x, y + offset, z).applyQuaternion(q), color)
      }
      disc(r + 1.18, -0.38, 40.14, '#fffdf2')
      disc(r + 0.82, 0.32, 40.3, '#dbb890')
      disc(r, 0, 40.45, red ? '#9c2130' : '#0c2034')
      disc(r * 0.88, -0.61, 40.58, red ? '#fb3f38' : '#243c5a')
    }
  }
  const group = new Group()
  group.name = 'die'
  group.add(b.mesh())
  return group
}

export function diceAttitude(value: number): Quaternion {
  const q = faces[value - 1] ?? faces[0]
  return faces[0].clone().multiply(q.clone().invert())
}

function hoop(r: number, tube: number) {
  return new TorusGeometry(r, tube, 5, 40).rotateX(half)
}

export function aura(seat: number): Group {
  const veil = new Batch()
  const dome = new SphereGeometry(22, 20, 8, 0, pi * 2, 0, half)
  const normal = dome.getAttribute('normal')
  veil.add(dome, '#60efff', 0, 0.5, 0, (i) => 0.053 + 0.21 * (1 - normal.getY(i)) ** 2)
  veil.add(hoop(21.65, 0.91), '#adffff', 0, 0.91, 0, 0.94)
  veil.add(hoop(20.4, 0.39), paints[seat], 0, 1.3, 0, 0.95)
  for (let i = 0; i < 4; i++) {
    const a = i * half + 0.35
    veil.add(new SphereGeometry(1.33, 7, 5), white, Math.cos(a) * 20, 9, Math.sin(a) * 20, 0.83)
  }
  const group = new Group()
  group.name = 'shield'
  group.add(veil.mesh('soft'))
  return group
}

export function arrival(seat: number): Group {
  const flare = new Batch(),
    ring = new Batch()
  const sparkle = outline([
    0, 3.8, 1.22, 1.15, 3.2, 0, 1.22, -1.15, 0, -3.8, -1.22, -1.15, -3.2, 0, -1.22, 1.15,
  ])
  for (let i = 0; i < 12; i++) {
    const a = (2 * pi * i) / 12
    const r = i % 2 ? 23.5 : 29.5
    flare.add(
      new ShapeGeometry(sparkle).rotateX(-0.96).rotateY(a / 4),
      [yellow, white, paints[seat]][i % 3],
      Math.cos(a) * r,
      8 + (i % 4) * 4,
      Math.sin(a) * r,
    )
  }
  ring.add(hoop(21, 1.12), yellow, 0, 0.74, 0)
  ring.add(hoop(17, 0.46), white, 0, 0.75, 0)
  const group = new Group()
  group.name = 'landing'
  group.add(ring.mesh('soft'), flare.mesh('soft'))
  animateArrival(group, 0)
  return group
}

export function animateArrival(group: Group, t: number) {
  const u = Math.max(0, Math.min(1, t))
  const [ring, flare] = group.children as Mesh<BufferGeometry, MeshBasicMaterial>[]
  ring.scale.setScalar(0.42 + 0.93 * (1 - (1 - u) ** 3))
  ring.material.opacity = 1 - u * u
  flare.scale.setScalar(0.32 + 0.82 * Math.sin(u * 2))
  flare.position.y = 17 * Math.sin(u * pi) + u * 6
  flare.rotation.y = u * 0.9
  flare.material.opacity = Math.min(1, (1 - u) * 2.7)
  group.visible = u > 0 && u < 1
}
