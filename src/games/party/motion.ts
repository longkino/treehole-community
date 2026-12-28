import { PI, cloud, cream, deep, dot, ink, paints, path, plane, rect, shape, star, type Pen } from './art'
import type { MiniScene } from './miniView'

const wrap = (v: number, n: number) => v - Math.floor(v / n) * n
const unit = (n: number) => Math.max(0, Math.min(1, n))

function wash(c: Pen, w: number, h: number, sky: string, horizon: string, ground: string) {
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, sky)
  g.addColorStop(0.66, horizon)
  g.addColorStop(1, ground)
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
}

function oval(c: Pen, x: number, y: number, a: number, b: number, color: string) {
  c.beginPath()
  c.ellipse(x, y, a, b, 0, 0, 2 * PI)
  shape(c, color)
}

// Short local hit effects follow the event, including when its result arrives late.
function burst(c: Pen, x: number, y: number, size: number, age: number, result: number) {
  if (!result || age < 0 || age > 0.55) return
  const u = age / 0.55
  const r = size * (0.32 + 0.8 * Math.sqrt(u))
  const color = result > 0 ? '#ffed69' : '#ff6258'
  c.save()
  c.globalAlpha *= 1 - u * u
  dot(c, x, y, r, '', color, 1 + (1 - u) * size * 0.05)
  for (let i = 0; i < 8; i++) {
    const a = (i * PI) / 4 + u * 0.5
    const d = r * (i % 2 ? 1.35 : 1.08)
    const xx = x + Math.cos(a) * d
    const yy = y + Math.sin(a) * d
    if (i % 2) dot(c, xx, yy, size * 0.05, cream)
    else star(c, xx, yy, size * 0.17, color, result > 0 ? '#c26c00' : '#841738', 1.2)
  }
  c.restore()
}

function sunrise(c: Pen, w: number, h: number, t: number) {
  wash(c, w, h, '#ff898b', '#ffdb92', '#fffacc')
  const d = Math.min(w, h)
  const x = w * 0.74,
    y = h * 0.32
  dot(c, x, y, d * 0.26, '#ffffde24')
  dot(c, x, y, d * 0.19, '#ffffde60')
  dot(c, x, y, d * 0.15, '#fffbcc')
  for (let i = 0; i < 5; i++) {
    const a = wrap((i * 0.67 - t * 0.06) * w, w + 60) - 30
    const b = h * (0.15 + 0.08 * (i % 3))
    const s = d * 0.017
    const wing = b - s * (0.5 + Math.sin(i + t * 6))
    path(c, [a - s * 1.8, wing, a, b, a + s * 1.8, wing], '', '#a8566e', s * 0.4)
  }
  // Mountain silhouettes and clouds move more slowly than the runway.
  const span = Math.min(w * 0.47, h * 0.86)
  for (let i = 0; i < 2; i++) {
    const y = (0.44 + i * 0.13) * h
    c.beginPath()
    c.moveTo(-span, h)
    for (let left = -wrap((t + 10) * (0.13 + 0.17 * i) * span, span); left < w; left += span) {
      c.lineTo(left, y + h * 0.15)
      c.bezierCurveTo(left + span * 0.25, y + 0.12 * h, left + span * 0.33, y - h * 0.24, left + span * 0.6, y)
      c.lineTo(left + span, y + h * 0.15)
    }
    c.lineTo(w + span, h)
    shape(c, i ? '#b780ac' : '#e99594')
  }
  for (let i = 0; i < 7; i++) {
    const scale = (d / 360) * (0.48 + (i % 3) * 0.33)
    const x = wrap(i * (w + d) * 0.421 - d * (0.08 + 0.027 * i) * t, w + 120 * scale)
    cloud(c, x - 60 * scale, (i % 3 === 0 ? 0.31 : 0.6 + (i % 2) * 0.07) * h, scale)
  }
}

