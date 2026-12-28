import { PI, ink, deep, cream, dot, rect, path, shape, star, label, names, type Pen } from './art'
import type { MiniScene } from './miniView'

const gold = '#ffdc52'
function oval(c: Pen, x: number, y: number, a: number, b: number, fill: string, stroke = '', line = 1) {
  c.beginPath()
  c.ellipse(x, y, a, b, 0, 0, PI * 2)
  shape(c, fill, stroke, line)
}

function ocean(c: Pen, w: number, h: number, t: number) {
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#77ede3')
  g.addColorStop(0.42, '#19bed5')
  g.addColorStop(1, '#0b6395')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  const f = Math.min(w / 360, h / 320, 1.65)
  for (let i = 0; i < 34; i++) {
    const x = w * (((i * 41) % 109) / 109) + Math.sin(i + t * 1.7) * 7 * f
    const y = h * (((i * 13) % 71) / 71) + Math.cos(i + t) * 4 * f
    const r = (4 + (i % 6)) * f
    c.beginPath()
    c.moveTo(x - r, y)
    c.quadraticCurveTo(x - r * 0.5, y + r * 0.45, x, y)
    c.quadraticCurveTo(x + r * 0.5, y + r * 0.45, x + r, y)
    shape(c, '', i % 3 ? '#e3fffc77' : '#c7fff63d', 1.7 * f)
  }
}

function horizon(c: Pen, w: number, top: number, height: number, t: number) {
  const bottom = top + height
  const sky = c.createLinearGradient(0, 0, 0, bottom)
  sky.addColorStop(0, '#61cdff')
  sky.addColorStop(1, '#ffe3a2')
  c.fillStyle = sky
  c.fillRect(0, 0, w, bottom)
  const r = Math.min(w * 0.095, height * 0.41)
  dot(c, w * 0.69, bottom - r * 1.11, r * 1.23, '#fffaac42')
  dot(c, w * 0.69, bottom - r * 1.11, r, '#fff5c1')
  for (let j = 0; j < 2; j++) {
    const step = w / (j + 4)
    c.beginPath()
    c.moveTo(0, bottom)
    for (let k = 0; k < 4 + j; k++) {
      const x = k * step,
        y = bottom - height * (0.6 - j * 0.25) * (0.79 + Math.sin(k * 3.8 + j) * 0.35)
      c.bezierCurveTo(x + step * 0.2, bottom, x + step * 0.47, y, x + step * 0.64, y + 4)
      c.bezierCurveTo(x + step * 0.85, y + 4, x + step * 0.88, bottom, x + step, bottom)
    }
    shape(c, j ? '#138b98' : '#47b3b3')
  }
  path(c, [0, bottom, w, bottom], '', '#cafff8', 2)
  for (let j = 0; j < 4; j++) {
    const x = (0.16 + 0.095 * j) * w + Math.cos(t * 0.85 + j) * 7
    const y = top + height * (j % 2 ? 0.28 : 0.44)
    const wing = y - 4 - Math.sin(t * 4 + j) * 2
    path(c, [x - 7, wing, x, y, x + 7, wing], '', '#225878', 2)
  }
}

function coin(c: Pen, x: number, y: number, r: number) {
  dot(c, x, y, r, gold, '#8b4216', r * 0.18)
  dot(c, x, y, r * 0.68, '#ffb128', '#fff07b', r * 0.12)
  rect(c, x - r * 0.12, y - r * 0.43, r * 0.24, r * 0.86, r * 0.1, '#fff4ac')
}

