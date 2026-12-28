import {
  READY,
  DURATION,
  games,
  drawGame,
  course,
  newRun,
  play,
  settle,
  computer,
  divideLoot,
  reward,
} from './minis.js'
import { starts, cell, tile, prices, themes } from './route.js'

// Distances are local to each pilot. Only 0..50 share a collision space.
const HOME = 51
const FINISH = 56
const equipment = Object.keys(prices)
const labels = { engine: '引擎', shield: '护盾', choose: '自选骰' }
export const personalized = true
const teams = ['红队', '蓝队', '橙队', '紫队', '绿队', '粉队']
const random = (n) => Math.floor(Math.random() * n)
const actor = (s, alias) => s.players.find((p) => p.alias === alias)
const pilot = (s, seat) => s.players.find((p) => p.seat === seat)
const active = (p) => p.bot || p.online
const distance = (p) => p.planes.reduce((sum, d) => sum + Math.max(0, d), 0)
const arrived = (p) => p.planes.filter((d) => d === FINISH).length
const rank = (a, b) => arrived(b) - arrived(a) || distance(b) - distance(a) || b.score - a.score

export function create() {
  return {
    step: 0,
    phase: 'ready',
    mode: 'party',
    theme: 0,
    time: 0,
    lap: 1,
    turn: -1,
    die: 0,
    attempts: 0,
    sixes: 0,
    used: '',
    winner: -1,
    champion: null,
    players: [],
    moves: [],
    event: '',
    kind: '',
    events: [],
    bag: [],
    runs: new Map(),
    // These scheduling details never leave the server.
    queue: [],
    again: false,
    first: 0,
    landing: null,
    unattended: new Set(),
  }
}
function makePilot({ alias, avatar, style = 0 }, seat) {
  return {
    alias,
    avatar,
    seat,
    bot: alias === -1,
    online: alias !== -1,
    style,
    planes: [-1, -1, -1, -1],
    coins: 8,
    items: { engine: 0, shield: 0, choose: 0 },
    shield: false,
    canFlip: true,
    boost: 0,
    score: 0,
    hits: 0,
    place: 0,
  }
}

export function join(s, { alias, avatar }) {
  if (!Number.isSafeInteger(alias) || alias < 0) return false
  const known = actor(s, alias)
  if (known) {
    if (known.online) return false
    known.online = true
    known.avatar = avatar
    s.unattended.delete(alias)
    if (s.phase === 'pick') s.moves = options(s)
    return true
  }
  // Prefer replacing the CPU, then an empty seat. Preserve disconnected
  // players for re-entry until every seat has been used.
  const locked = (s.champion ?? s.landing)?.seat
  const cpu = s.players.find((p) => p.bot && p.seat !== locked)
  const free = starts.findIndex((_, i) => !pilot(s, i))
  const previous =
    cpu ??
    (free < 0 && (s.players.find((p) => !p.online && p.seat !== locked) ?? s.players.find((p) => !p.online)))
  const seat = previous ? previous.seat : free
  if (seat < 0) return false
  const p = makePilot({ alias, avatar }, seat)
  if (s.phase !== 'ready' && s.phase !== 'done') {
    // Start late arrivals on a safe checkpoint behind the trailing racer.
    // Never transfer someone else's best, rewards, or completed planes.
    const trailing = Math.min((s.lap - 1) * 6, ...s.players.filter(active).map(distance))
    for (let d = Math.min(HOME - 1, trailing); d > 0; d--) {
      if (tile(cell(seat, d)) === 'gate') {
        p.planes[0] = d
        break
      }
    }
    if (!previous && ['roll', 'pick', 'fly'].includes(s.phase)) s.queue.push(seat)
  }
  if (previous) {
    s.unattended.delete(previous.alias)
    s.runs.delete(previous.alias)
    s.players.splice(s.players.indexOf(previous), 1)
  }
  if (s.phase === 'mini') s.runs.set(alias, newRun(s.events.length))
  s.players.push(p)
  s.players.sort((a, b) => a.seat - b.seat)
  if (previous && seat === s.turn) {
    // A substituted pilot cannot inherit a paid die, an extra turn or a
    // partially spent loadout. Keep ordinary rolls public and unchangeable.
    const purchased = s.used === 'choose'
    resetTurn(s)
    if (s.phase === 'pick' && purchased) beginRoll(s, p)
    else if (previous.bot && (s.phase === 'roll' || s.phase === 'pick')) s.time = s.phase === 'roll' ? 8 : 9
  }
  if (s.phase === 'pick') {
    s.moves = options(s)
    if (!s.moves.length) miss(s, pilot(s, s.turn))
  }
  return true
}

