import { games, type course } from './minis.js'
import type { Kind, Run } from './miniView'
import { themes, prices } from './route.js'
import {
  deep,
  ink,
  cream,
  dot,
  label,
  star,
  rect,
  path,
  sky,
  shield,
  die,
  paints,
  names,
  type Pen,
} from './art'

export type Gear = keyof typeof prices
export type Settings = {
  theme: number
  mode: 'party' | 'classic'
  panel: '' | 'help' | 'choose'
  showResults: boolean
}
export type Pilot = {
  alias: number
  seat: number
  avatar: number
  bot: boolean
  online: boolean
  planes: number[]
  style: number
  coins: number
  items: Record<Gear, number>
  shield: boolean
  canFlip: boolean
  boost: number
  score: number
  hits: number
  place: number
}
type Move = {
  from: number
  route: number[]
  jumpAt: number
  group: number[]
  bonus: number
  tile: string
  plane: number
  to: number
  jump: boolean
  hit: number[]
  block: number[]
}
export type State = {
  step: number
  mode: Settings['mode']
  theme: number
  attempts: number
  sixes: number
  used: Gear | ''
  phase: 'ready' | 'roll' | 'pick' | 'fly' | 'mini' | 'award' | 'done'
  time: number
  lap: number
  turn: number
  die: number
  winner: number
  champion:
    | (Pick<Pilot, 'seat' | 'alias' | 'score' | 'bot'> & {
        standings: (Pick<Pilot, 'seat' | 'alias' | 'score' | 'bot'> & { arrived: number; distance: number })[]
      })
    | null
  players: Pilot[]
  moves: Move[]
  event: string
  kind: Kind
  run?: Run
  rivals?: { seat: number; lane: number; x: number; jump: number }[]
  events: ReturnType<typeof course>
}
export type Zone = { id: string; x: number; y: number; w: number; h: number }
export type Layout = ReturnType<typeof layout>
const navy = '#102e50',
  gold = '#ffda56',
  aqua = '#a8eee7'
const fleet = ['双翼机', '喷气机', '小火箭']
const gear = { engine: '引擎', shield: '护盾', choose: '自选骰' }
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

export function layout(w: number, h: number) {
  const side = w >= Math.max(486, h * 1.12)
  const pad = clamp(Math.round(Math.min(w, h) * 0.025), 6, 18)
  const pw = side ? Math.min(w * 0.47, Math.max(249, Math.min(w * 0.36, 388))) : Math.min(496, w - 2 * pad)
  const px = side ? w - pw - pad : (w - pw) / 2
  const tight = h < (side ? 365 : 590)
  const ph = Math.min(clamp(h * (side ? 0.42 : 0.298), 142, 234), h * 0.61)
  const header = tight ? 37 : clamp(h * 0.082, 44, 56)
  const rh = tight ? clamp(h * 0.16, 32, 45) : clamp((h - ph) * 0.14, 52, 79)
  const gap = tight ? 4 : 12
  const top = side ? Math.max(2, (h - header - rh - ph - 2 * gap) * 0.5) : pad
  const roster = top + header + (tight ? 1 : 5)
  const py = side ? Math.min(h - ph - pad, roster + rh + gap * 1.6) : h - pad - ph - 3
  const vy = side ? 0 : roster + rh + 2
  const vw = side ? px : w
  const vh = side ? h : py - vy
  return {
    w,
    h,
    px,
    pw,
    ph,
    py,
    rh,
    top,
    roster,
    side,
    tight,
    header,
    vy,
    vw,
    vh,
    cx: vw / 2,
    cy: vy + vh * 0.494,
  }
}
export function background(c: Pen, l: Layout, theme: number) {
  c.save()
  sky(c, l.w, l.h)
  const g = c.createLinearGradient(0, 0, l.w * 0.3, l.h)
  const palette = [
    ['#2ab8e688', '#00b6c344', '#068cbd9c'],
    ['#ff9d59bb', '#ffdf83ad', '#f77659bf'],
    ['#242763dd', '#5267c4cb', '#42c7cec2'],
  ][theme]
  g.addColorStop(0, palette[0])
  g.addColorStop(0.58, palette[1])
  g.addColorStop(1, palette[2])
  c.fillStyle = g
  c.fillRect(0, 0, l.w, l.h)
  for (let i = 0; i < 24; i++) {
    const x = (((i * 71) % 97) / 97) * l.w,
      y = (((i * 41) % 101) / 101) * l.h
    star(c, x, y, (i % 4) + 2, '#ffffff91')
  }
  c.restore()
}

