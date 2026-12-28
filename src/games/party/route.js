// Shared by the referee, the 3D board and its low-power fallback.
export const starts = [0, 13, 26, 39, 7, 33]
export const cell = (seat, distance) => (starts[seat] + distance) % 52
export const prices = { engine: 5, shield: 6, choose: 8 }
export const themes = ['珊瑚港', '金砂峡谷', '极光雪境']
export function tile(i) {
  if (starts.includes(i)) return 'gate'
  switch (i % 13) {
    case 2:
    case 9:
      return 'coin'
    case 4:
    case 11:
      return 'crate'
    case 6:
      return 'storm'
    case 8:
      return 'portal'
    default:
      return 'plain'
  }
}

// The jump may run out of runway. Preserve its actual take-off point and
// the turn at the finish for both the flight arc and the preview on the map.
export function flightPath({ from, route, bonus, jumpAt }) {
  const points = [from, ...route]
  if (!bonus) return points
  const finish = points.indexOf(56, jumpAt + 1)
  const end = finish === -1 ? points.length - 1 : finish
  return [...points.slice(0, jumpAt + 1), ...points.slice(end)]
}

export function flightPosition(points, jumpAt, time) {
  const last = points.length - 1
  if (time >= 1) return { j: last - 1, u: 1, leap: false, up: 0 }
  const hasLeap = jumpAt < last
  const rebound = hasLeap && jumpAt + 1 < last
  const split = hasLeap ? Math.min(0.63, jumpAt / (jumpAt + 4)) : 1
  const landing = rebound ? 0.8 : 1
  const leap = hasLeap && time >= split && time < landing
  const position = leap
    ? jumpAt + (time - split) / (landing - split)
    : rebound && time >= landing
      ? jumpAt + 1 + ((last - jumpAt - 1) * (time - landing)) / (1 - landing)
      : (time / split) * jumpAt
  const j = Math.min(Math.floor(position), last - 1)
  const u = position - j
  const up = leap
    ? 98 * Math.sin(u * Math.PI)
    : time >= landing
      ? 22 * Math.sin(((time - landing) * Math.PI) / (1 - landing))
      : 46 * Math.sin((time / split) * Math.PI) + 7 * Math.abs(Math.sin(position * Math.PI))
  return { j, u, leap, up }
}