export function leave(s, alias) {
  const p = actor(s, alias)
  if (!p?.online) return false
  if (s.phase === 'ready') s.players.splice(s.players.indexOf(p), 1)
  else {
    p.online = false
  }
  return true
}

function phase(s, next, seconds, event) {
  s.phase = next
  s.time = seconds
  s.event = event
  s.step++
}

function start(s, first, mode, theme) {
  const members = s.players.filter((p) => p.online).map((p) => makePilot(p, p.seat))
  if (members.length === 1) members.push(makePilot({ alias: -1, avatar: 7, style: 1 }, (first + 1) % 6))
  Object.assign(s, create(), { players: members, step: s.step, first, mode, theme })
  nextLap(s)
}

function nextLap(s) {
  s.queue = Array.from({ length: 6 }, (_, offset) => (s.first + offset) % 6).filter((seat) => pilot(s, seat))
  for (const p of s.players) p.hits = p.place = 0
  nextTurn(s)
}

function resetTurn(s) {
  s.attempts = s.sixes = 0
  s.used = ''
  s.again = false
}

function beginRoll(s, p) {
  s.moves = []
  s.die = 0
  s.again = false
  const hint = s.sixes ? '再掷一次' : s.attempts ? '重新起飞' : '掷骰'
  phase(s, 'roll', p.bot ? 0.6 : s.unattended.has(p.alias) ? 1.8 : 8, teams[p.seat] + hint)
}

function nextTurn(s) {
  // An unused engine is still available if all departures failed or the
  // pilot disconnected before committing a move. A flight clears the boost.
  const previous = pilot(s, s.turn)
  if (s.used === 'engine' && previous?.boost >= 3) {
    previous.boost -= 3
    previous.items.engine++
  }
  resetTurn(s)
  while (s.queue.length) {
    s.turn = s.queue.shift()
    const p = pilot(s, s.turn)
    if (!active(p)) continue
    beginRoll(s, p)
    return
  }
  s.moves = []
  s.die = 0
  s.kind = drawGame(s.bag, s.kind)
  s.events = course(s.kind)
  for (const p of s.players) s.runs.set(p.alias, p.bot ? computer(s.kind, s.events) : newRun(s.events.length))
  phase(s, 'mini', READY + DURATION, games[s.kind].name)
}

function victory(s, winner) {
  if (winner.score > 0) winner.score += 200
  const { alias, avatar, seat, style, bot, score } = winner
  // Freeze results on arrival, before the animation can admit new pilots.
  const standings = [winner, ...s.players.filter((p) => p !== winner && active(p)).sort(rank)].map((p) => ({
    alias: p.alias,
    seat: p.seat,
    bot: p.bot,
    score: p.score,
    arrived: arrived(p),
    distance: distance(p),
  }))
  return { alias, avatar, seat, style, bot, score, standings }
}

function finish(s, winner, result) {
  s.turn = s.winner = winner.seat
  s.champion = s.landing ?? victory(s, winner)
  s.landing = null
  phase(s, 'done', 0, teams[winner.seat] + result)
}

function onCell(p, d, at) {
  return d >= 0 && d < HOME && cell(p.seat, d) === at
}

// Save the entire path while adjudicating the move. All clients replay the
// same launch, shortcut and reverse steps, even on a mid-flight reconnect.
function flight(p, from, die, classic) {
  const route = from < 0 ? [0] : []
  let to = Math.max(0, from)
  let direction = 1
  function travel(steps) {
    for (let i = 0; i < steps; i++) {
      if (to === FINISH) {
        if (!classic) break
        direction = -1
      }
      to += direction
      route.push(to)
    }
  }
  // Throttle back on a precise roll: winning a mini-game should never
  // prevent a pilot from landing the last aircraft by choosing the right die.
  travel(to + die === FINISH ? die : die + p.boost)
  const jumpAt = route.length
  let bonus = 0
  if (direction === 1 && to < HOME) {
    const at = cell(p.seat, to)
    const landing = tile(at)
    if (landing === 'portal') bonus = 12
    else if (landing !== 'gate' && at % 4 === starts[p.seat] % 4) bonus = 4
    travel(bonus)
  }
  const end = to === FINISH ? 'finish' : to >= HOME ? 'home' : tile(cell(p.seat, to))
  return { to, route, tile: end, jump: bonus > 0, bonus, jumpAt }
}