function rabbit(
  c: Pen,
  x: number,
  y: number,
  size: number,
  seat: number,
  t: number,
  air: number,
  hit: boolean,
) {
  const stride = Math.sin(t * 23)
  const f = size / 90
  c.save()
  c.translate(x, y)
  c.scale(f, f)
  c.rotate(hit ? -0.31 : 0.06 * stride)
  const leg = air > 0 ? 8 : stride * 10
  for (const side of [-1, 1]) {
    const dy = Math.max(0, side * Math.cos(t * 23) * 7)
    rect(c, -10 + side * (9 + leg), -12 - dy, 23, 12, 6, paints[seat], ink, 2.5)
  }
  c.translate(0, -Math.abs(stride) * 3)
  dot(c, -16, -20, 9, '#fff', ink, 2.4)
  dot(c, 0, -24, 19, cream, ink, 2.7)
  dot(c, 9, -23, 9, '#ffd6b3')
  const flap = Math.sin(t * 18) * 4
  path(
    c,
    [-7, -35, -31, -36 + flap, -51, -43 + flap, -46, -35 + flap, -53, -29 + flap, -32, -25 + flap, -7, -28],
    paints[seat],
    ink,
    2.5,
  )
  rect(c, -19, -38, 39, 12, 5, deep[seat], ink, 2.6)
  dot(c, 13, -32, 4, '#ffcf46')
  rect(c, air ? -23 : -16 - stride * 8, -30, 15, 12, 6, '#fff8e5', ink, 2.5)
  for (const side of [-1, 1]) {
    c.save()
    c.translate(1 + side * 12, -63)
    c.rotate(-0.95 + 0.38 * side + stride * 0.1 + air * 0.32)
    rect(c, -8, -33, 16, 39, 8, cream, ink, 2.7)
    rect(c, -3, -28, 6, 27, 3, '#ffa1a1')
    c.restore()
  }
  rect(c, -22, -73, 50, 40, 18, cream, ink, 3)
  for (const side of [-1, 1]) {
    const dx = 9 + 10 * side
    if (hit) {
      path(c, [dx - 3, -54, dx + 3, -48], '', ink, 2.5)
      path(c, [dx - 3, -48, dx + 3, -54], '', ink, 2.5)
    } else dot(c, dx, -51, 3, ink)
    oval(c, 8 + 13 * side, -44, 4, 2.7, '#ff998e')
    rect(c, dx - 9, -76, 18, 14, 6, '#ffbd40', ink, 2.5)
    rect(c, dx - 6, -73, 12, 8, 4, '#3388aa')
    path(c, [dx - 4, -69, dx, -71], '', cream, 1.8)
  }
  path(c, [7, -46, 11, -46, 9, -43], ink, ink, 1.5)
  c.restore()
}

function thunder(c: Pen, x: number, y: number, r: number) {
  c.save()
  c.translate(x, y)
  c.scale(r / 42, r / 42)
  path(c, [-5, -22, -12, -10, -3, -10, -8, 0, 12, -14, 4, -14, 12, -22], '#ffdf44', '#51274b', 2.5)
  rect(c, -23, -36, 46, 23, 11, '#584582', ink, 2.5)
  dot(c, -2, -32, 13, '#584582', ink, 2.5)
  rect(c, -19, -31, 38, 13, 6, '#584582')
  path(c, [-10, -37, -7, -40, -3, -40], '', '#bdadf3', 2.4)
  for (const side of [-1, 1]) path(c, [side * 13, -28, side * 5, -24], '', '#ffedac', 3.3)
  c.restore()
}