export function describe(s: State, p: Pilot) {
  const turn = s.players.find((q) => q.seat === s.turn)
  const who = turn?.bot ? '电脑' : names[s.turn]
  const mine = s.turn === p.seat
  switch (s.phase) {
    case 'ready':
      return s.players.length > 1 ? '准备起飞' : '可单人挑战电脑'
    case 'roll':
      return mine
        ? s.sixes
          ? '掷出 6，继续！'
          : s.attempts
            ? '再试一次 · 5 或 6 起飞'
            : '轮到你掷骰'
        : who + '正在掷骰'
    case 'pick':
      return mine ? '选一架出发' : who + '正在选机'
    case 'fly':
      return s.event
    case 'award':
      return games[s.kind].name + ' · ' + p.hits + ' 分'
    case 'mini':
      return games[s.kind].name + '。' + games[s.kind].hint
    case 'done':
      return s.champion?.alias === p.alias ? '你赢了！' : names[s.winner] + '获胜！'
  }
}
function moveText(m: Move) {
  if (m.to === 56) return '到达终点'
  if (m.hit.length) return '撞回 ' + m.hit.length + ' 队'
  if (m.block.length) return '破盾'
  if (m.bonus) return '飞跃 +' + m.bonus
  if (m.group.length > 1) return m.group.length + ' 机编队'
  if (m.tile === 'coin') return '金币 +3'
  if (m.tile === 'storm') return '金币 −3'
  if (m.tile === 'crate') return '拿装备'
  if (m.tile === 'gate') return '安全格'
  if (m.route.includes(56)) return '反弹至 ' + m.to
  return m.from < 0 ? '起飞至 ' + m.to : '飞至 ' + m.to
}
function people(c: Pen, s: State, p: Pilot, l: Layout) {
  const { px, pw, roster: y, rh: h } = l
  const gap = 4
  const w = (pw - gap * (s.players.length - 1)) / s.players.length
  for (const [i, q] of s.players.entries()) {
    const x = px + i * (w + gap),
      cx = x + w * 0.5
    const active = s.turn === q.seat && s.phase !== 'ready'
    const col = deep[q.seat]
    const tall = h >= 49
    c.save()
    if (!q.online && !q.bot) c.globalAlpha = 0.6
    rect(c, x, y + 3, w, h, 13, '#13568066')
    rect(c, x, y, w, h, 13, active ? '#fff5bb' : cream, active ? '#fdad18' : '#164a70', active ? 3 : 1.5)
    const who = p.alias === q.alias ? '我' : q.bot ? '电脑' : q.online ? '#' + q.alias : '离线'
    const name = w >= 100 ? names[q.seat] + ' · ' + who : w < 70 && who.startsWith('#') ? names[q.seat] : who
    const band = Math.min(tall ? 26 : 21, h * 0.53)
    rect(c, x + 3, y + 3, w - 6, band, 10, col)
    label(c, name, cx, y + 3 + band * 0.5, Math.min(15, h * 0.35), '#fff', w - 13)
    if (q.shield) shield(c, x + w - 4, y + 4, 9, '#46ded6', navy)
    if (tall) {
      const count = q.planes.filter((d) => d === 56).length
      const dist = q.planes.reduce((n, d) => n + Math.max(0, d), 0)
      const hint =
        s.phase === 'ready' ? fleet[q.style] : w >= 100 ? count + '/4 到达 · ' + dist + ' 格' : count + '/4'
      label(c, hint, cx, y + (h + band - 9) * 0.5, Math.min(15, h * 0.24), col, w - 6)
    }
    const bar = (w - 10) / 4
    q.planes.forEach((d, j) => {
      const left = x + 6 + j * bar
      rect(c, left, y + h - 10, bar - 2, 6, 3, '#c8dcdf')
      if (d >= 0) rect(c, left, y + h - 10, Math.max(2, ((bar - 2) * d) / 56), 6, 3, paints[q.seat])
    })
    c.restore()
  }
}