function options(s) {
  const p = pilot(s, s.turn)
  const classic = s.mode === 'classic'
  const moves = []
  for (const [plane, from] of p.planes.entries()) {
    if (from === FINISH || (classic && from < 0 && s.die < 5)) continue
    const group = []
    for (const [i, d] of p.planes.entries()) {
      if (i === plane || (from >= 0 && d === from)) group.push(i)
    }
    const move = { plane, from, group, ...flight(p, from, s.die, classic), hit: [], block: [] }
    if (move.to < HOME && move.tile !== 'gate') {
      const at = cell(p.seat, move.to)
      for (const other of s.players) {
        // Parking a socket must not take an aircraft out of harm's way.
        if (other === p || !other.planes.some((d) => onCell(other, d, at))) continue
        const contact = other.shield ? move.block : move.hit
        contact.push(other.seat)
      }
    }
    moves.push(move)
  }
  return moves
}

function miss(s, p) {
  s.moves = []
  s.again = s.attempts < 3
  s.sixes = 0
  if (s.again) s.attempts++
  const hint = s.again ? '未起飞 · 重掷 ' + s.attempts + '/3' : '未起飞 · 换队'
  phase(s, 'fly', 1.25, teams[p.seat] + ' ' + s.die + ' 点 · ' + hint)
}

function resolveDie(s, p, timeout, verb) {
  if (s.mode === 'classic' && s.die === 6 && s.sixes === 2) {
    s.sixes = 3
    s.moves = []
    phase(s, 'fly', 1.25, teams[p.seat] + '连续三次 6 · 取消这步')
    return
  }
  s.moves = options(s)
  if (s.moves.length === 0) return miss(s, p)
  phase(s, 'pick', timeout, teams[p.seat] + verb + s.die + ' 点')
}

function roll(s, p, manual, value) {
  s.die = value ?? random(6) + 1
  // After a missed roll and choice, avoid making the rest of the table
  // wait for another full turn. Any real input restores normal timing.
  const away = s.unattended.has(p.alias)
  if (manual) s.unattended.delete(p.alias)
  else if (!p.bot) s.unattended.add(p.alias)
  if ((manual || p.bot) && !s.attempts) p.score += 5
  const timeout = manual ? 9 : p.bot ? 0.65 : away ? 0.8 : 1.6
  resolveDie(s, p, timeout, value ? '自选 ' : '掷出 ')
}

function use(s, p, { item, value }) {
  if (s.used || !equipment.includes(item) || (item === 'shield' && p.shield)) return false
  if (item === 'choose') {
    if (!Number.isInteger(value) || value < 1 || value > 6) return false
    if (s.mode === 'classic') {
      if (s.sixes === 2 && value === 6) return false
      if (value < 5 && !p.planes.some((d) => d >= 0 && d < FINISH)) return false
    }
  }
  if (p.items[item]) p.items[item]--
  else if (p.coins >= prices[item]) p.coins -= prices[item]
  else return false
  s.used = item
  if (item === 'choose') roll(s, p, !p.bot, value)
  else {
    if (item === 'shield') p.shield = true
    else p.boost += 3
    s.unattended.delete(p.alias)
    phase(s, 'roll', p.bot ? 0.4 : Math.max(3, s.time), teams[p.seat] + '装备' + labels[item])
  }
  return true
}

function collect(p, landing, result) {
  switch (landing) {
    case 'coin':
      p.coins += 3
      result.push('金币 +3')
      break
    case 'storm': {
      const loss = Math.min(3, p.coins)
      p.coins -= loss
      result.push(loss ? '乱流 −' + loss + ' 币' : '穿过乱流')
      break
    }
    case 'crate': {
      const item = equipment[random(equipment.length)]
      p.items[item]++
      result.push('获得' + labels[item])
      break
    }
  }
}

