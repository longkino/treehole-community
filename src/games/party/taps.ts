import { PI, cream, dot, ink, label, paints, path, rect, shape, star, type Pen } from './art'
import type { MiniScene } from './miniView'

function wash(c: Pen, { w, h }: MiniScene, top: string, bottom: string) {
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
}

function burst(c: Pen, x: number, y: number, r: number, t: number, good: boolean) {
  if (t < 0 || t >= 0.42) return
  c.save()
  c.translate(x, y)
  const u = t / 0.42
  const d = r * (0.65 + 1.35 * Math.sqrt(u))
  const color = good ? '#ffe958' : '#ff5974'
  c.globalAlpha *= 1 - u * u
  dot(c, 0, 0, d * 0.76, '', good ? '#fff' : color, 2.5 * (1 - u))
  for (let i = 0; i < 10; i++) {
    c.rotate(PI / 5)
    if (i % 2) star(c, d, 0, (1 - u) * r * 0.25, color, ink)
    else dot(c, d * 0.88, 0, (1 - u) * r * 0.13, cream)
  }
  c.restore()
}

// Colour and silhouette identify targets independently, even at minimum size.
function bubble(c: Pen, x: number, y: number, radius: number, bad: boolean, age: number) {
  c.save()
  c.translate(x, y)
  const s = (radius / 32) * Math.min(1, 0.52 + 4 * age, 0.5 + 3 * (1.12 - age))
  c.scale(s, s)
  if (bad) {
    const points: number[] = []
    for (let i = 0; i < 24; i++) {
      const a = (i * PI) / 12 + age * 0.7
      const r = i % 2 ? 23 : 34
      points.push(r * Math.sin(a), r * Math.cos(a))
    }
    path(c, points, '#251840', '#ff95ac', 2)
    dot(c, 0, 0, 23, '#392653')
    dot(c, -8, -13, 5, '#614479')
    for (const sign of [-1, 1]) {
      path(c, [sign * 16, -7, sign * 5, -1, sign * 14, 2], '#ff4263', '#ffd7d0', 1.5)
    }
    path(c, [-9, 12, -5, 8, 0, 12, 5, 8, 9, 12], '', cream, 2.8)
  } else {
    dot(c, 0, 2, 31, '#06466f91')
    dot(c, 0, 0, 30, '#8bf6ffff', '#fbffff', 2)
    dot(c, 1, 2, 25, '#ff971a', '#903b0c', 2)
    dot(c, 0, -1, 23, '#ffd74a')
    c.rotate(0.17 * Math.sin(age * 7))
    star(c, 0, -1, 19, '#fff8a3', '#cc5b0f', 2)
    dot(c, -14, -20, 5, '#fff')
    dot(c, -21, -12, 2.5, '#fff')
    c.beginPath()
    c.arc(0, 0, 30, -PI / 2, PI * (1.5 - (age * 2) / 1.12))
    shape(c, '', '#fffa92', 3)
  }
  c.restore()
}