function island(c: Pen, x: number, y: number, scale: number, lane: number, t: number, open: boolean) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  oval(c, 0, 18, 54, 17, '#c1ffeba1')
  oval(c, 0, 18, 48, 14, '#db8239', ink, 2)
  oval(c, 0, 14, 48, 14, '#ffde87', ink, 2)
  oval(c, 0, 11, 41, 11, '#fff1ac')
  // The palm leans away from the lid when it swings open.
  c.save()
  c.translate(lane === 2 ? 27 : -27, 9)
  if (lane === 2) c.scale(-1, 1)
  path(c, [-3, 2, -6, -14, -4, -29, 1, -33, 0, -15, 4, 1], '#c97537', ink, 1.9)
  path(c, [-4, -14, -1, -15], '', '#8b461f', 1.6)
  c.translate(-2, -29)
  c.rotate(0.11 * Math.sin(t * 3 + lane))
  for (let n = 0; n < 5; n++) {
    c.save()
    c.rotate(-2.1 + n * 1.02)
    c.beginPath()
    c.moveTo(0, 0)
    c.quadraticCurveTo(-3, -16, -20, -10)
    c.quadraticCurveTo(-9, -7, 0, 0)
    shape(c, n % 2 ? '#1ed599' : '#8fe15d', ink, 1.7)
    c.restore()
  }
  dot(c, -2, 2, 4, '#a95b33', ink, 1.4)
  dot(c, 3, 4, 3.5, '#e09837', ink, 1.4)
  c.restore()
  c.translate(lane === 2 ? -7 : 7, 0)
  oval(c, 0, 14, 26, 5, '#a052294d')
  const trim = ['#e85334', '#7b5ce1', '#2b91e7'][lane]
  c.save()
  if (open) {
    c.translate(0, -10)
    c.rotate(-0.13)
  }
  rect(c, -23, -19, 46, 21, 9, trim, ink, 2.6)
  rect(c, -17, -15, 34, 4, 2, '#ffffff66')
  c.restore()
  rect(c, -23, -5, 46, 19, 4, trim, ink, 2.6)
  for (const dx of [-17, 12]) rect(c, dx, -17, 5, 30, 2, gold, ink, 1.5)
  if (open) for (let i = -2; i <= 2; i++) coin(c, i * 8, -10 + (i % 2) * 3, 6)
  rect(c, -25, -6, 50, 6, 2, gold, ink, 1.8)
  rect(c, -6, -6, 12, 11, 3, '#fff19a', ink, 2)
  dot(c, 0, -1, 2, ink)
  for (let i = 0; i < 3; i++) coin(c, 21 + i * 5, 11 + (i % 2) * 3, 4.8)
  star(c, 19, -21, 5 + 1.8 * Math.sin(t * 6 + lane), '#fffda7', '#a45015', 1)
  c.restore()
}

// Each boat carries a readable team name or owner mark as well as a colour.
function ship(c: Pen, x: number, y: number, size: number, seat: number, own: boolean) {
  c.save()
  c.translate(x, y)
  c.scale(size / 42, size / 42)
  oval(c, 0, 15, 20, 4, '#bbfffcc4')
  path(c, [-19, 7, 19, 7, 13, 15, -12, 15], own ? gold : '#ffeed4', ink, 2)
  path(c, [0, -19, 0, 7], '', ink, 3)
  rect(c, -14, -18, 28, 26, 8, deep[seat], own ? gold : cream, own ? 3.5 : 1.6)
  label(c, own ? '我' : names[seat][0], 0, -6, 20, cream, 22, 900)
  c.restore()
}

function fleet(c: Pen, v: MiniScene, crew: MiniScene['rivals'], x: number, y: number, w: number, h: number) {
  if (!crew.length) return
  const across = w > 2 * h && w >= 150 ? 6 : 3
  const rows = Math.ceil(crew.length / across)
  const pitch = Math.min(w / Math.min(across, crew.length), h / rows, 58)
  crew.forEach(({ seat }, index) => {
    const row = Math.floor(index / across)
    const count = Math.min(across, crew.length - row * across)
    const xx = x + ((index % across) - (count - 1) / 2) * pitch
    const yy = y + (row - (rows - 1) / 2) * pitch + Math.sin(seat * 3 + v.t * 4) * pitch * 0.037
    ship(c, xx, yy, pitch, seat, seat === v.seat)
  })
}

function deadline(c: Pen, v: MiniScene, wave: number, remaining: number, height: number) {
  const { w, results } = v
  const gain = results[wave]
  const time = Math.ceil(remaining * 10) / 10
  const message =
    gain > 0 ? '+' + gain + ' 金币' : gain < 0 ? '未上岛' : remaining <= 0 ? '开箱中' : time.toFixed(1) + ' 秒'
  const fs = height * 0.53,
    pad = Math.max(6, height * 0.28)
  const x = pad + fs * 4.5,
    width = w - pad - fs * 5.5 - x
  rect(c, 4, 4, w - 8, height, height / 2, ink)
  label(c, '第 ' + (wave + 1) + '/4 波', pad + fs * 2.25, 4 + height / 2, fs, cream, fs * 3.9)
  rect(c, x, 4 + height * 0.37, width, height * 0.26, height * 0.14, '#031e36')
  const ratio = Math.max(0, Math.min(1, remaining / (v.events[wave].at - wave * 2.25)))
  if (ratio)
    rect(c, x, 4 + height * 0.37, width * ratio, height * 0.26, height * 0.14, ratio > 0.31 ? gold : '#ff7360')
  label(
    c,
    message,
    x + width + fs * 2.65,
    4 + height / 2,
    fs,
    gain > 0 ? gold : remaining < 0.5 ? '#ffbcad' : cream,
    fs * 4.8,
    900,
  )
}