function fly(s, p, move, manual) {
  const { plane, from, to, bonus, hit, block, group } = move
  const travel = to - Math.max(0, from)
  const result = [
    teams[p.seat] + (group.length > 1 ? ' ' + group.length + ' 机编队' : ' ' + (plane + 1) + ' 号机'),
  ]
  if (bonus) result.push(bonus === 12 ? '飞跃 +12' : '同色 +4')
  if (to !== FINISH && move.route.includes(FINISH)) result.push('反弹至 ' + to)
  for (const seat of hit) {
    const q = pilot(s, seat)
    const at = cell(p.seat, to)
    q.planes = q.planes.map((d) => (onCell(q, d, at) ? -1 : d))
    result.push('撞回' + teams[seat])
  }
  for (const seat of block) {
    pilot(s, seat).shield = false
    result.push('击破' + teams[seat] + '护盾')
  }
  collect(p, move.tile, result)
  if (to === FINISH) result.push('抵达终点')
  if (result.length === 1) result.push('前进 ' + travel + ' 格')
  if (manual) s.unattended.delete(p.alias)
  if (manual || p.bot)
    p.score +=
      Math.max(0, travel) * 5 * group.length + hit.length * 40 + (to === FINISH ? 100 * group.length : 0)
  for (const i of group) p.planes[i] = to
  p.boost = 0
  s.attempts = 0
  if (s.mode === 'classic' && s.die === 6) {
    s.sixes++
    s.again = true
  } else s.sixes = 0
  // Commit the landing before the animation. A full room can replace a
  // disconnected pilot between this input and the result screen.
  if (arrived(p) === p.planes.length) s.landing = victory(s, p)
  else if (s.again) result.push('再掷一次')
  s.moves = [move]
  phase(s, 'fly', 1.25, result.join(' · '))
}

function bestMove(p, moves) {
  const value = (m) =>
    (m.to === FINISH ? 30 : 0) +
    m.hit.length * 10 +
    m.block.length * 2 +
    (m.to - Math.max(0, m.from)) * m.group.length +
    (m.to < FINISH && p.planes.includes(m.to) ? 5 : 0) +
    (m.tile === 'gate' ? 1 : m.tile === 'crate' ? 2 : m.tile === 'storm' ? -2 : 0) +
    m.to / FINISH
  return moves.reduce((a, b) => (value(a) >= value(b) ? a : b))
}

function autoRoll(s, p) {
  // A CPU spends its own balance. Never spend an idle human's inventory.
  if (p.bot && !s.used) {
    const target = p.planes.find((d) => d >= FINISH - 6 && d < FINISH)
    if (target !== undefined && use(s, p, { item: 'choose', value: FINISH - target })) return
    if (s.mode === 'classic' && s.attempts && use(s, p, { item: 'choose', value: 6 })) return
    if (p.items.shield && use(s, p, { item: 'shield' })) return
    if (p.items.engine && target === undefined && use(s, p, { item: 'engine' })) return
  }
  roll(s, p, false)
}

// The client timestamps its input relative to GO. Allow a short window for
// delivery jitter, then close each obstacle permanently on the server.
const grace = 0.38
const islandGuard = 0.2
function updateContest(s) {
  const t = DURATION - s.time
  for (const run of s.runs.values()) {
    while (run.plan?.length && run.plan[0].t <= t) {
      const move = run.plan.shift()
      play(s.kind, s.events, run, { ...move, seq: run.seq + 1 })
    }
  }
  if (s.kind === 'treasure')
    divideLoot(s.events, Array.from(s.runs.values()), s.time ? t - islandGuard : DURATION)
  for (const p of s.players) {
    const run = s.runs.get(p.alias)
    settle(s.kind, s.events, run, s.time ? t - grace : DURATION)
    p.hits = run.points
  }
}

function awards(s) {
  for (const p of s.players) {
    p.place = p.hits ? 1 + s.players.filter((q) => q.hits > p.hits).length : 0
    p.boost = reward(s.kind, p.hits, p.place)
    p.coins += p.boost
    if (p.boost === 4) p.shield = true
    p.score += p.boost * 10
  }
  s.runs.clear()
  s.events = []
  phase(s, 'award', 2.8, games[s.kind].name + ' · 本轮战报')
}