type Button = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  sub?: string,
  kind?: 'light' | 'hot' | 'cool' | 'off',
) => void
function buttons(c: Pen, zones: Zone[], down: string): Button {
  return (id, x, y, w, h, text, sub = '', kind = 'light') => {
    const active = kind !== 'off'
    const face = kind === 'off' ? '#94afc0' : kind === 'hot' ? gold : kind === 'cool' ? aqua : cream
    const base = kind === 'hot' ? '#d57817' : kind === 'cool' ? '#33afa3' : '#8aaabf'
    const dy = id === down ? 3 : 0
    rect(c, x, y + 3, w, h - 3, Math.min(15, h * 0.3), base)
    rect(c, x, y + dy, w, h - 3, Math.min(15, h * 0.3), face)
    const mid = y + dy + (h - 3) * 0.5
    const size = Math.min(h * (sub ? 0.33 : 0.45), kind === 'hot' ? 22 : 17, w / Math.max(2, text.length + 1))
    label(c, text, x + w * 0.5, mid - (sub ? h * 0.146 : 0), size, navy, w - 7, 910)
    if (sub) label(c, sub, x + w * 0.5, mid + h * 0.188, Math.min(14, h * 0.25), '#304e65', w - 5, 700)
    if (active) zones.push({ id, x, y, w, h })
  }
}
function dialog(c: Pen, s: State, p: Pilot, l: Layout, ui: Settings, button: Button) {
  const choose = ui.panel === 'choose'
  const mode = ui.mode === 'classic'
  const lines = [
    mode ? '四架都到达即获胜，超过终点要退回。' : '12 轮比到达数，再比总航程和积分。',
    mode ? '掷 5 或 6 起飞，6 连掷，第三次 6 停飞。' : '任意点数能起飞，四架先到直接获胜。',
    '同起点边色跳 4 格，飞机格跳 12 格。',
    '同队叠成编队，撞到对手送回机场。',
    '盾牌格安全，护盾能挡一次撞击。',
    '金币格加 3，雷云扣 3，礼盒送装备。',
    '掷骰前可用一件装备，每局可翻骰一次。',
    '每轮同场玩 9 秒，赢加速、金币和护盾。',
    '拖动转视角，双指缩放，放大后拖动平移。',
  ]
  const w = Math.min(l.w - 22, 418)
  const h = Math.min(l.h - 14, choose ? 246 : 425)
  const x = (l.w - w) * 0.5,
    y = (l.h - h) * 0.5
  rect(c, 0, 0, l.w, l.h, 0, '#041e37bd')
  rect(c, x, y, w, h, 21, navy, '#fffbe3', 2)
  const line = Math.min(35, h * 0.12)
  label(
    c,
    choose
      ? (s.mode === 'classic' && !p.planes.some((d) => d >= 0 && d < 56) ? '起飞需 5 或 6' : '选择点数') +
          ' · ' +
          Math.ceil(s.time) +
          ' 秒'
      : '飞行手册 · ' + (mode ? '经典赛' : '派对赛'),
    l.w * 0.5,
    y + line * 0.78,
    Math.min(21, line * 0.69),
    gold,
    w - 24,
  )
  const bh = clamp(h * 0.16, 35, 48)
  const bottom = y + h - bh - 9
  if (choose) {
    const d = Math.min((bottom - y - line * 1.5 - 5) / 2, (w - 40) / 3)
    for (let i = 0; i < 6; i++) {
      const dx = l.w * 0.5 + ((i % 3) - 1) * d
      const dy = y + line * 1.5 + (Math.floor(i / 3) + 0.5) * d
      const blocked =
        s.mode === 'classic' &&
        ((i < 4 && !p.planes.some((d) => d >= 0 && d < 56)) || (i === 5 && s.sixes === 2))
      button(
        'face' + (i + 1),
        dx - d * 0.45,
        dy - d * 0.46,
        d * 0.9,
        d * 0.91,
        '',
        '',
        blocked ? 'off' : 'light',
      )
      if (blocked) label(c, i < 4 ? String(i + 1) + ' ×' : '6 ×', dx, dy, 14, navy, d * 0.78)
      else die(c, dx, dy - 3, i + 1, d * 0.63)
    }
  } else {
    const row = (bottom - y - line * 1.55 - 5) / lines.length
    for (const [i, text] of lines.entries()) {
      label(
        c,
        text,
        l.w * 0.5,
        y + line * 1.5 + (i + 0.5) * row,
        Math.min(16, row * 0.77),
        i > 6 ? aqua : cream,
        w - 19,
        680,
      )
    }
  }
  button('close', x + 10, bottom, w - 20, bh, choose ? '取消' : '知道了', '', 'cool')
}