// A second, higher runway leaves both the local jump arc and the incoming
// hazards clear. Small team-coloured silhouettes keep running on narrow phones.
function runners(c: Pen, v: MiniScene) {
  const { rivals, seat, w, h, t } = v
  const count = rivals.length - 1
  if (count < 1) return
  const spacing = Math.min((w * 0.6) / count, h * 0.37, w * 0.19)
  const size = Math.min(spacing * 0.88, h * 0.172, w * 0.112, 52)
  const floor = h * 0.36
  const track = count * spacing
  const x = w * 0.68 - track / 2
  c.save()
  c.globalAlpha *= 0.94
  rect(c, x, floor, track, size * 0.29, size * 0.15, '#bacef0', '#725e91', 1)
  rect(c, x, floor, track, size * 0.16, size * 0.08, cream)
  let rank = 0
  for (const r of rivals) {
    if (r.seat === seat) continue
    const cx = x + (rank++ + 0.5) * spacing
    const u = unit((t - r.jump) / 0.74)
    const air = 4 * u * (1 - u)
    const swing = Math.sin(23 * t + r.seat)
    const coat = paints[r.seat]
    oval(c, cx, floor + size * 0.065, size * (0.33 - 0.21 * air), size * 0.067, deep[r.seat])
    c.save()
    c.translate(cx, floor - air * Math.min(h * 0.153, size * 1.35))
    c.scale(size / 32, size / 32)
    const leg = air > 0 ? 6 : swing * 5
    for (const d of [-1, 1]) rect(c, -4 + d * (5 + leg), -5, 9, 5, 2.5, coat, ink, 1.6)
    c.translate(0, -Math.abs(swing) * 1.3)
    const flap = 2 * swing + 2 * air
    path(c, [-5, -11, -16, -15 + flap, -14, -9 + flap, -7, -7], coat, ink, 1.4)
    rect(c, -8, -15, 16, 12, 5, coat, ink, 1.6)
    for (const d of [-1, 1]) {
      const ex = d * 4
      path(c, [ex, -20, ex - 6, -29 + flap], '', ink, 6.4)
      path(c, [ex, -20, ex - 6, -29 + flap], '', coat, 3.7)
    }
    rect(c, -10, -23, 21, 15, 7, coat, ink, 1.7)
    oval(c, 2, -14.5, 7.6, 4.8, cream)
    dot(c, 0, -15, 1.55, ink)
    dot(c, 6, -15, 1.55, ink)
    c.restore()
  }
  c.restore()
}

function jump(c: Pen, v: MiniScene) {
  const { w, h, t, seat } = v
  sunrise(c, w, h, t)
  runners(c, v)
  const x = w * 0.23,
    floor = h * 0.81
  const speed = w * 0.64
  const size = Math.min(h * 0.31, w * 0.23, 112)
  const tile = Math.max(h * 0.11, w / 20)
  c.fillStyle = '#a0e0ff'
  c.fillRect(0, floor, w, h - floor)
  for (let left = -wrap(t * speed, tile * 2); left < w + tile; left += tile * 2) {
    dot(c, left, floor + tile * 0.42, tile * 0.67, '#caf2ff')
    dot(c, left + tile, floor + tile * 0.36, tile * 0.6, '#ddf6ff')
  }
  rect(c, -8, floor, w + 16, tile * 0.44, 0, cream)
  path(c, [0, floor, w, floor], '', '#4e4874', 2)
  const u = unit((t - v.jump) / 0.74)
  const air = 4 * u * (1 - u)
  const height = Math.min(h * 0.393, size * 1.8)
  const obstacle = height * 0.39
  // The lit part of the runway shows where a cloud can safely be jumped.
  const canJump = u === 1 && v.events.some((e) => e.at - t >= 0.09 && e.at - t <= 0.65)
  const from = x + 0.09 * speed
  const length = 0.56 * speed
  const pad = Math.min(h * 0.115, w * 0.065)
  rect(
    c,
    from,
    floor + 3,
    length,
    pad,
    pad * 0.36,
    canJump ? '#ffdf3d' : '#c4e5ef',
    canJump ? '#973924' : '#68acc8',
    1.8,
  )
  for (let i = 1; i <= 3; i++) {
    const a = from + (length * i) / 4
    const b = floor + 3 + pad * 0.48
    const d = pad * 0.23
    path(
      c,
      [a - d, b + d * 0.45, a, b - d * 0.45, a + d, b + d * 0.45],
      '',
      canJump ? '#8e3425' : '#6a9ab5',
      d * 0.61,
    )
  }
  oval(c, x, floor + 3, size * (0.42 - 0.18 * air), size * 0.065, '#5563955e')
  for (let i = 0; i < 4; i++) {
    const k = wrap(i / 4 + t * 2.6, 1)
    dot(c, x - size * 0.13 - k * speed * 0.18, floor - size * 0.12 * k, (1 - k) * size * 0.09, '#fff')
  }
  let hurt = false
  for (let i = 0; i < v.events.length; i++) {
    const age = t - v.events[i].at
    const left = x - age * speed
    const result = v.results[i]
    if (left > -obstacle && left < w + obstacle) thunder(c, left, floor - 2, obstacle)
    if (age >= 0 && age < 0.55) {
      hurt ||= result < 0 && age < 0.3
      burst(c, x, floor - height * 0.46, size * 0.72, age, result)
    }
  }
  rabbit(c, x, floor - height * air, size, seat, t, air, hurt)
}