// Phase numbers are monotonic even across rematches. Two taps delivered
// together cannot reroll a die or play into the next challenge.
export function input(s, alias, action) {
  const p = actor(s, alias)
  if (!p?.online || !action || action.step !== s.step) return false
  const { type, plane } = action
  switch (s.phase) {
    case 'ready':
    case 'done': {
      if (type === 'style') {
        const { style } = action
        if (!Number.isInteger(style) || style < 0 || style > 2 || style === p.style) return false
        p.style = style
        return true
      }
      if (type !== (s.phase === 'ready' ? 'start' : 'restart')) return false
      const { mode = s.mode, theme = s.theme } = action
      if (
        !['party', 'classic'].includes(mode) ||
        !Number.isInteger(theme) ||
        theme < 0 ||
        theme >= themes.length
      )
        return false
      start(s, p.seat, mode, theme)
      return true
    }
    case 'roll':
      if (p.seat !== s.turn) return false
      if (type === 'use') return use(s, p, action)
      if (type !== 'roll') return false
      roll(s, p, true)
      return true
    case 'pick': {
      if (p.seat !== s.turn) return false
      if (type === 'flip' && p.canFlip) {
        // The reverse face is deterministic. Consume the ticket before exposing
        // new landing options, and invalidate in-flight choices from the old roll.
        p.canFlip = false
        s.unattended.delete(p.alias)
        s.die = 7 - s.die
        resolveDie(s, p, Math.max(3, s.time), '翻到 ')
        return true
      }
      if (type !== 'pick') return false
      const move = s.moves.find((m) => m.plane === plane)
      if (!move) return false
      fly(s, p, move, true)
      return true
    }
    case 'mini': {
      const now = DURATION - s.time
      if (
        type !== 'play' ||
        !Number.isFinite(action.t) ||
        now < -0.05 ||
        action.t < now - grace ||
        action.t > now + 0.1
      )
        return false
      if (s.kind === 'treasure') {
        // The client's clock starts on frame receipt. An early tap can
        // therefore be a full round trip behind, even on a stable link.
        // Keep the shorter delivery window around each reveal. The shared
        // play() check also requires a pre-reveal timestamp and an open pot.
        const pot = s.events[Math.floor(action.t / 2.25)]
        if (!pot || now >= pot.at + islandGuard) return false
        if (now >= pot.at - islandGuard && now - action.t > islandGuard) return false
      }
      const run = s.runs.get(alias)
      if (!play(s.kind, s.events, run, action)) return false
      p.hits = run.points
      s.unattended.delete(alias)
      return true
    }
    default:
      return false
  }
}

export function tick(s, dt) {
  if (s.phase === 'ready' || s.phase === 'done' || !Number.isFinite(dt) || dt <= 0) return false
  const before = Math.ceil(s.time)
  s.time = Math.max(0, Math.round((s.time - dt) * 1e6) / 1e6)
  // Coalesce controls and the live scoreboard into at most four regular
  // snapshots per second. Local prediction handles movement in between.
  if (s.phase === 'mini') {
    updateContest(s)
    if (s.time > 0) return Math.ceil((s.time + dt) * 4 - 1e-6) !== Math.ceil(s.time * 4)
  }
  if (s.time > 0) return before !== Math.ceil(s.time)
  const p = pilot(s, s.turn)
  switch (s.phase) {
    case 'roll':
      if (active(p)) autoRoll(s, p)
      else nextTurn(s)
      break
    case 'pick':
      if (active(p)) fly(s, p, bestMove(p, s.moves), false)
      else nextTurn(s)
      break
    case 'fly':
      if (s.landing) finish(s, s.landing, '四机抵达，赢得比赛')
      else if (s.again && active(p)) beginRoll(s, p)
      else nextTurn(s)
      break
    case 'mini':
      awards(s)
      break
    case 'award':
      if (s.mode === 'party' && s.lap >= 12) {
        const leader = s.players.filter(active).sort(rank)[0]
        if (leader) finish(s, leader, '领飞夺冠')
      } else {
        s.lap++
        nextLap(s)
      }
      break
  }
  return true
}

export function score(s, alias) {
  return actor(s, alias)?.score ?? 0
}

export function snapshot(s, alias) {
  const { queue, first, landing, unattended, runs, bag, again, ...state } = s
  const players = s.players.map((p) => ({ ...p, planes: [...p.planes], items: { ...p.items } }))
  if (s.phase === 'mini' && ['jump', 'rings', 'treasure'].includes(s.kind)) {
    const wave = Math.max(0, Math.floor((DURATION - s.time) / 2.25))
    state.rivals = s.players.filter(active).map(({ alias, seat }) => {
      const { lanes, x, jump } = runs.get(alias)
      return { seat, lane: lanes[wave], x, jump }
    })
  }
  const run = runs.get(alias)
  if (run && actor(s, alias)?.online)
    state.run = { ...run, lanes: [...run.lanes], stamps: [...run.stamps], results: [...run.results] }
  return { ...state, players }
}