export function hud(
  c: Pen,
  s: State,
  p: Pilot,
  l: Layout,
  zones: Zone[],
  down: string,
  sound: boolean,
  ui: Settings,
  changed: boolean,
) {
  const { px, py, pw, ph, top, header, tight } = l
  const ready = s.phase === 'ready',
    done = s.phase === 'done'
  const setup = ready || done
  const mine = s.turn === p.seat
  const button = buttons(c, zones, down)
  const mid = px + pw * 0.5
  people(c, s, p, l)
  const size = Math.max(33, header - 5)
  const row = top + header * 0.5
  const title = setup
    ? done
      ? '终局战报'
      : '选择航线'
    : (s.mode === 'classic' ? '经典' : '派对') + ' · 第 ' + s.lap + (s.mode === 'party' ? '/12' : '') + ' 轮'
  const tx = px + (pw - 2 * size - 10) * 0.5
  rect(c, px, row - size * 0.5, pw - 2 * size - 10, size, size * 0.45, navy)
  label(c, title, tx, row, Math.min(23, size * 0.53), cream, pw - 2 * size - 30, 940)
  button('help', px + pw - size * 2 - 5, row - size * 0.5, size, size, '?')
  button('sound', px + pw - size, row - size * 0.5, size, size, '')
  const sx = px + pw - size * 0.5
  path(
    c,
    [sx - 10, row - 5, sx - 6, row - 5, sx, row - 11, sx, row + 8, sx - 6, row + 2, sx - 10, row + 2],
    navy,
  )
  if (sound)
    for (const r of [6, 10]) {
      c.beginPath()
      c.arc(sx, row - 1, r, -1, 1)
      c.strokeStyle = navy
      c.lineWidth = 2
      c.stroke()
    }
  else for (const d of [-1, 1]) path(c, [sx + 4, row - 1 - 4 * d, sx + 11, row - 1 + 4 * d], '', navy, 2)
  const pad = tight ? 8 : 12
  const x = px + pad,
    w = pw - 2 * pad
  const line = clamp(ph * 0.218, 29, 48)
  const y = py + line
  const bottom = py + ph - pad
  const bh = clamp((bottom - y) * 0.43, 42, 70)
  const by = bottom - bh
  const gap = 6
  const available = by - y - gap
  const thirds = (w - 2 * gap) / 3
  const cols = (n: number, j: number) => x + ((w + gap) * j) / n
  const zoom = changed ? '复位' : '放大'
  rect(c, px, py + 4, pw, ph, 22, '#0b456788')
  rect(c, px, py, pw, ph, 22, navy, '#ffffffcf', 2)
  const info = (text: string, color = cream) =>
    label(c, text, mid, py + line * 0.52, Math.min(18, line * 0.49), color, w - 5, 810)
  if (setup) {
    info(
      done
        ? describe(s, p) + '  ·  ' + p.score + ' 分'
        : ui.mode === 'party'
          ? '12 轮比抵达数和航程'
          : '5、6 起飞，四机到达获胜',
      gold,
    )
    const h = Math.min(66, available)
    const b = y + (available - h) * 0.5
    button('mode', x, b, thirds, h, ui.mode === 'party' ? '派对赛' : '经典赛', '切换玩法', 'cool')
    button('theme', cols(3, 1), b, thirds, h, themes[ui.theme], '换地图')
    button('style', cols(3, 2), b, thirds, h, fleet[p.style], '换机型')
    if (done) button('standings', x, by, thirds, bh, ui.showResults ? '看棋盘' : '看战报')
    else button('camera', x, by, thirds, bh, zoom + '棋盘')
    button(
      done ? 'restart' : 'start',
      cols(3, 1),
      by,
      w - thirds - gap,
      bh,
      done ? '再来一局' : '开始游戏',
      ready && s.players.length === 1 ? '单人对战电脑' : '',
      'hot',
    )
  } else {
    const myPick = mine && s.phase === 'pick'
    const roll = mine && s.phase === 'roll'
    const timer = Math.ceil(s.time) + ' 秒'
    if (s.phase === 'fly') info(s.event, gold)
    else {
      const current = s.players.find((q) => q.seat === s.turn)!
      const who = mine ? '你' : current.bot ? '电脑' : names[s.turn]
      const extra = current.boost ? ' +' + current.boost : ''
      const prompt = s.phase === 'pick' ? who + '掷出 ' + s.die + ' 点' + extra : describe(s, p) + extra
      label(c, prompt, x + w * 0.302, py + line * 0.52, Math.min(18, line * 0.48), cream, w * 0.6)
      label(c, p.coins + ' 币', x + w * 0.724, py + line * 0.52, Math.min(16, line * 0.43), gold, w * 0.18)
      label(
        c,
        timer,
        x + w * 0.914,
        py + line * 0.52,
        Math.min(16, line * 0.43),
        s.time < 3 ? '#ff917e' : aqua,
        w * 0.16,
      )
    }
    if (roll) {
      const h = Math.min(66, available)
      const b = y + (available - h) * 0.5
      for (const [i, key] of (Object.keys(prices) as Gear[]).entries()) {
        const stock = p.items[key]
        const cost = prices[key]
        const inUse = s.used === key
        const off = s.used || (!stock && p.coins < cost) || (key === 'shield' && p.shield)
        const action = key === 'engine' ? '引擎 +3' : gear[key]
        button(
          key,
          cols(3, i),
          b,
          thirds,
          h,
          action,
          inUse ? '已使用' : key === 'shield' && p.shield ? '保护中' : stock ? '库存 ×' + stock : cost + ' 币',
          off ? 'off' : stock ? 'cool' : 'light',
        )
      }
      button('camera', x, by, thirds, bh, zoom + '棋盘')
      button(
        'roll',
        cols(3, 1),
        by,
        w - thirds - gap,
        bh,
        '掷骰子',
        s.mode === 'classic' ? '5 或 6 起飞' : '',
        'hot',
      )
    } else if (myPick) {
      const count = s.moves.length
      const h = Math.min(70, available)
      const b = y + (available - h) * 0.5
      const reverse = 7 - s.die
      const grounded = s.mode === 'classic' && reverse < 5 && p.planes.every((d) => d === -1 || d === 56)
      button('camera', x, b, thirds, h, zoom + '棋盘')
      button(
        'flip',
        cols(3, 1),
        b,
        w - thirds - gap,
        h,
        p.canFlip ? '翻到 ' + reverse + ' 点' : '翻骰已用',
        p.canFlip
          ? grounded
            ? '无法起飞'
            : s.sixes === 2 && reverse === 6
              ? '三连 6 会停飞'
              : '每局可翻一次'
          : '',
        p.canFlip ? 'cool' : 'off',
      )
      s.moves.forEach((m, i) => {
        button(
          'pick' + m.plane,
          cols(count, i),
          by,
          (w + gap) / count - gap,
          bh,
          m.plane + 1 + ' 号机',
          moveText(m),
          m.hit.length || m.bonus || m.to === 56 ? 'hot' : 'light',
        )
      })
    } else {
      const pen = s.phase === 'fly' ? s.moves[0] : undefined
      const caption = pen
        ? pen.group.length + ' 架 · ' + moveText(pen)
        : s.phase === 'fly'
          ? '准备下一掷'
          : describe(s, p)
      label(c, caption, mid, y + available * 0.48, Math.min(21, available * 0.46), gold, w)
      button('camera', x, by, thirds, bh, zoom + '棋盘')
      label(c, '本轮全员挑战 · 9 秒', x + w * 0.674, by + bh * 0.5, Math.min(16, bh * 0.36), cream, w * 0.6)
    }
  }
  if (ui.panel) {
    zones.length = 0
    dialog(c, s, p, l, ui, button)
  }
}

