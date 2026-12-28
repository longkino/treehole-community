// All coordinates are logical pixels. The stage owns the only visible drawing surface.
export type Pen = CanvasRenderingContext2D
export const ink = '#123654'
export const cream = '#fffaf0'
export const names = ['红队', '蓝队', '橙队', '紫队', '绿队', '粉队']
export const paints = ['#ff5546', '#298efe', '#ffa51e', '#9561ed', '#19b97e', '#f259a2']
export const deep = ['#ae2626', '#115cab', '#a85400', '#7131b4', '#047753', '#b21e6c']
export const PI = Math.PI
export function shape(c: Pen, fill: string, stroke = '', lw = 1) {
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.lineWidth = lw
    c.strokeStyle = stroke
    c.stroke()
  }
}
export function dot(c: Pen, x: number, y: number, r: number, fill: string, stroke = '', lw = 1) {
  c.beginPath()
  c.arc(x, y, Math.max(0.01, r), 0, PI * 2)
  shape(c, fill, stroke, lw)
}
export function rect(
  c: Pen,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke = '',
  lw = 1,
) {
  c.beginPath()
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
  shape(c, fill, stroke, lw)
}
export function path(c: Pen, pts: number[], fill: string, stroke = '', lw = 1) {
  c.beginPath()
  c.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  if (fill) c.closePath()
  shape(c, fill, stroke, lw)
}
export function label(
  c: Pen,
  s: string,
  x: number,
  y: number,
  size: number,
  col = ink,
  max = 2048,
  weight = 760,
  outline = '',
  width = 3,
) {
  c.font = weight + ' ' + size + 'px "Noto Sans SC Variable","PingFang SC",system-ui,sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  if (outline) {
    c.lineWidth = width
    c.strokeStyle = outline
    c.strokeText(s, x, y, max)
  }
  c.fillStyle = col
  c.fillText(s, x, y, max)
}
export function star(c: Pen, x: number, y: number, r: number, fill: string, border = '', lw = 1) {
  const pts = []
  for (let i = 0; i < 10; i++) {
    const t = (i * PI) / 5 - PI / 2,
      d = i % 2 ? r * 0.55 : r
    pts.push(x + Math.cos(t) * d, y + Math.sin(t) * d)
  }
  path(c, pts, fill, border, lw)
}
export function shield(c: Pen, x: number, y: number, r: number, fill: string, stroke: string) {
  c.save()
  c.translate(x, y)
  c.scale(r / 12, r / 12)
  c.beginPath()
  c.moveTo(0, -12)
  c.lineTo(10, -8)
  c.quadraticCurveTo(12, 7, 0, 12)
  c.quadraticCurveTo(-12, 7, -10, -8)
  c.closePath()
  shape(c, fill, stroke, 2.1)
  path(c, [-4, 0, 0, 4, 5, -4], '', stroke, 2.5)
  c.restore()
}

