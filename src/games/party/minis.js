// The room draws one course for the whole table. Time is measured in seconds
// since GO, including a negative lead-in so everyone can see the controls.
export const READY = 2.8
export const DURATION = 9
export const modes = /** @type {const} */ (['jump', 'rings', 'pop', 'signal', 'charge', 'treasure'])
export const games = {
  treasure: { name: '海岛夺宝', hint: '点岛抢金币，同岛平分，能换岛', button: '点岛抢金币' },
  jump: { name: '云端飞跃', hint: '跑道变黄时，轻点跳过雷云', button: '轻点跳跃' },
  rings: { name: '星环穿梭', hint: '左右滑动，让飞机穿过光环', button: '左右滑动' },
  pop: { name: '深海寻宝', hint: '戳金色泡泡，避开海胆', button: '点金色泡泡' },
  signal: { name: '闪电快门', hint: '绿灯亮了再点，抢跑丢一轮', button: '绿灯亮时点' },
  charge: { name: '火箭升空', hint: '按住蓄力，进入绿色区就松手', button: '按住蓄力' },
}
const pick = (n) => Math.floor(Math.random() * n)
const round = (v) => Math.round(v * 1000) / 1000
export function drawGame(bag, last) {
  if (!bag.length) {
    bag.push(...modes)
    // Move the previous game away from the first draw of the next cycle.
    if (last) bag.push(...bag.splice(bag.indexOf(last), 1))
  }
  return bag.splice(pick(bag.length - Number(bag.length === modes.length && !!last)), 1)[0]
}
export function course(kind) {
  const events = []
  function add(at, x = 0, y = 0, bad = false, coins = undefined) {
    events.push({ at: round(at), x: round(x), y: round(y), bad, ...(coins ? { coins } : {}) })
  }
  switch (kind) {
    case 'treasure':
      for (let i = 0; i < 4; i++) {
        const pool = [20, 12, 8]
        const coins = Array.from({ length: 3 }, () => pool.splice(pick(pool.length), 1)[0])
        add(1.65 + i * 2.25, 0, 0, false, coins)
      }
      break
    case 'jump':
      for (let i = 0; i < 7; i++) add(1.3 + i * 1.17 + (pick(15) - 7) / 100)
      break
    case 'rings': {
      let prev = 0.5
      for (let i = 0; i < 8; i++) {
        const lanes = [0.16, 0.38, 0.62, 0.84].filter((x) => Math.abs(x - prev) > 0.2)
        prev = lanes[pick(lanes.length)]
        add(1.24 + i * 1.02, prev)
      }
      break
    }
    case 'pop': {
      // Reserve the most recent cells, even when the player missed the bubble.
      const recent = []
      for (let i = 0; i < 18; i++) {
        const free = Array.from({ length: 9 }, (_, n) => n).filter((n) => !recent.includes(n))
        const slot = free[pick(free.length)]
        recent.push(slot)
        if (recent.length > 4) recent.shift()
        add(0.08 + i * 0.45, 0.18 + (slot % 3) * 0.32, 0.2 + Math.floor(slot / 3) * 0.3, i % 3 === 1)
      }
      break
    }
    case 'signal':
      for (let i = 0; i < 4; i++) add(i * 2.25 + 0.53 + pick(86) / 100, 0, i * 2.25)
      break
    case 'charge':
      for (let i = 0; i < 4; i++) add(i * 2.25, 0.28 + pick(55) / 100)
      break
  }
  return events
}

export function newRun(size) {
  return {
    seq: 0,
    lanes: [-1, -1, -1, -1],
    at: -10,
    x: 0.5,
    jump: -10,
    down: -10,
    power: 0,
    points: 0,
    stamps: Array(size).fill(-10),
    results: Array(size).fill(0),
  }
}
function mark(run, i, t, value) {
  run.results[i] = value > 0 ? 1 : -1
  run.stamps[i] = t
  run.points = Math.max(0, run.points + value)
}
export function powerAt(run, t) {
  if (run.down < 0) return run.power
  return Math.min(1, Math.max(0, (t - run.down) / 1.2))
}

// Shared by local prediction and authoritative simulation. Resolve events in
// chronological order before accepting a move that can change the outcome.
export function settle(kind, events, run, t) {
  let changed = false
  for (let i = 0; i < events.length; i++) {
    const e = events[i]
    if (e.at > t) break
    if (run.results[i]) continue
    if (kind === 'jump') {
      const age = round(e.at - run.jump)
      mark(run, i, e.at, age >= 0.09 && age <= 0.65 ? 10 : 0)
    } else if (kind === 'rings') {
      mark(run, i, e.at, run.seq && Math.abs(run.x - e.x) <= 0.140001 ? 10 : 0)
    } else if (kind === 'charge' && t >= e.at + 2.25) {
      run.down = -10
      run.power = 0
      mark(run, i, e.at + 2.25, 0)
    } else if (kind === 'signal' && t >= e.at + 0.78) {
      mark(run, i, e.at + 0.78, 0)
    } else continue
    changed = true
  }
  return changed
}