function cosmos(c: Pen, w: number, h: number, t: number) {
  wash(c, w, h, '#171848', '#3b3785', '#127fa1')
  const d = Math.min(w, h)
  for (let i = 0; i < 46; i++) {
    const x = (((i * 31 + 12) % 47) / 47) * w
    const y = wrap((i * 0.281 + t * (0.12 + 0.041 * (i % 6))) * (h + 32), h + 32) - 16
    if (i % 6 === 0) star(c, x, y, d * (0.01 + 0.004 * Math.sin(i + t * 4)), '#ffe1b7')
    else if (i % 3 === 0) path(c, [x, y, x, y + d * 0.034], '', '#87efef88', 2)
    else dot(c, x, y, ((i % 3) + 1) * 0.8, '#f7f8ffad')
  }
  c.save()
  c.translate(w * 0.81, h * (0.19 + t * 0.016))
  c.rotate(-0.36)
  c.globalAlpha *= 0.8
  const r = d * 0.134
  oval(c, 0, 0, r * 1.51, r * 0.28, '#bd80db')
  dot(c, 0, 0, r, '#7653b0')
  dot(c, r * 0.05, -r * 0.09, r * 0.9, '#af70c9')
  rect(c, -r * 0.66, -r * 0.67, r * 1.29, r * 0.18, r * 0.09, '#d589bb')
  c.beginPath()
  c.ellipse(0, 0, r * 1.51, r * 0.29, 0, 0, PI)
  shape(c, '', '#f1a7c8', r * 0.15)
  c.restore()
}

function hoop(c: Pen, x: number, y: number, a: number, b: number, front: boolean, result: number) {
  const size = Math.min(a * 0.17, b * 0.47, 16)
  c.beginPath()
  c.ellipse(x, y, a + size / 2, b, 0, front ? 0 : PI, front ? PI : PI * 2)
  shape(c, '', result < 0 ? '#9e2151' : '#9d4909', size + 3)
  shape(c, '', result < 0 ? '#ff6a75' : result > 0 ? '#82ffd1' : '#ffbd22', size)
  shape(c, '', result < 0 ? '#ffd4c4' : '#fff799', size * 0.39)
  if (!front) {
    star(c, x, y, Math.min(a * 0.22, b * 0.61), '#ffe046', '#fff2ca', 1.5)
    star(c, x - a * 0.76, y - b * 0.68, size * 0.98, cream)
  }
}