function reef(c: Pen, v: MiniScene) {
  const { w, h, t } = v
  wash(c, v, '#42d2de', '#06588f')
  const scale = Math.min(w / 370, h / 330, 1.4)
  for (let i = 0; i < 5; i++) {
    const x = w * (i * 0.27 + Math.sin(t * 0.6 + i) * 0.026)
    path(c, [x, 0, x + w * 0.1, 0, x - w * 0.02, h, x - w * 0.23, h], '#d5ffff20')
  }
  for (let i = 0; i < 14; i++) {
    const x = (w * ((37 * i) % 89)) / 89 + 5 * Math.sin(i + t)
    const y = h * ((3 + (51 * i) / 97 - t * 0.072) % 1)
    dot(c, x, y, (3 + (i % 5)) * scale, '#ffffff0c', '#d0fffc69', 1.3)
  }
  for (let i = 0; i < 6; i++) {
    const x = ((i * 0.34 + t * 0.058 + 1) % 1) * (w + 60) - 30
    const y = (0.22 + ((i * 0.36) % 0.63)) * h + 7 * Math.sin(t * 2 + i)
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    path(c, [-14, 0, -24, -8, -24, 8], '#00467850')
    c.beginPath()
    c.ellipse(0, 0, 16, 7, 0, 0, PI * 2)
    shape(c, '#00467850')
    c.restore()
  }
  for (const side of [-1, 1]) {
    c.save()
    c.translate(side < 0 ? w : 0, h)
    c.scale(side * scale, scale)
    dot(c, 28, 55, 96, '#06446e')
    for (let i = 0; i < 6; i++) {
      const x = i * 18 + 3
      const y = -(90 - i * 11 + (i % 2) * 35)
      const sway = Math.sin(i + t * 1.9) * 8
      c.beginPath()
      c.moveTo(x, 4)
      c.bezierCurveTo(x + 24, -26, x - 24, y + 28, x + sway, y)
      c.bezierCurveTo(x + 4, y + 28, x + 32, -26, x + 10, 4)
      shape(c, i % 2 ? '#26b9ac' : '#078c9e')
    }
    path(c, [35, 6, 31, -24, 38, -48], '', '#ff806e', 11)
    path(c, [14, -40, 18, -27, 32, -21, 51, -23, 58, -37], '', '#ff806e', 9)
    dot(c, 63, 38, 48, '#1284a1')
    dot(c, 3, 30, 49, '#087192')
    c.restore()
  }
  if (t < 0) {
    bubble(c, w * 0.28, h * 0.5, v.radius, false, 0.5)
    bubble(c, w * 0.72, h * 0.5, v.radius, true, 0.5)
  }
  v.events.forEach((e, i) => {
    const age = t - e.at
    if (age < 0) return
    const x = e.x * w,
      y = e.y * h
    if (v.results[i]) {
      const dt = t - v.stamps[i]
      burst(c, x, y, v.radius, dt, !e.bad)
      if (dt >= 0 && dt < 0.35) {
        if (e.bad) {
          path(c, [x - 10, y - 10, x + 10, y + 10], '', '#ff5571', 6)
          path(c, [x + 10, y - 10, x - 10, y + 10], '', '#ff5571', 6)
        } else star(c, x, y - dt * 76, 20 - dt * 20, '#ffdf47', cream, 2)
      }
    } else if (age < 1.12) bubble(c, x, y, v.radius, e.bad, age)
  })
}

// A camera with a traffic-light lens. Its eye changes shape as well as hue.
function shutter(c: Pen, v: MiniScene) {
  const { w, h, t } = v
  const i = Math.max(
    0,
    v.events.findLastIndex((e) => e.y <= t),
  )
  const e = v.events[i]
  const dt = t - v.stamps[i]
  const success = v.results[i] > 0
  const early = v.stamps[i] >= 0 && v.stamps[i] < e.at
  const missed = t >= e.at + 0.78 || v.results[i] < 0
  const go = !success && !missed && !early && t >= e.at
  const bright = go || success
  const light = bright ? '#71ff97' : '#ff533f'
  const text = success
    ? Math.round((v.stamps[i] - e.at) * 1000) + ' ms'
    : early
      ? '抢早了'
      : missed
        ? '慢了一步'
        : go
          ? '快点！'
          : '等绿灯'
  wash(c, v, bright ? '#31c8b2' : '#ffae54', bright ? '#dcff94' : '#ffda82')
  const scale = Math.min(w / 308, h / 238, 1.68)
  c.save()
  c.translate(w / 2, h * 0.458)
  c.save()
  c.rotate(t * 0.19)
  const extent = Math.max(w, h)
  for (let ray = 0; ray < 16; ray++) {
    c.rotate(PI / 8)
    path(c, [0, 0, extent, 0, extent, extent / 5], '#ffffc255')
  }
  c.restore()
  c.scale(scale, scale)
  for (const side of [-1, 1]) {
    c.save()
    c.scale(side, 1)
    for (let j = 0; j < 3; j++) {
      c.rotate(0.25 * j - 0.17)
      path(c, [109, -9, 142, -12, 141, -3], cream)
    }
    c.restore()
  }
  const pull = go ? 1.05 + 0.045 * Math.cos((t - e.at) * 30) : success && dt < 0.16 ? 0.94 : 1
  c.save()
  c.scale(pull, pull)
  c.translate(0, bright ? 0 : 3 * Math.sin(t * 4))
  rect(c, -73, -70 + (success ? 10 : 0), 38, 24, 6, '#ff5f4a', ink, 4)
  rect(c, -28, -76, 65, 27, 8, '#4983a0', ink, 4)
  rect(c, -96, -57, 192, 125, 25, '#b9643f', ink, 4)
  rect(c, -96, -61, 192, 120, 24, cream, ink, 4)
  rect(c, -95, -27, 190, 58, 2, '#426582', ink, 3)
  rect(c, 51, -51, 31, 17, 5, '#ffe470', ink, 3)
  for (let j = 0; j < 4; j++)
    dot(
      c,
      -76,
      -20 + j * 13,
      4.8,
      j < i ? (v.results[j] > 0 ? '#78ffae' : '#ff9789') : j === i ? '#ffd74a' : ink,
    )
  dot(c, 0, 4, 67, '#16304f', ink, 4)
  dot(c, 0, 0, 64, '#7cacca', ink, 3)
  dot(c, 0, 0, 55, '#182845', ink, 3)
  dot(c, 0, 0, 47, light)
  dot(c, 0, 0, 40, bright ? '#17be71' : '#d42c42')
  dot(c, -27, -27, 7, '#ffffffb0')
  if (bright) {
    if (success) path(c, [-21, 1, -5, 17, 24, -15], '', cream, 11)
    else path(c, [3, -32, -20, 4, -3, 4, -7, 32, 22, -6, 5, -6, 14, -32], cream, ink, 3)
  } else if (early || missed) {
    path(c, [-17, -17, 17, 17], '', cream, 10)
    path(c, [17, -17, -17, 17], '', cream, 10)
  } else {
    rect(c, -20, -19, 14, 38, 4, cream)
    rect(c, 6, -19, 14, 38, 4, cream)
  }
  c.restore()
  if (success || early) burst(c, 0, 0, 70, dt, success)
  rect(c, -88, 76, 176, 45, 23, ink)
  label(c, text, 0, 97, 30, bright ? '#94ffb7' : cream, 155, 900)
  c.restore()
}