// Flat silhouettes for low-power mode and arcade flight.
export function plane(
  c: Pen,
  x: number,
  y: number,
  heading: number,
  size: number,
  seat: number,
  num: number,
  style = 0,
) {
  c.save()
  c.translate(x, y)
  c.scale(size / 52, size / 52)
  const mid = paints[seat],
    base = deep[seat]
  c.save()
  c.rotate(heading)
  c.fillStyle = '#13355445'
  c.beginPath()
  c.ellipse(0, 5, 21, 15, 0, 0, 2 * PI)
  c.fill()
  if (style === 1) {
    path(
      c,
      [0, -26, -7, -6, -23, 9, -23, 15, -6, 10, -10, 22, 0, 19, 10, 22, 6, 10, 23, 15, 23, 9, 7, -6],
      mid,
      ink,
      2.8,
    )
    for (const d of [-1, 1]) rect(c, d * 6 - 2, 17, 4, 6, 2, '#ffd457', ink, 1.5)
  } else if (style === 2) {
    path(c, [-10, 0, -21, 16, -21, 21, 0, 16, 21, 21, 21, 16, 10, 0], base, ink, 2)
    rect(c, -7, 16, 14, 6, 2, '#ff9924', ink, 1.8)
    c.beginPath()
    c.moveTo(0, -25)
    c.quadraticCurveTo(-17, -13, -9, 16)
    c.lineTo(9, 16)
    c.quadraticCurveTo(17, -13, 0, -25)
    shape(c, mid, ink, 2.5)
    path(c, [-7, -13, 7, -13], '', cream, 3)
  } else {
    rect(c, -13, 14, 26, 8, 4, mid, ink, 2.5)
    path(c, [-7, -10, -24, -1, -24, 6, -6, 5, 6, 5, 24, 6, 24, -1, 7, -10], mid, ink, 2.8)
    for (const d of [-1, 1]) {
      c.save()
      c.scale(d, 1)
      path(c, [16, -4, 20, -6, 20, 5, 16, 5], cream)
      c.restore()
    }
    c.beginPath()
    c.moveTo(0, -23)
    c.bezierCurveTo(-17, -23, -8, 7, -4, 20)
    c.quadraticCurveTo(0, 25, 4, 20)
    c.bezierCurveTo(8, 7, 17, -23, 0, -23)
    shape(c, mid, ink, 2.8)
    rect(c, -14, -24, 28, 4, 2, ink)
    dot(c, 0, -22, 4, '#ffd457', ink, 1.6)
  }
  rect(c, -5, -17, 10, 8, 4, '#baeff9', ink, 1.8)
  c.restore()
  dot(c, 0, 1, 10, base, '#fff', 2.2)
  label(c, String(num), 0, 1, 15, '#fff', 20, 950)
  c.restore()
}

export function die(c: Pen, x: number, y: number, n: number, d: number, tilt = 0) {
  c.save()
  c.translate(x, y)
  c.rotate(tilt)
  c.scale(d / 64, d / 64)
  rect(c, -32, -26, 64, 64, 15, '#cfb297', ink, 3.5)
  rect(c, -32, -32, 64, 64, 15, '#fffdf2', ink, 3.5)
  const points = [
    [0, 0],
    [-16, -16],
    [16, 16],
    [16, -16],
    [-16, 16],
    [-16, 0],
    [16, 0],
  ]
  for (const i of [[], [0], [1, 2], [1, 0, 2], [1, 2, 3, 4], [0, 1, 2, 3, 4], [1, 2, 3, 4, 5, 6]][n]) {
    const [dx, dy] = points[i]
    dot(c, dx, dy, n === 1 ? 9 : 5.3, n === 1 || n === 4 ? '#f04829' : ink)
  }
  c.restore()
}

export function cloud(c: Pen, x: number, y: number, f: number) {
  c.save()
  c.translate(x, y)
  c.scale(f, f)
  for (const [dy, col] of [
    [6, '#d3f4fc'],
    [0, '#fffef6'],
  ] as const) {
    rect(c, -56, dy, 112, 16, 8, col)
    dot(c, -30, dy - 1, 17, col)
    dot(c, -4, dy - 9, 23, col)
    dot(c, 26, dy - 3, 16, col)
  }
  c.restore()
}
export function sky(c: Pen, w: number, h: number) {
  const g = c.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#4ac5fa')
  g.addColorStop(0.7, '#b6f5ff')
  g.addColorStop(1, '#ffe6a2')
  c.fillStyle = g
  c.fillRect(0, 0, w, h)
  const d = Math.min(w, h) / 420
  c.save()
  c.globalAlpha = 0.67
  for (let i = 0; i < 10; i++)
    cloud(c, w * (((i * 53) % 97) / 97), (h * ((i * 33 + 20) % 101)) / 101, ((i % 3) * 0.53 + 0.45) * d)
  c.restore()
  for (let i = 0; i < 15; i++) {
    const x = (w * ((i * 37 + 2) % 100)) / 100,
      y = (h * ((i * 71 + 3) % 100)) / 100
    if (i % 3 === 0) path(c, [x - 8 * d, y - 3 * d, x, y, x + 6 * d, y - 5 * d], '', '#1672a797', 2 * d)
    else dot(c, x, y, ((i % 4) + 1) * d, '#ffffffac')
  }
}