export function treasure(c: Pen, v: MiniScene) {
  const { w, h, t, seat, rivals } = v
  const wave = Math.max(0, Math.min(3, Math.floor(t / 2.25)))
  const event = v.events[wave]
  const remaining = event.at - Math.max(0, t)
  const closed = remaining <= 0
  const head = Math.max(22, Math.min(h * 0.1, 42, w * 0.09))
  const top = head + 9,
    body = h - top - 5,
    col = w / 3
  const badge = Math.max(19, Math.min(38, body * 0.125, col * 0.25))
  const boatH = Math.min(133, body * 0.35)
  const fleetY = h - 11 - badge - boatH / 2
  const artTop = top + badge + 5
  const artH = fleetY - boatH / 2 - artTop
  const artSize = Math.max(0.01, Math.min(col / 114, artH / 76, 2.35))
  const spare = artH - artSize * 76
  const skyH = spare > 68 ? Math.min(108, spare * 0.61) : 0
  const islandY = artTop + artH * 0.54 + skyH * 0.46
  const selected = rivals.find((r) => r.seat === seat)?.lane
  c.save()
  ocean(c, w, h, t)
  if (skyH) horizon(c, w, top, skyH, t)
  deadline(c, v, wave, remaining, head)
  for (let i = 0; i < 3; i++) {
    const x = col * (i + 0.5)
    const picked = i === selected
    const crew = rivals.filter((p) => p.lane === i)
    const total = event.coins[i]
    const n = crew.length
    const share = Math.floor(total / Math.max(1, n))
    const pay = picked && v.results[wave] > 0 ? v.results[wave] : 0
    const payout = pay
      ? '获得 +' + pay
      : n > 1
        ? n + ' 人 · 各 ' + share
        : n === 1
          ? '独享 ' + share
          : '无人上岛'
    if (i) {
      c.setLineDash([5, 6])
      path(c, [col * i, top + 6, col * i, h - 10], '', '#ecffff94', 1.5)
      c.setLineDash([])
    }
    if (picked) {
      rect(c, col * i + 3, top, col - 6, body, 13, '#ffff924d', ink, 4.5)
      rect(c, col * i + 3, top, col - 6, body, 13, '', gold, 3)
    }
    const bw = badge * 2.46,
      by = top + 4 + skyH + (spare - skyH) * 0.28
    rect(c, x - bw / 2, by, bw, badge, badge * 0.46, '#ffefb5', ink, 1.7)
    coin(c, x - badge * 0.66, by + badge / 2, badge * 0.35)
    label(c, String(total), x + badge * 0.35, by + badge * 0.49, badge * 0.78, ink, bw * 0.5, 950)
    island(c, x, islandY + Math.sin(t * 3 + i) * artSize, artSize, i, t, closed && n > 0)
    const gap = fleetY - boatH / 2 - islandY - 36 * artSize
    if (picked && gap > 13) {
      const r = Math.min(11, artSize * 7, gap * 0.42)
      const cy = islandY + 36 * artSize + (gap - r) * 0.5 + Math.sin(8 * t) * 1.6
      path(c, [x - r, cy + r, x, cy, x + r, cy + r], '', ink, 6)
      path(c, [x - r, cy + r, x, cy, x + r, cy + r], '', gold, 3)
    }
    if (pay) {
      const u = Math.min(1, Math.max(0, (t - v.stamps[wave]) / 0.6))
      for (let j = -2; j <= 2; j++)
        coin(
          c,
          x + artSize * j * 21 * u,
          Math.max(
            by + badge + artSize * 8 + 2,
            islandY - artSize * (12 + Math.sin(u * PI) * (40 - Math.abs(j) * 10)),
          ),
          artSize * 6,
        )
    }
    fleet(c, v, crew, x, fleetY, col - 13, boatH)
    const fw = Math.min(col - 14, badge * 4.05)
    const fy = h - badge - 9
    rect(c, x - fw / 2, fy, fw, badge, badge * 0.38, picked ? gold : ink, ink, 1.5)
    label(c, payout, x, fy + badge * 0.5, badge * 0.63, picked ? ink : n ? cream : '#ccf3ff', fw - 5, 900)
  }
  c.restore()
}
