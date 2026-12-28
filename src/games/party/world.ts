import { DirectionalLight, Group, HemisphereLight, Mesh, OrthographicCamera, Scene, WebGLRenderer } from 'three'
import { aircraft, animateCraft, arrival, animateArrival, aura, dice, diceAttitude } from './fleet'
import { atlas, point, type Point } from './atlas'
import { terrain } from './terrain'
import { flightPath, flightPosition } from './route.js'
import { deep, die, dot, ink, label, path, plane, star, type Pen } from './art'
import type { Layout, Pilot, State, Zone } from './draw'

function remove(object?: Group) {
  if (!object) return
  object.removeFromParent()
  object.traverse((child) => {
    if (!(child instanceof Mesh)) return
    child.geometry.dispose()
    for (const m of [child.material].flat()) {
      m.map?.dispose()
      m.dispose()
    }
  })
}

const clamp = (n: number, limit: number) => Math.min(limit, Math.max(-limit, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const heading = (a: Point, b: Point) => Math.atan2(a.x - b.x, a.y - b.y)
const home = { yaw: -0.095, tilt: 0.59, zoom: 1, x: 0, y: 0 }
export class View {
  pos = { ...home }
  private fingers = new Map<number, Point>()
  private origin?: Point
  moved = false
  get changed() {
    return this.pos.yaw !== home.yaw || this.pos.tilt !== home.tilt || this.pos.zoom !== 1
  }
  reset() {
    this.pos = { ...home }
  }
  clear() {
    this.fingers.clear()
  }
  start(id: number, a: Point) {
    if (!this.fingers.size) {
      this.moved = false
      this.origin = a
    } else this.moved = true
    this.fingers.set(id, a)
  }
  end(id: number) {
    return this.fingers.delete(id)
  }
  zoomAt(factor: number, anchor: Point, l: Layout) {
    const v = this.pos
    const z = Math.max(1, Math.min(2.6, v.zoom * factor))
    const k = z / v.zoom
    v.x = clamp(v.x * k + (anchor.x - l.cx) * (1 - k), (z - 1) * l.vw * 0.5)
    v.y = clamp(v.y * k + (anchor.y - l.cy) * (1 - k), (z - 1) * l.vh * 0.5)
    v.zoom = z
  }
  drag(id: number, b: Point, l: Layout) {
    const a = this.fingers.get(id)
    if (!a) return false
    if (!this.moved && this.origin && Math.hypot(b.x - this.origin.x, b.y - this.origin.y) < 6) return false
    this.moved = true
    this.fingers.set(id, b)
    const other = Array.from(this.fingers.entries()).find(([k]) => k !== id)?.[1]
    const v = this.pos
    if (other) {
      const dist = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y)
      this.zoomAt(dist(b) / Math.max(3, dist(a)), other, l)
    } else if (v.zoom > 1.01) {
      v.x = clamp(v.x + b.x - a.x, (v.zoom - 1) * l.vw * 0.5)
      v.y = clamp(v.y + b.y - a.y, (v.zoom - 1) * l.vh * 0.5)
    } else {
      v.yaw += ((a.x - b.x) * 4) / l.vw
      v.tilt = Math.max(0.04, Math.min(0.94, v.tilt + ((b.y - a.y) * 1.7) / l.vh))
    }
    return true
  }
}

type Unit = {
  id: string
  p: Pilot
  plane: number
  at: Point
  size: number
  facing: number
  up: number
  flying: boolean
  progress: number
}
const contactTime = 0.74
function pieces(s: State, expanded: boolean, t: number, prior?: State) {
  const units: Unit[] = []
  const stacks = new Map<string, Unit[]>()
  const move = s.phase === 'fly' ? s.moves[0] : null
  const time = Math.min(t / contactTime, 1)
  for (const p of s.players) {
    for (const [i, d] of p.planes.entries()) {
      const pt = (n: number) => point(p.seat, n, i, expanded)
      const travel = move && p.seat === s.turn && move.group.includes(i) && d === move.to
      const before =
        move?.hit.includes(p.seat) && d === -1
          ? prior?.players.find((q) => q.alias === p.alias)?.planes[i]
          : undefined
      const rebound = before !== undefined && before >= 0 && t < 1
      if (d === 56 && !(travel && time < 1)) continue
      let at = pt(d),
        size = d < 0 ? (expanded && (p.seat >= 4 || p.seat % 2 === 0) ? 1.14 : 1.56) : 1.12
      let facing = heading(at, pt(d + 1)),
        up = 0,
        progress = 0
      const flying = (!!travel && time < 1) || rebound
      if (travel && time < 1) {
        const route = flightPath(move)
        const segment = flightPosition(route, move.jumpAt, time)
        const { j, u, leap } = segment
        const a = pt(route[j]),
          b = pt(route[j + 1])
        at = { x: mix(a.x, b.x, u), y: mix(a.y, b.y, u) }
        progress = time
        facing = heading(a, b)
        if (j > 0 && u < 0.38 && !leap) {
          const d = heading(pt(route[j - 1]), a) - facing
          facing += Math.atan2(Math.sin(d), Math.cos(d)) * (1 - u / 0.38)
        }
        up = segment.up
        size = 1.32
      } else if (rebound) {
        const a = pt(before)
        progress = Math.max(0, (t - contactTime) / (1 - contactTime))
        at = { x: mix(a.x, at.x, progress), y: mix(a.y, at.y, progress) }
        up = 70 * Math.sin(progress * Math.PI)
        facing += Math.PI * 4 * progress
        size = 1
      }
      const u = { id: p.seat + '-' + i + '-' + p.style, p, plane: i, at, size, facing, up, flying, progress }
      units.push(u)
      const key = [at.x, at.y, flying].join()
      const stack = stacks.get(key) ?? []
      stack.push(u)
      stacks.set(key, stack)
    }
  }
  for (const stack of stacks.values()) {
    if (stack.length === 1) continue
    const n = Math.ceil(Math.sqrt(stack.length))
    for (const [i, u] of stack.entries()) {
      const stride = 41 / n
      u.size = Math.min(u.size, 1.3 / n)
      u.at.x += stride * ((i % n) - (n - 1) / 2)
      u.at.y += stride * (Math.floor(i / n) - (Math.ceil(stack.length / n) - 1) / 2)
    }
  }
  return units
}

// Render the physical board only when something changes. The Phaser stage
// composites its cached color buffer and all HUD/mini-game drawing in one canvas.
export class Table {
  view = new View()
  private gpu?: WebGLRenderer
  private stage = new Scene()
  private camera = new OrthographicCamera(-1, 1, 1, -1, 1, 3000)
  private board?: Group
  private cube?: Group
  private goal?: Group
  private planes = new Map<string, Group>()
  private mat?: HTMLCanvasElement
  private still?: HTMLCanvasElement
  private surface = ''
  private frame = ''
  private lost = false
  private onLost = (e: Event) => {
    e.preventDefault()
    this.lost = true
    this.redraw()
  }
  private onRestore = () => {
    this.lost = false
    this.frame = ''
    this.redraw()
  }
  get renderer() {
    return this.gpu && !this.lost ? 'webgl' : 'canvas'
  }
  constructor(private redraw: () => void) {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power',
    })
    if (!gl) return
    try {
      this.gpu = new WebGLRenderer({ canvas, context: gl, alpha: true })
    } catch {
      return
    }
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestore)
    const sun = new DirectionalLight(0xfff3d9, 2)
    sun.position.set(-450, 880, 500)
    this.stage.add(new HemisphereLight(0xfffaff, 0xc5e4ff, 2.1), sun)
  }
  dispose() {
    if (!this.gpu) return
    const canvas = this.gpu.domElement
    canvas.removeEventListener('webglcontextlost', this.onLost)
    canvas.removeEventListener('webglcontextrestored', this.onRestore)
    for (const child of [...this.stage.children]) if (child instanceof Group) remove(child)
    this.planes.clear()
    this.mat = this.still = undefined
    this.gpu.dispose()
    this.gpu.forceContextLoss()
    this.gpu = undefined
  }
  private update(units: Unit[], s: State, t: number, expanded: boolean, theme: number) {
    if (!this.board) {
      this.board = terrain(expanded, theme)
      this.stage.add(this.board)
    }
    for (const [key, obj] of this.planes)
      if (!units.some((u) => u.id === key)) {
        remove(obj)
        this.planes.delete(key)
      }
    for (const u of units) {
      let obj = this.planes.get(u.id)
      if (!obj) {
        obj = aircraft(u.p.seat, u.plane, u.p.style)
        this.planes.set(u.id, obj)
        this.stage.add(obj)
      }
      if (u.p.shield && !obj.children[4]) obj.add(aura(u.p.seat))
      if (obj.children[4]) obj.children[4].visible = u.p.shield
      obj.position.set(u.at.x, u.up + 0.6, u.at.y)
      obj.rotation.set(
        -0.16 * Math.sin(u.progress * 2 * Math.PI),
        u.facing,
        0.23 * Math.sin(u.progress * 3 * Math.PI),
        'YXZ',
      )
      obj.scale.setScalar(u.size)
      animateCraft(obj, t, u.flying)
    }
    if (s.phase === 'pick' && t < 1) {
      if (!this.cube) {
        this.cube = dice()
        this.stage.add(this.cube)
      }
      const q = this.cube
      q.visible = true
      const f = Math.max(0, 1 - t * 1.55)
      q.position.set(360, 86 + Math.sin(f * Math.PI) * 96, 360)
      q.quaternion.copy(diceAttitude(s.die))
      q.rotateX(f * Math.PI * 3)
      q.rotateZ(f * Math.PI * 2)
      q.scale.setScalar(1.35 * Math.min(1, (1 - t) * 6))
    } else if (this.cube) this.cube.visible = false
    if (s.phase === 'fly' && s.moves[0] && t > contactTime && t < 1) {
      if (!this.goal) {
        this.goal = arrival(s.turn)
        this.stage.add(this.goal)
      }
      const m = s.moves[0],
        a = point(s.turn, m.to, m.plane, expanded)
      this.goal.position.set(a.x, 0, a.y)
      animateArrival(this.goal, (t - contactTime) / (1 - contactTime))
    } else if (this.goal) {
      remove(this.goal)
      this.goal = undefined
    }
  }
  draw(c: Pen, l: Layout, s: State, p: Pilot, t: number, theme: number, prior?: State) {
    const expanded = s.players.some((q) => q.seat > 3)
    const surface = theme + ':' + expanded
    if (this.surface !== surface) {
      remove(this.board)
      this.board = undefined
      this.mat = undefined
      this.surface = surface
    }
    const gpu = this.lost ? undefined : this.gpu
    const units = pieces(s, expanded, t, prior)
    const { yaw, tilt, zoom, x, y } = this.view.pos
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw)
    const extent = 728 * (Math.abs(sin) + Math.abs(cos))
    const slope = gpu ? Math.cos(tilt) : 1
    const k = zoom * Math.min(l.vw / extent, l.vh / (extent * slope + (gpu ? 39 : 0)))
    const cx = l.cx + x,
      cy = l.cy + y
    const project = (a: Point, height = 0) => {
      const xx = a.x - 360,
        zz = a.y - 360
      return {
        x: cx + (xx * cos - zz * sin) * k,
        y: cy + ((xx * sin + zz * cos) * slope - height * (gpu ? Math.sin(tilt) : 0.5)) * k,
      }
    }
    c.save()
    c.beginPath()
    c.rect(0, l.vy, l.vw, l.vh)
    c.clip()
    if (gpu) {
      const cam = this.camera
      const range = 1450 * Math.sin(tilt)
      cam.position.set(360 + range * sin, 1450 * slope, 360 + range * cos)
      cam.lookAt(360, 0, 360)
      cam.left = -cx / k
      cam.right = (l.vw - cx) / k
      cam.top = (cy - l.vy) / k
      cam.bottom = cam.top - l.vh / k
      cam.updateProjectionMatrix()
      const dpr = Math.min(c.canvas.width / l.w, Math.sqrt(1060000 / (l.vw * l.vh)))
      const width = Math.round(l.vw * dpr),
        height = Math.round(l.vh * dpr)
      // Rasterize the static layer once per camera/formation change. In
      // particular rolling a die never resubmits 24 parked planes per frame.
      const key = [
        surface,
        width,
        height,
        k,
        cx,
        cy - l.vy,
        yaw,
        tilt,
        ...units.filter((u) => !u.flying).map((u) => u.id + u.p.shield + u.p.planes[u.plane]),
      ].join('|')
      const layer = (this.still ??= document.createElement('canvas'))
      const moving = ((s.phase === 'fly' && s.moves.length > 0) || s.phase === 'pick') && t < 1
      if (this.frame !== key || moving || this.cube?.visible || this.goal) {
        this.update(units, s, t, expanded, theme)
      }
      if (this.frame !== key) {
        this.frame = key
        if (layer.width !== width || layer.height !== height) {
          gpu.setSize(width, height, false)
          layer.width = width
          layer.height = height
        }
        this.board!.visible = true
        if (this.cube) this.cube.visible = false
        if (this.goal) this.goal.visible = false
        for (const unit of units) this.planes.get(unit.id)!.visible = !unit.flying
        gpu.render(this.stage, cam)
        const bg = layer.getContext('2d')!
        bg.clearRect(0, 0, width, height)
        bg.drawImage(gpu.domElement, 0, 0)
      }
      c.drawImage(layer, 0, l.vy, l.vw, l.vh)
      if (moving) {
        this.board!.visible = false
        if (this.cube) this.cube.visible = s.phase === 'pick'
        if (this.goal) this.goal.visible = true
        // Clip both GPU work and the composite to animated objects.
        let left = l.vw,
          top = l.vh,
          right = 0,
          bottom = 0
        const include = (g: Group, r: number) => {
          const a = project({ x: g.position.x, y: g.position.z }, g.position.y)
          const radius = r * k + 3
          left = Math.min(left, a.x - radius)
          top = Math.min(top, a.y - l.vy - radius)
          right = Math.max(right, a.x + radius)
          bottom = Math.max(bottom, a.y - l.vy + radius)
        }
        for (const unit of units) {
          const obj = this.planes.get(unit.id)!
          obj.visible = unit.flying
          if (obj.visible) include(obj, 52 * unit.size)
        }
        if (this.cube?.visible) include(this.cube, 98)
        if (this.goal) include(this.goal, 80)
        const sx = width / l.vw,
          sy = height / l.vh
        const ix = Math.max(0, Math.floor(left * sx)),
          iy = Math.max(0, Math.floor(top * sy))
        const w = Math.min(width, Math.ceil(right * sx)) - ix,
          h = Math.min(height, Math.ceil(bottom * sy)) - iy
        if (w > 0 && h > 0) {
          gpu.setScissor(ix, height - iy - h, w, h)
          gpu.setScissorTest(true)
          gpu.render(this.stage, cam)
          gpu.setScissorTest(false)
          c.drawImage(gpu.domElement, ix, iy, w, h, ix / sx, l.vy + iy / sy, w / sx, h / sy)
        }
      }
    } else {
      if (!this.mat) {
        this.mat = document.createElement('canvas')
        this.mat.width = this.mat.height = 1440
        const ctx = this.mat.getContext('2d')!
        ctx.scale(2, 2)
        atlas(ctx, expanded, theme)
      }
      c.save()
      c.translate(cx, cy)
      c.rotate(yaw)
      c.scale(k, k)
      c.drawImage(this.mat, -360, -360, 720, 720)
      c.restore()
      for (const u of units) {
        const a = project(u.at, u.up)
        if (u.p.shield) dot(c, a.x, a.y, 24 * u.size * k, '#96fffb4d', '#acfff8', 2)
        plane(c, a.x, a.y, yaw - u.facing, 40 * u.size * k, u.p.seat, u.plane + 1, u.p.style)
      }
      if (s.phase === 'pick' && t < 1) die(c, cx, cy, s.die, Math.min(84, l.vw * 0.19), t * 6.28)
    }
    const hits: Zone[] = []
    if (s.phase === 'pick' && s.turn === p.seat) {
      const seen = new Set<number>()
      for (const m of s.moves) {
        const u = units.find((v) => v.p === p && v.plane === m.plane)
        if (!u) continue
        const a = project(u.at, 10 * u.size)
        const r = Math.max(10, u.size * 21 * k)
        dot(c, a.x, a.y, r, '', '#fff', 4)
        dot(c, a.x, a.y, r, '', deep[p.seat], 1.8)
        const target = Math.max(32, r * 2)
        hits.push({ id: 'pick' + m.plane, x: a.x - target / 2, y: a.y - target / 2, w: target, h: target })
        if (seen.has(m.to)) continue
        seen.add(m.to)
        const preview = (d: number) => project(point(p.seat, d, m.plane, expanded), 3)
        const b = preview(m.to)
        const pts = flightPath(m).slice(1).map(preview)
        if (m.from >= 0) pts.unshift(a)
        if (pts.length > 1) {
          c.setLineDash([2, 5])
          path(
            c,
            pts.flatMap((v) => [v.x, v.y]),
            '',
            deep[p.seat],
            3,
          )
          c.setLineDash([])
        }
        const radius = Math.max(8, k * 16)
        star(c, b.x, b.y, radius * 1.23, '#ffe563', ink, 1.7)
        label(c, m.hit.length ? '撞' : m.from < 0 ? '飞' : String(m.plane + 1), b.x, b.y, radius * 1.1, ink)
      }
    }
    c.restore()
    return hits.filter((z) => z.x >= 0 && z.y >= l.vy && z.x + z.w <= l.vw && z.y + z.h <= l.vy + l.vh)
  }
}
