import { rect, cream, deep, paints, dot, ink, label, star, names, path, type Pen } from './art'
import type { Layout, Pilot, State, Zone } from './draw'
import { games, DURATION, powerAt, type newRun, type course } from './minis.js'
import { motion } from './motion'
import { taps } from './taps'
import { treasure } from './treasure'

export type Kind = keyof typeof games
export type Run = ReturnType<typeof newRun>
export type MiniScene = {
  rivals: NonNullable<State['rivals']>
  kind: Kind
  t: number
  w: number
  h: number
  seat: number
  events: ReturnType<typeof course>
  results: number[]
  stamps: number[]
  jump: number
  x: number
  held: boolean
  power: number
  radius: number
}
const night = '#102641'
const gold = '#ffdc59'
const accent = {
  treasure: '#ffc54d',
  jump: '#ffc45b',
  rings: '#5ae9ff',
  charge: '#ff9c79',
  signal: '#7cfbd6',
  pop: '#ffe060',
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export function surfaces({ w, h }: Layout, kind: Kind) {
  const gap = clamp(Math.round(Math.min(w, h) * 0.02), 5, 12)
  const side = w > h * 1.24 && w >= 460
  const pop = kind === 'pop'
  const wide = side && !pop
  const right = wide ? clamp(Math.round(w * 0.31), 175, 308) : 0
  const head = side ? 0 : clamp(h * 0.09, 38, 60)
  const band = side ? (wide ? 0 : 40) : clamp(h * 0.085, 36, 55)
  const foot = pop ? 0 : clamp(h * 0.16, 62, 110)
  const boxW = w - gap * 2 - (wide ? right + gap : 0)
  const boxH = h - 2 * gap - (wide ? 0 : head + band + gap + (pop ? 0 : foot + gap))
  const arena = { id: 'arena', x: gap, y: h - gap - boxH - (!wide && !pop ? foot + gap : 0), w: boxW, h: boxH }
  const pad = wide
    ? {
        id: 'pad',
        x: w - right - gap,
        y: h - gap - clamp(h * 0.32, 56, 138),
        w: right,
        h: clamp(h * 0.32, 56, 138),
      }
    : { id: 'pad', x: gap, y: h - foot - gap, w: boxW, h: foot }
  return { gap, side, wide, head, band, arena, pad }
}
function roster(c: Pen, s: State, me: Pilot, x: number, y: number, w: number, h: number, cols: number) {
  const pilots = s.players
  const cell = (w + 4) / cols
  const best = Math.max(...pilots.map((p) => p.hits))
  for (const [i, p] of pilots.entries()) {
    const left = x + (i % cols) * cell,
      top = y + Math.floor(i / cols) * (h + 4)
    const width = cell - 4,
      own = p.alias === me.alias
    const compact = width < 75
    const lead = p.hits === best && p.hits > 0
    const size = Math.min(h * 0.48, 17)
    const title = own ? '我' : p.bot ? '电脑' : p.online ? names[p.seat] : '离线'
    c.save()
    if (!p.online && !p.bot) c.globalAlpha = 0.58
    rect(
      c,
      left,
      top,
      width,
      h,
      Math.min(h * 0.34, 12),
      deep[p.seat],
      own ? cream : paints[p.seat],
      own ? 2 : 1.1,
    )
    label(
      c,
      title,
      compact ? left + width / 2 : left + width * 0.26,
      top + h * (compact ? 0.27 : 0.5),
      compact ? Math.min(12, h * 0.37) : Math.min(14, h * 0.49),
      cream,
      compact ? width - 5 : width * 0.42,
    )
    label(
      c,
      String(p.hits),
      compact ? left + width / 2 : left + width * 0.72,
      top + h * (compact ? 0.73 : 0.5),
      size,
      lead ? gold : '#fff',
      compact ? width - 5 : width * 0.45,
      950,
    )
    if (lead) star(c, left + width - 3, top + 3, 7, gold, ink, 1)
    c.restore()
  }
}
function countdown(c: Pen, v: MiniScene) {
  const { w, h, t, kind } = v
  c.fillStyle = '#0a193866'
  c.fillRect(0, 0, w, h)
  const mid = w * 0.5,
    cy = h * 0.5
  const box = Math.min(368, w * 0.94),
    high = Math.min(h * 0.88, 185)
  const scale = clamp((2.8 + t) * 6, 0, 1)
  c.translate(mid, cy)
  c.scale(0.87 + 0.13 * scale, 0.87 + 0.13 * scale)
  rect(c, -box * 0.5, -high * 0.5 + 5, box, high, 22, night)
  rect(c, -box * 0.5, -high * 0.5, box, high, 22, cream, ink, 3)
  const r = Math.min(34, high * 0.19)
  dot(c, 0, -high * 0.29, r, accent[kind], night, 2.5)
  label(c, String(Math.ceil(-t)), 0, -high * 0.29, r * 1.33, ink, 2 * r, 950)
  for (const d of [-1, 1]) star(c, d * (r * 1.8 + 3 * Math.cos(t * 9)), -high * 0.29, r * 0.4, gold, ink, 1.5)
  label(c, games[kind].name, 0, high * 0.065, Math.min(31, high * 0.206), night, box - 18, 950)
  label(c, games[kind].hint, 0, high * 0.32, Math.min(17, high * 0.144), '#264862', box - 20, 740)
}
export function drawMini(
  c: Pen,
  s: State,
  p: Pilot,
  l: Layout,
  areas: Zone[],
  run: Run,
  t: number,
  down: boolean,
  x: number,
) {
  const kind = s.kind
  const text = games[kind],
    color = accent[kind]
  const { w, h } = l
  const { gap, side, wide, head, band, arena: a, pad: b } = surfaces(l, kind)
  const remaining = t < 0 ? DURATION : Math.max(0, DURATION - t)
  c.fillStyle = night
  c.fillRect(0, 0, w, h)
  c.save()
  c.translate(a.x, a.y)
  c.beginPath()
  c.roundRect(0, 0, a.w, a.h, Math.min(22, a.h * 0.1))
  c.clip()
  const wave = Math.max(0, Math.min(3, Math.floor(t / 2.25)))
  const rivals = (s.rivals ?? []).map((r) => (r.seat === p.seat ? { ...r, lane: run.lanes[wave] } : r))
  const v: MiniScene = {
    rivals,
    w: a.w,
    h: a.h,
    t,
    seat: p.seat,
    kind,
    events: s.events,
    results: run.results,
    stamps: run.stamps,
    jump: run.jump,
    x,
    power: powerAt(run, t),
    held: run.down >= 0,
    radius: Math.min(a.w * 0.122, a.h * 0.136, 55),
  }
  c.save()
  if (kind === 'jump' || kind === 'rings') motion(c, v)
  else if (kind === 'treasure') treasure(c, v)
  else taps(c, v)
  c.restore()
  if (t < 0) countdown(c, v)
  c.restore()
  areas.push(a)
  const barX = wide ? b.x : gap,
    barW = wide ? b.w : w - 2 * gap
  const leftTitle = side && !wide
  const titleW = leftTitle ? Math.min(w * 0.29, 207) : barW
  const titleH = wide ? Math.min(h * 0.19, 56) : leftTitle ? band : head
  const titleX = barX + titleW * 0.32
  const cy = gap + titleH * 0.41
  label(c, text.name, titleX, cy, Math.min(24, titleH * 0.49), cream, titleW * 0.62 - 5, 940)
  const timeW = titleW * 0.32
  rect(
    c,
    barX + titleW - timeW,
    cy - titleH * 0.3,
    timeW,
    titleH * 0.6,
    12,
    remaining < 2 ? '#a63639' : '#223e5f',
  )
  label(
    c,
    remaining.toFixed(1) + 's',
    barX + titleW - timeW * 0.5,
    cy,
    Math.min(20, titleH * 0.48),
    color,
    timeW - 5,
    900,
  )
  const yy = gap + titleH * 0.84
  rect(c, barX, yy, titleW, 4, 2, '#315276')
  rect(c, barX, yy, (titleW * remaining) / DURATION, 4, 2, color)
  if (wide) {
    const cols = s.players.length > 4 ? 3 : 2
    const rows = Math.ceil(s.players.length / cols)
    const space = b.y - gap - titleH - 2 * gap
    const tileH = Math.min(50, (space - 4 * (rows - 1)) / rows)
    const end = gap + titleH + gap + tileH * rows + (rows - 1) * 4
    roster(c, s, p, b.x, gap + titleH + gap, b.w, tileH, Math.min(cols, s.players.length))
    if (b.y - end > 40) label(c, text.hint, b.x + b.w / 2, (end + b.y) / 2, 16, cream, b.w - 5)
  } else {
    const shift = leftTitle ? titleW + gap : 0
    roster(c, s, p, gap + shift, gap + head + (leftTitle ? 0 : 3), barW - shift, band - 4, s.players.length)
  }
  if (kind === 'pop') return
  areas.push(b)
  const mid = b.x + b.w / 2,
    pos = b.y + b.h / 2
  if (kind === 'treasure') {
    const locked = t >= s.events[wave].at
    for (let lane = 0; lane < 3; lane++) {
      const left = b.x + (b.w * lane) / 3
      const own = run.lanes[wave] === lane
      const n = rivals.filter((q) => q.lane === lane).length
      const value = Math.floor(s.events[wave].coins[lane] / (n + Number(!own)))
      const width = b.w / 3 - 4
      const center = left + width / 2 + 2
      rect(c, left + 2, b.y + 4, width, b.h - 4, 13, '#34506b')
      rect(c, left + 2, b.y + (own ? 3 : 0), width, b.h - 5, 13, own ? gold : locked ? '#98b0c4' : cream)
      label(
        c,
        own ? '我在这' : ['左岛', '中岛', '右岛'][lane],
        center,
        b.y + b.h * 0.29,
        Math.min(18, b.h * 0.25),
        ink,
        width - 5,
        850,
      )
      label(
        c,
        locked && !own ? '封岛' : '+' + value,
        center,
        b.y + b.h * 0.68,
        Math.min(23, b.h * 0.32),
        own ? '#974613' : ink,
        width - 4,
      )
    }
    return
  }
  const press = down ? 4 : 0
  rect(c, b.x, b.y + 5, b.w, b.h - 5, 18, '#42607d')
  rect(c, b.x, b.y + press, b.w, b.h - 5, 18, down ? '#fff7cf' : color)
  const fs = Math.min(24, b.h * 0.31)
  if (kind === 'rings') {
    const line = b.y + b.h * 0.65 + press
    const xx = b.x + clamp(x, 0.06, 0.94) * b.w
    rect(c, b.x + b.w * 0.06, line - 3, b.w * 0.88, 6, 3, ink)
    for (const i of [-1, 1])
      path(
        c,
        [mid + i * b.w * 0.33, line - 7, mid + i * b.w * 0.36, line, mid + i * b.w * 0.33, line + 7],
        '',
        ink,
        3,
      )
    dot(c, xx, line, Math.min(16, b.h * 0.19), paints[p.seat], cream, 3)
    label(c, text.button, mid, b.y + b.h * 0.28 + press, Math.min(17, fs * 0.82), ink, b.w - 10)
  } else {
    const wave = Math.floor(Math.max(0, t) / 2.25)
    let action = text.button
    if (kind === 'charge' || kind === 'signal') {
      if (v.results[wave]) action = wave < 3 ? '准备下一次' : '等待结算'
      else if (kind === 'charge' && v.held) {
        const goal = v.events[wave]?.x
        action = v.power < goal - 0.13 ? '继续按住' : v.power > goal + 0.13 ? '松手重来' : '现在松手！'
      } else if (kind === 'signal' && t >= v.events[wave]?.at) action = '快拍！'
    }
    label(c, action, mid, pos - 3 + press, fs, ink, b.w - 14, 930)
  }
}

// The result is a brief, non-interactive part of the game. All six teams fit
// on the same card, including in a short landscape viewport.
export function awards(c: Pen, s: State, p: Pilot, l: Layout, t: number) {
  const ranked = [...s.players].sort((a, b) => b.hits - a.hits || a.seat - b.seat)
  const { w, h } = l
  const wide = w > h * 1.22 && w >= 460
  const counts = ranked.length
  const rows = wide && counts > 3 ? Math.ceil(counts / 2) : counts
  const cols = counts > rows ? 2 : 1
  const panelW = Math.min(w - 18, cols * 402)
  const cellW = panelW / cols
  const compact = h < 360
  const gap = compact ? 5 : 10
  const header = compact ? 37 : 84
  const footer = compact ? 32 : 60
  const rowH = Math.min((h - header - footer - 2 * gap) / rows, compact ? 48 : 65)
  const height = header + rows * rowH + footer
  const left = (w - panelW) / 2
  const top = (h - height) / 2
  const own = p.place === 1
  c.fillStyle = '#08223bc9'
  c.fillRect(0, 0, w, h)
  const clock = Math.min(1, t * 3.2)
  const rise = 10 * (1 - clock) ** 2
  c.translate(0, rise)
  for (let i = 0; i < 36; i++) {
    const x = ((w * ((i * 13) % 37)) / 37 + Math.sin(i * 7 + t * 5) * 21 + w) % w
    const y = (h * (((i * 7) % 36) / 36 + t * (0.55 + (i % 8) / 18))) % h
    c.save()
    c.translate(x, y)
    c.rotate(i + t * 9)
    rect(c, -3, -6, 6, 12, 2, i % 2 ? gold : paints[i % paints.length])
    c.restore()
  }
  rect(c, left, top + 4, panelW, height, 20, night)
  rect(c, left, top, panelW, height, 20, cream, night, 2)
  const titleY = top + header * 0.5
  for (const i of [-1, 1])
    star(c, w * 0.5 + i * Math.min(panelW * 0.416, 149), titleY, compact ? 11 : 18, gold, ink, 2)
  label(c, games[s.kind].name + ' · 战报', w * 0.5, titleY, compact ? 19 : 25, ink, panelW * 0.7, 950)
  for (const [i, q] of ranked.entries()) {
    const x = left + cellW * Math.floor(i / rows) + gap
    const y = top + header + rowH * (i % rows)
    const width = cellW - gap * 2
    const high = rowH - gap * 0.6
    const mid = y + high * 0.5
    const fs = Math.min(18, high * 0.48, width * 0.074)
    const mine = q.alias === p.alias
    const lead = q.place === 1
    rect(c, x, y, width, high, 12, mine ? '#ffed91' : '#e0edf2', mine ? '#c75d16' : '', 2.2)
    if (lead) star(c, x + width * 0.08, mid, fs * 0.95, gold, '#ba580d', 1.5)
    label(c, q.place ? String(q.place) : '–', x + width * 0.08, mid, fs * 0.84, ink)
    rect(c, x + width * 0.17, y + high * 0.13, width * 0.29, high * 0.74, 9, deep[q.seat])
    label(
      c,
      mine ? '我' : q.bot ? '电脑' : names[q.seat],
      x + width * 0.315,
      mid,
      fs * 0.95,
      cream,
      width * 0.25,
    )
    const score = Math.round(q.hits * Math.min(1, Math.max(0, t * 2.3 - 0.05 * i)))
    label(c, score + ' 分', x + width * 0.62, mid, fs, ink, width * 0.26)
    label(
      c,
      '+' + q.boost + ' 格',
      x + width * 0.87,
      mid,
      fs,
      q.boost ? '#a13612' : '#536271',
      width * 0.24,
      940,
    )
  }
  const summary =
    p.boost === 4
      ? '加速 4 格，获得 4 币和护盾！'
      : p.boost
        ? '加速 ' + p.boost + ' 格，获得 ' + p.boost + ' 币'
        : '继续飞，下一轮再争第一！'
  label(
    c,
    s.mode === 'party' && s.lap === 12 ? '最后一轮 · 即将揭晓冠军' : summary,
    w / 2,
    top + height - footer * 0.51,
    compact ? 15 : 19,
    own ? '#a33613' : ink,
    panelW * 0.93,
    900,
  )
}