function rocket(c: Pen, v: MiniScene, thrust: number) {
  const color = paints[v.seat]
  if (thrust > 0) {
    const flame = 9 + (24 + Math.sin(v.t * 58) * 6) * thrust
    path(c, [-12, 32, -15, 45, -9, 42, 0, 40 + flame, 9, 42, 15, 45, 12, 32], '#ff8132', ink, 2)
    path(c, [-8, 34, 0, 40 + flame * 0.65, 8, 34], '#fff282')
  }
  rect(c, -15, 21, 30, 14, 3, '#7499be', ink, 3)
  for (const sign of [-1, 1]) {
    c.save()
    c.scale(sign, 1)
    path(c, [14, -1, 31, 14, 35, 37, 10, 23], color, ink, 3)
    c.restore()
  }
  c.beginPath()
  c.moveTo(0, -50)
  c.bezierCurveTo(22, -32, 27, -3, 15, 26)
  c.lineTo(-15, 26)
  c.bezierCurveTo(-27, -3, -22, -32, 0, -50)
  shape(c, cream, ink, 3)
  path(c, [0, -50, 10, -39, 17, -26, 0, -23, -17, -26, -10, -39], color, ink, 3)
  dot(c, 0, -3, 14, '#78dfef', ink, 3)
  dot(c, -5, -8, 4, cream)
  path(c, [-14, 18, 14, 18], '', color, 5)
}

