import { DURATION, play, settle } from './minis.js'
import type { State, Zone } from './draw'
import type { Run } from './miniView'

type Control = { type: 'play'; cmd: string; step: number; t: number; seq: number; x: number; y: number }
const clip = (v: number) => Math.max(0, Math.min(1, v))
const steer = (x: number) => Math.max(0.08, Math.min(0.92, Math.round(x * 1000) / 1000))

// One local clock per round. Animation follows this clock, not the arrival
// frequency of network frames. Rebase on returning from a hidden tab.
export class Controls {
  private local!: Run
  private latest!: State
  private queue: Control[] = []
  private next = 0
  private offset = 0
  private ack = -10
  private track?: Zone
  private finger?: number
  private steering?: number
  private holdKey = ''
  private score = 0
  private wave = -1
  private send: (data: Control) => void
  private sound: (n: number) => void
  constructor(send: (data: Control) => void, sound: (n: number) => void) {
    this.send = send
    this.sound = sound
  }
  sync(state: State) {
    if (!state.run) return
    const start = state.step !== this.latest?.step
    const now = performance.now() / 1000
    const base = now + state.time - DURATION
    if (start || Math.abs(base - this.offset) > 0.35) this.offset = base
    else this.offset += Math.max(-0.016, Math.min(0.016, (base - this.offset) * 0.28))
    this.latest = state
    const run = state.run
    if (start) {
      this.reset()
      this.wave = -1
      this.queue = []
      this.next = run.seq
      this.ack = -10
      this.score = run.points
    }
    this.local = { ...run, lanes: run.lanes.slice(), results: run.results.slice(), stamps: run.stamps.slice() }
    this.queue = this.queue.filter((a) => a.seq > run.seq && a.t > DURATION - state.time - 0.42)
    for (const a of this.queue) play(state.kind, state.events, this.local, a)
  }
  get time() {
    return performance.now() / 1000 - this.offset
  }
  get down() {
    return this.finger !== undefined || !!this.holdKey
  }
  get x() {
    return this.steering ?? this.local.x
  }
  private fire(cmd: string, x = 0, y = 0) {
    const { step, kind, events } = this.latest
    const t = Math.round(this.time * 1000) / 1000
    const a: Control = { type: 'play', cmd, step, seq: this.next + 1, t, x, y }
    if (!play(kind, events, this.local, a)) return
    this.next = a.seq
    this.queue.push(a)
    this.send(a)
    if (cmd === 'move') this.ack = t
    if (cmd === 'down' || kind === 'jump') this.sound(cmd === 'down' ? 240 : 680)
  }
  redraw() {
    const { events, kind } = this.latest
    const t = this.time
    if (
      this.steering !== undefined &&
      t >= 0 &&
      t - this.ack >= 0.106 &&
      (this.steering !== this.local.x || !this.local.seq)
    )
      this.fire('move', this.steering)
    settle(kind, events, this.local, t)
    if (this.local.points !== this.score) {
      this.sound(this.local.points > this.score ? 880 : 155)
      this.score = this.local.points
    }
    if (kind === 'signal' && t >= 0) {
      const wave = events.findLastIndex((e) => e.at <= t)
      if (wave > this.wave) {
        this.wave = wave
        if (t - events[wave].at < 0.22 && !this.local.results[wave]) this.sound(1060)
      }
    }
    return this.local
  }
  start(pointer: number, zone: Zone, x: number, y: number) {
    const kind = this.latest.kind
    // A continuous drag may begin on the slider during the countdown.
    // Keep the contact locally and only submit a position once GO is shown.
    if (this.down || this.time >= DURATION || (kind !== 'rings' && this.time < 0)) return
    this.finger = pointer
    this.track = zone
    if (kind === 'rings') this.steering = steer((x - zone.x) / zone.w)
    else if (kind === 'charge') this.fire('down')
    else this.fire('tap', clip((x - zone.x) / zone.w), clip((y - zone.y) / zone.h))
  }
  move(pointer: number, x: number) {
    if (this.track && pointer === this.finger && this.latest.kind === 'rings')
      this.steering = steer((x - this.track.x) / this.track.w)
  }
  release(pointer: number, cancel = false) {
    if (this.finger !== pointer) return
    if (!cancel && this.latest.kind === 'charge') this.fire('up')
    if (this.latest.kind === 'rings' && (cancel || this.time < 0)) this.steering = undefined
    this.finger = undefined
    this.track = undefined
  }
  reset() {
    this.finger = undefined
    this.track = undefined
    this.steering = undefined
    this.holdKey = ''
  }
  key(e: KeyboardEvent, down: boolean) {
    const { kind } = this.latest
    const code = e.key
    if (kind === 'treasure' && /^[1-3]$/.test(code)) {
      e.preventDefault()
      if (down && !e.repeat) this.fire('tap', (Number(code) - 0.5) / 3)
      return
    }
    if (kind === 'rings' && ['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(code)) {
      e.preventDefault()
      if (down) this.steering = steer(this.x + (['ArrowLeft', 'a'].includes(code) ? -0.12 : 0.12))
      return
    }
    if (![' ', 'Enter'].includes(code) || kind === 'pop' || kind === 'rings') return
    e.preventDefault()
    if (down && !this.down && !e.repeat && this.time >= 0) {
      this.holdKey = code
      this.fire(kind === 'charge' ? 'down' : 'tap')
    } else if (!down && code === this.holdKey) {
      this.holdKey = ''
      if (kind === 'charge') this.fire('up')
    }
  }
}