export function standings(c: Pen, l: Layout, s: State, me: Pilot, t: number) {
  const result = s.champion
  if (!result) return
  const list = result.standings
  const w = Math.min(l.vw - 18, 442),
    h = Math.min(l.vh - 14, 128 + list.length * 52)
  const x = l.cx - w * 0.5,
    y = l.cy - h * 0.5 + 18 * (1 - t) ** 3
  const head = Math.min(h * 0.31, 88)
  const row = (h - head - 10) / list.length
  c.save()
  c.beginPath()
  c.rect(0, l.vy, l.vw, l.vh)
  c.clip()
  rect(c, 0, l.vy, l.vw, l.vh, 0, '#09395960')
  for (let i = 0; i < 62; i++) {
    const x0 = (((i * 67) % 101) * l.vw) / 101 + Math.sin(i + t * 9) * 14
    const y0 = l.vy + ((((i * 43) % 101) / 101 + t * (0.6 + (i % 5) * 0.06)) % 1) * l.vh
    c.save()
    c.translate(x0, y0)
    c.rotate(i + t * 7)
    rect(c, -3, -6, 6, 12, 1, i % 3 ? paints[i % 6] : gold)
    c.restore()
  }
  rect(c, x, y + 4, w, h, 22, navy)
  rect(c, x, y, w, h, 22, navy, '#fffefa', 2)
  const tx = x + w * 0.5
  const winner = result.alias === me.alias ? '你是冠军' : names[result.seat] + '夺冠'
  for (const dir of [-1, 1])
    star(c, tx + dir * Math.min(w * 0.31, 104), y + head * 0.35, head * 0.18, gold, '#ee9828', 1.8)
  label(c, winner, tx, y + head * 0.35, Math.min(28, head * 0.42), gold, w * 0.47, 950)
  const cols = [0.28, 0.54, 0.71, 0.89]
  for (const [j, text] of ['飞行员', '抵达', '航程', '积分'].entries())
    label(c, text, x + w * cols[j], y + head * 0.8, Math.min(head * 0.24, 15), aqua)
  for (const [i, q] of list.entries()) {
    const top = y + head + row * i,
      mid = top + row * 0.45
    const fs = Math.min(row * 0.47, 17, w * 0.052)
    rect(c, x + 8, top, w - 16, row * 0.9, 10, i === 0 ? gold : q.alias === me.alias ? aqua : cream)
    label(c, String(i + 1), x + w * 0.081, mid, fs, ink)
    rect(c, x + w * 0.14, top + row * 0.07, w * 0.28, row * 0.76, 9, deep[q.seat])
    label(
      c,
      q.bot ? '电脑' : q.alias === me.alias ? '我' : '#' + q.alias,
      x + w * cols[0],
      mid,
      fs,
      'white',
      w * 0.247,
    )
    for (const [j, str] of [q.arrived + '/4', String(q.distance), String(q.score)].entries())
      label(c, str, x + w * cols[j + 1], mid, fs, ink, w * 0.145)
  }
  c.restore()
}