// Only remote planes ease towards the latest sample. The local plane responds
// to the finger immediately and uses the same position as collision checks.
type Remote = { x: number; t: number }
const formation = new WeakMap<Pen, Remote[]>()
function wingmates(c: Pen, v: MiniScene) {
  const { w, h, t, seat, rivals } = v
  const count = rivals.length - 1
  if (count < 1) return
  const spacing = Math.min((h * 0.53) / count, w * 0.145, 62)
  const size = Math.min(spacing * 0.97, h * 0.16, w * 0.092, 44)
  let samples = formation.get(c)
  if (!samples) formation.set(c, (samples = []))
  let rank = 0
  c.save()
  c.globalAlpha *= 0.86
  for (const r of rivals) {
    if (r.seat === seat) continue
    const sample = (samples[r.seat] ??= { x: r.x, t })
    const dt = t - sample.t
    const dx = r.x - sample.x
    sample.x += dx * (dt < 0 || dt > 0.3 ? 1 : 1 - Math.exp(-dt * 23))
    sample.t = t
    const y = h * 0.33 + spacing * (rank++ - (count - 1) / 2)
    c.save()
    c.translate(sample.x * w, y)
    c.rotate(Math.max(-0.43, Math.min(0.43, dx * 1.6)))
    c.scale(size / 34, size / 34)
    const hull = paints[r.seat]
    path(c, [-3, 8, 0, 20 + Math.sin(t * 33) * 3, 3, 8], '#ffc973')
    path(
      c,
      [
        0, -15, 4, -6, 16, 0, 16, 5, 4, 3, 3, 8, 8, 11, 8, 14, -8, 14, -8, 11, -3, 8, -4, 3, -16, 5, -16, 0, -4,
        -6,
      ],
      hull,
      ink,
      3.5,
    )
    shape(c, '', cream, 1.5)
    rect(c, -2.6, -6, 5.2, 9, 2.6, ink)
    rect(c, -1.6, -5, 3.2, 3.6, 1.6, '#b9fdff')
    c.restore()
  }
  c.restore()
}

function rings(c: Pen, v: MiniScene) {
  const { w, h, t } = v
  cosmos(c, w, h, t)
  wingmates(c, v)
  const x = v.x * w,
    y = 0.76 * h
  const size = Math.min(w * 0.175, h * 0.32, 98)
  const a = w * 0.14,
    b = Math.min(a * 0.52, h * 0.135)
  const speed = h * 0.515
  c.setLineDash([3, 8])
  path(c, [x, 0, x, y], '', '#ffffff60', 1.6)
  path(c, [0, y, w, y], '', '#91ebff66', 1.6)
  c.setLineDash([])
  for (const side of [-1, 1]) {
    const trail = x + side * size * 0.36
    path(c, [trail - size * 0.049, y, trail, y + h * 0.3, trail + size * 0.049, y], '#afffffaa')
  }
  for (let i = 0; i < v.events.length; i++) {
    const e = v.events[i]
    const yy = y + (t - e.at) * speed
    if (yy < -b * 1.7 || yy > h + b * 1.7) continue
    hoop(c, e.x * w, yy, a, b, false, v.results[i])
  }
  const flame = size * (0.74 + Math.sin(t * 32) * 0.08)
  oval(c, x, y + flame * 0.73, size * 0.095, flame * 0.57, '#ff9a3d')
  oval(c, x, y + flame * 0.61, size * 0.07, flame * 0.44, '#fffcaf')
  dot(c, x, y, size * 0.46, '#adf8ff23', '#dcfff492', size * 0.027)
  plane(c, x, y, 0, size, v.seat, v.seat + 1)
  for (let i = 0; i < v.events.length; i++) {
    const e = v.events[i]
    const age = t - e.at
    const yy = y + age * speed
    if (yy < -b * 1.7 || yy > h + b * 1.7) continue
    const result = v.results[i]
    hoop(c, e.x * w, yy, a, b, true, result)
    burst(c, e.x * w, yy, Math.min(a, h * 0.22), age, result)
  }
}

export function motion(c: Pen, v: MiniScene) {
  c.save()
  if (v.kind === 'jump') jump(c, v)
  else rings(c, v)
  c.restore()
}