const coord = (v) => Number.isFinite(v) && v >= 0 && v <= 1
export function play(kind, events, run, action) {
  const { cmd, t, x, y, seq } = action
  if (
    !Number.isSafeInteger(seq) ||
    seq <= run.seq ||
    seq > 4096 ||
    !Number.isFinite(t) ||
    t < 0 ||
    t >= DURATION ||
    t < run.at
  )
    return false
  const wave = Math.floor(t / 2.25)
  const e = events[wave]
  switch (kind) {
    case 'treasure': {
      if (cmd !== 'tap' || !coord(x) || t >= e.at || run.results[wave] || t - run.at < 0.1) return false
      const lane = Math.min(2, Math.floor(x * 3))
      if (run.lanes[wave] === lane) return false
      run.lanes[wave] = lane
      break
    }
    case 'jump':
      if (cmd !== 'tap' || t - run.jump < 0.74 - 1e-6) return false
      settle(kind, events, run, t)
      run.jump = t
      break
    case 'rings':
      if (cmd !== 'move' || !coord(x) || t - run.at < 0.048 - 1e-6 || (run.seq && x === run.x)) return false
      settle(kind, events, run, t)
      run.x = x
      break
    case 'pop': {
      if (cmd !== 'tap' || t - run.at < 0.08 - 1e-6 || !coord(x) || !coord(y)) return false
      let index = -1,
        best = 1
      events.forEach((v, i) => {
        if (t < v.at || t >= v.at + 1.12 || run.results[i]) return
        const d = ((v.x - x) / 0.138) ** 2 + ((v.y - y) / 0.17) ** 2
        if (d <= best) {
          index = i
          best = d
        }
      })
      if (index < 0) return false
      mark(run, index, t, events[index].bad ? -10 : 10)
      break
    }
    case 'signal':
      if (cmd !== 'tap' || run.results[wave] || t >= e.at + 0.78) return false
      mark(run, wave, t, t < e.at ? 0 : 20 - Math.floor((t - e.at) * 16))
      break
    case 'charge':
      if (run.results[wave] || (cmd !== 'down' && cmd !== 'up')) return false
      if (cmd === 'down') {
        if (run.down >= e.at) return false
        settle(kind, events, run, t)
        run.down = t
        run.power = 0
      } else {
        if (run.down < e.at) return false
        run.power = round(powerAt(run, t))
        run.down = -10
        const error = Math.abs(run.power - e.x)
        mark(run, wave, t, error <= 0.13001 ? 20 - Math.round(error * 60) : 0)
      }
      break
    default:
      return false
  }
  run.at = t
  run.seq = seq
  return true
}

// Bots commit to a timed set of gestures for the same course, with no
// access to other pilots' choices. Only their current pose is published.
export function computer(kind, events) {
  const run = newRun(events.length)
  run.plan = []
  for (const [i, e] of events.entries()) {
    if (kind === 'treasure') {
      const lane = pick(3) === 0 ? pick(3) : e.coins.indexOf(20)
      run.plan.push({ cmd: 'tap', x: (lane + 0.5) / 3, t: 2.25 * i + 0.3 + pick(60) / 100 })
      continue
    }
    if (e.bad || Math.random() >= 0.71) continue
    if (kind === 'jump') run.plan.push({ cmd: 'tap', t: e.at - 0.35 })
    if (kind === 'rings') run.plan.push({ cmd: 'move', t: e.at - 0.38, x: e.x })
    if (kind === 'signal') run.plan.push({ cmd: 'tap', t: e.at + 0.24 + pick(26) / 100 })
    if (kind === 'pop') run.plan.push({ cmd: 'tap', t: e.at + 0.35, x: e.x, y: e.y })
    if (kind === 'charge') {
      const down = e.at + 0.25
      run.plan.push({ cmd: 'down', t: down }, { cmd: 'up', t: down + e.x * 1.2 + (pick(23) - 11) / 100 })
    }
  }
  return run
}
export function divideLoot(events, runs, cutoff) {
  for (const [i, e] of events.entries()) {
    if (e.at > cutoff) break
    const chosen = [0, 0, 0]
    for (const run of runs) if (run.lanes[i] >= 0) chosen[run.lanes[i]]++
    for (const run of runs) {
      if (run.results[i]) continue
      const lane = run.lanes[i]
      const coins = lane < 0 ? 0 : Math.floor(e.coins[lane] / chosen[lane])
      mark(run, i, e.at, coins)
      run.results[i] = coins || -1
    }
  }
}

export function reward(kind, hits, place) {
  if (!hits) return 0
  const max = { treasure: 80, jump: 70, rings: 80, pop: 120, signal: 80, charge: 80 }[kind]
  return 1 + Number(hits >= max * 0.4) + Number(hits >= max * 0.75) + Number(place === 1)
}