function launch(c: Pen, v: MiniScene) {
  const { w, h, t } = v
  const i = Math.max(
    0,
    v.events.findLastIndex((e) => e.at <= t),
  )
  const e = v.events[i]
  const won = v.results[i] > 0
  const dt = t - v.stamps[i]
  const over = v.results[i] !== 0 || t >= e.at + 2.25
  // The previous launch's release value is retained until the next press.
  const power = v.held || over ? Math.max(0, Math.min(1, v.power)) : 0
  const green = Math.abs(e.x - power) <= 0.13001
  const tooMuch = power > e.x + 0.13001
  wash(c, v, '#1f2455', '#796ec9')
  const side = w > h * 1.48
  const s = Math.min((side ? w * 0.3 : w) / 174, h / (side ? 150 : 293), 1.9)
  for (let j = 0; j < 41; j++) {
    const x = (((j * 53) % 97) * w) / 97,
      y = (((j * 41) % 83) * h) / 83
    const r = (2.5 + Math.cos(t * 4 + j)) * Math.min(1, s)
    if (j % 6 === 0) star(c, x, y, r * 2, cream)
    else dot(c, x, y, r * 0.6, '#f0ffffae')
  }
  c.save()
  c.translate(w * 0.84, h * 0.14)
  c.rotate(-0.28)
  c.scale(s * 0.87, s * 0.87)
  dot(c, 0, 0, 26, '#b4a4ff', ink, 2)
  c.beginPath()
  c.ellipse(0, 0, 44, 8, 0, 0, PI)
  shape(c, '', '#ffd17a', 6)
  dot(c, 9, -10, 6, '#9580da')
  dot(c, -3, -15, 3, '#9580da')
  c.restore()
  // Each launch has its own deadline. Show time left even while the finger
  // is covering the power meter, and keep the outcome until the next wave.
  const meter = Math.max(0.8, Math.min(1.25, s))
  c.save()
  if (side) c.translate(w * 0.634 - 56 * meter, -4 * meter)
  c.scale(meter, meter)
  rect(c, 10, 10, 93, 32, 11, '#101734b8')
  const remaining = Math.max(0, Math.min(1, 1 - (t - e.at) / 2.25))
  for (let k = 0; k < 4; k++) {
    const x = 25 + k * 21
    star(c, x, 23, 8, v.results[k] > 0 ? '#ffe34f' : v.results[k] < 0 ? '#ff7583' : k === i ? cream : '#696a99')
  }
  rect(c, 18, 34, 77, 4, 2, '#505374')
  rect(c, 18, 34, 77 * remaining, 4, 2, remaining < 0.33 ? '#ffb083' : '#85efde')
  c.restore()
  const x = side ? w * 0.18 : w / 2
  const y = side ? h * 0.49 : h * 0.32
  const lift = won ? Math.max(0, dt) ** 2 * h * 4 : 0
  const shake = over && !won && dt < 0.36 ? 4 * Math.sin(65 * dt) : v.held ? power * Math.sin(t * 58) : 0
  c.save()
  c.translate(x + shake, y - lift)
  c.scale(s, s)
  rocket(c, v, won ? 1.8 : v.held ? power : 0)
  c.restore()
  if (over) burst(c, x, y, 50 * s, dt, won)
  const barW = Math.min(w * (side ? 0.55 : 0.8), 495)
  const bx = (side ? w * 0.634 : w / 2) - barW / 2
  const by = h * (side ? 0.615 : 0.805)
  const bh = Math.min(44, Math.max(23, h * 0.088))
  const title = over
    ? won
      ? '发射成功！'
      : '没对准'
    : !v.held
      ? '按住蓄力'
      : green
        ? '松手！'
        : tooMuch
          ? '过头了'
          : '继续按住'
  const size = Math.max(16, Math.min(32, h * 0.1))
  label(
    c,
    title,
    bx + barW / 2,
    by - bh / 2 - size,
    size,
    won || (green && !over) ? '#90ffbe' : cream,
    barW,
    890,
    ink,
    4,
  )
  rect(c, bx - 5, by - bh / 2 - 5, barW + 10, bh + 10, 10, cream, ink, 3)
  rect(c, bx, by - bh / 2, barW, bh, 6, '#292457')
  if (power > 0) rect(c, bx, by - bh / 2, barW * power, bh, 5, tooMuch ? '#f97b60' : '#ffcc49')
  const left = bx + barW * (e.x - 0.13)
  rect(c, left, by - bh / 2 - 1, barW * 0.26, bh + 2, 3, green ? '#8fff80' : '#25d685', ink, 2)
  for (const sign of [-1, 1]) {
    const dx = bx + e.x * barW + sign * barW * 0.09
    path(c, [dx, by - bh * 0.22, dx - sign * bh * 0.16, by, dx, by + bh * 0.22], '', '#056e51', 3)
  }
  const needle = bx + barW * power
  rect(c, needle - 4, by - bh * 0.5 - 4, 8, bh + 8, 4, cream, ink, 2)
  path(
    c,
    [needle - 9, by + bh * 0.5 + 16, needle, by + bh * 0.5 + 4, needle + 9, by + bh * 0.5 + 16],
    '#ffe245',
    ink,
    2,
  )
}

export function taps(c: Pen, v: MiniScene) {
  c.save()
  if (v.kind === 'pop') reef(c, v)
  else if (v.kind === 'signal') shutter(c, v)
  else launch(c, v)
  c.restore()
}
