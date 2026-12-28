import { useLayoutEffect, useRef } from 'react'
import { CANVAS, Game, Scene, Scenes, type Input, type Textures, type GameObjects } from 'phaser'
import {
  layout,
  background,
  hud,
  describe,
  standings,
  type Settings,
  type State,
  type Zone,
  type Layout,
} from './draw'
import { Table } from './world'
import { themes } from './route.js'
import { Controls } from './controls'
import { RoundResolution } from './resolution.js'
import { awards, drawMini } from './miniView'
import './party.css'

type Props = { state: State; me: number; send: (action: unknown) => void }
class Flight extends Scene {
  frame: Props
  mini = new Controls(
    (a) => this.frame.send(a),
    (n) => this.tone(n),
  )
  prior?: State
  table!: Table
  ui: Settings = { theme: 0, mode: 'party', panel: '', showResults: true }
  refresh = () => {
    this.infoChanged = true
    this.wake()
  }
  coords(p: Input.Pointer) {
    return {
      x: (p.x * this.geometry.w) / this.game.canvas.width,
      y: (p.y * this.geometry.h) / this.game.canvas.height,
    }
  }
  overBoard(p: Input.Pointer) {
    const { phase } = this.frame.state
    const { x, y } = this.coords(p),
      l = this.geometry
    return (
      !this.ui.panel &&
      !(phase === 'done' && this.ui.showResults) &&
      phase !== 'mini' &&
      phase !== 'award' &&
      x >= 0 &&
      x < l.vw &&
      y >= l.vy &&
      y < l.vy + l.vh
    )
  }
  private resolution = new RoundResolution()
  private lowDensity = false
  done = false
  started = false
  landscape?: Textures.CanvasTexture
  backdrop?: GameObjects.Image
  geometry!: Layout
  areas: Zone[] = []
  press?: { id: string; step: number; pointer: number }
  motion = { t: 1 }
  infoChanged = true
  busy = false
  effects?: AudioContext
  audible = false
  constructor(frame: Props) {
    super('flight')
    this.frame = frame
  }
  create() {
    if (this.done) return
    this.started = true
    this.table = new Table(this.refresh)
    this.ui.theme = this.frame.state.theme
    this.resizeBoard()
    this.events.on(Scenes.Events.RENDER, this.paint, this)
    this.input.on('pointerdown', (p: Input.Pointer) => {
      if (!p.wasTouch && p.button !== 0) return
      this.game.canvas.focus({ preventScroll: true })
      if (this.overBoard(p)) {
        this.table.view.start(p.id, this.coords(p))
        if (this.table.view.moved) {
          this.press = undefined
          return
        }
      }
      const z = this.hit(p)
      if (!z || this.press) return
      if (this.frame.state.phase === 'mini') {
        this.mini.start(
          p.id,
          z,
          (p.x * this.geometry.w) / this.game.canvas.width,
          (p.y * this.geometry.h) / this.game.canvas.height,
        )
        return
      }
      this.press = { id: z.id, step: this.frame.state.step, pointer: p.id }
      this.wake()
    })
    this.input.on('pointerup', (p: Input.Pointer) => {
      if (this.frame.state.phase === 'mini') {
        this.mini.release(p.id, p.event?.type === 'touchcancel')
        return
      }
      if (this.table.view.end(p.id) && this.table.view.moved) return
      const start = this.press
      if (start?.pointer !== p.id) return
      this.press = undefined
      if (
        start.step === this.frame.state.step &&
        this.hit(p)?.id === start.id &&
        p.event?.type !== 'touchcancel'
      )
        this.act(start.id)
      this.wake()
    })
    this.input.on('pointerupoutside', this.clearPress, this)
    this.input.on('wheel', (p: Input.Pointer, _objects: unknown, _dx: number, dy: number) => {
      if (!this.overBoard(p)) return
      this.table.view.zoomAt(Math.exp(-dy * 0.0015), this.coords(p), this.geometry)
      this.refresh()
    })
    this.input.on('pointermove', (p: Input.Pointer) => {
      if (this.table.view.drag(p.id, this.coords(p), this.geometry)) {
        this.press = undefined
        this.refresh()
        return
      }
      if (this.frame.state.phase === 'mini')
        this.mini.move(p.id, (p.x * this.geometry.w) / this.game.canvas.width)
      if (!p.wasTouch)
        this.game.canvas.style.cursor = this.hit(p) ? 'pointer' : this.overBoard(p) ? 'grab' : 'default'
    })
    this.forward(this.frame, true)
  }
  clearPress = () => {
    this.table?.view.clear()
    this.mini.reset()
    if (this.press) {
      this.press = undefined
      this.wake()
    }
  }
  wake = () => {
    if (!this.done && this.started && this.game.isRunning && !this.game.loop.running && !document.hidden)
      this.game.loop.wake()
  }
  resizeBoard = () => {
    if (this.done || !this.started) return
    const surface = this.game.canvas
    const w = surface.clientWidth,
      h = surface.clientHeight
    if (w < 1 || h < 1) return
    const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1360000 / (w * h)))
    const width = Math.round(w * ratio),
      height = Math.round(h * ratio)
    this.infoChanged = true
    this.geometry = layout(w, h)
    this.table.view.clear()
    this.table.view.reset()
    this.mini.reset()
    this.press = undefined
    this.resizePixels(width, height)
    if (!this.landscape) {
      this.landscape = this.textures.createCanvas('flight-sky', width, height)!
      this.backdrop = this.add.image(0, 0, 'flight-sky').setOrigin(0)
    } else this.landscape.setSize(width, height)
    this.backdrop?.setDisplaySize(width, height)
    this.refreshSky()
  }
  private refreshSky() {
    if (!this.landscape) return
    const { width, height } = this.landscape
    const { w, h } = this.geometry
    const ctx = this.landscape.context
    ctx.setTransform(width / w, 0, 0, height / h, 0, 0)
    background(ctx, this.geometry, this.ui.theme)
    this.landscape.refresh()
    this.wake()
  }
  private resizePixels(width: number, height: number) {
    if (this.lowDensity && this.frame.state.phase === 'mini') {
      width = Math.min(width, this.geometry.w)
      height = Math.min(height, this.geometry.h)
    }
    if (this.game.canvas.width !== width || this.game.canvas.height !== height) this.scale.resize(width, height)
    this.scale.updateBounds()
  }
  hit(p: Input.Pointer) {
    const x = (p.x * this.geometry.w) / this.game.canvas.width,
      y = (p.y * this.geometry.h) / this.game.canvas.height
    const distance = (z: Zone) => Math.hypot(x - z.x - z.w * 0.5, y - z.y - z.h * 0.5)
    return this.areas
      .filter((z) => x >= z.x && y >= z.y && x <= z.x + z.w && y <= z.y + z.h)
      .sort((a, b) => distance(a) - distance(b))[0]
  }
  keyUp = (e: KeyboardEvent) => {
    if (this.frame.state.phase === 'mini') this.mini.key(e, false)
  }
  key = (e: KeyboardEvent) => {
    if (this.frame.state.phase === 'mini') {
      if (!e.altKey && !e.metaKey && !e.ctrlKey && !e.isComposing) this.mini.key(e, true)
      return
    }
    if (e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return
    if (e.key.toLowerCase() === 'f' && this.areas.some((z) => z.id === 'flip')) {
      this.act('flip')
      return
    }
    const options = this.areas.filter((z) => /^(start|restart|roll|pick[0-3]|face[1-6]|close)$/.test(z.id))
    const z = /^[1-6]$/.test(e.key)
      ? options.find(
          (o) => o.id === (this.ui.panel === 'choose' ? 'face' + e.key : 'pick' + (Number(e.key) - 1)),
        )
      : e.key === 'Enter' || e.key === ' '
        ? options.find((o) => !o.id.startsWith('face'))
        : undefined
    if (z) {
      e.preventDefault()
      this.act(z.id)
      this.wake()
    }
  }
  tone(freq: number) {
    const a = this.effects
    if (!this.audible || !a || a.state !== 'running') return
    const wave = a.createOscillator(),
      gain = a.createGain()
    wave.type = 'sine'
    wave.frequency.setValueAtTime(freq, a.currentTime)
    wave.frequency.exponentialRampToValueAtTime(freq * 0.54, a.currentTime + 0.095)
    gain.gain.setValueAtTime(0.09, a.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.1)
    wave.connect(gain).connect(a.destination)
    wave.start()
    wave.stop(a.currentTime + 0.11)
  }
  act(id: string) {
    if (id === 'sound') {
      try {
        this.effects ??= new AudioContext()
        this.audible = !this.audible
        if (this.audible)
          void this.effects
            .resume()
            .then(() => this.tone(600))
            .catch(() => {})
      } catch {
        this.audible = false
      }
      return
    }
    const { state, send } = this.frame
    const ui = this.ui
    this.infoChanged = true
    switch (id) {
      case 'standings':
        ui.showResults = !ui.showResults
        return
      case 'help':
        ui.panel = 'help'
        return
      case 'choose':
        ui.panel = 'choose'
        return
      case 'close':
        ui.panel = ''
        return
      case 'mode':
        ui.mode = ui.mode === 'classic' ? 'party' : 'classic'
        return
      case 'theme':
        this.ui.showResults = false
        ui.theme = (ui.theme + 1) % themes.length
        this.refreshSky()
        return
      case 'camera': {
        const l = this.geometry
        if (this.table.view.changed) this.table.view.reset()
        else this.table.view.zoomAt(1.65, { x: l.cx, y: l.cy }, l)
        return
      }
    }
    const action = id.startsWith('pick')
      ? { type: 'pick', plane: Number(id.at(-1)) }
      : id.startsWith('face')
        ? { type: 'use', item: 'choose', value: Number(id.at(-1)) }
        : id === 'shield' || id === 'engine'
          ? { type: 'use', item: id }
          : id === 'style'
            ? {
                type: 'style',
                style: ((state.players.find((p) => p.alias === this.frame.me)?.style ?? 0) + 1) % 3,
              }
            : id === 'start' || id === 'restart'
              ? { type: id, mode: ui.mode, theme: ui.theme }
              : { type: id }
    ui.panel = ''
    this.tone(action.type === 'roll' ? 280 : 540)
    send({ ...action, step: state.step })
  }
  forward(frame: Props, initial = false) {
    const s = frame.state
    const next = initial || s.step !== this.frame.state.step
    if (next) {
      this.prior = initial ? undefined : this.frame.state
      this.ui.panel = ''
      this.ui.mode = s.mode
      this.ui.showResults = true
      if (this.ui.theme !== s.theme) {
        this.ui.theme = s.theme
        this.refreshSky()
      }
      this.table?.view.clear()
      this.press = undefined
      this.areas = []
    }
    this.frame = frame
    this.infoChanged ||= next || s.phase !== 'mini'
    if (!this.started || this.done) return
    if (next && this.landscape) {
      this.resolution = new RoundResolution()
      this.resizePixels(this.landscape.width, this.landscape.height)
    }
    this.backdrop?.setVisible(s.phase !== 'mini')
    if (s.phase === 'mini') {
      if (next) this.tweens.killTweensOf(this.motion)
      this.mini.sync(s)
      this.busy = true
    } else if (next) {
      this.tweens.killTweensOf(this.motion)
      const timing = matchMedia('(prefers-reduced-motion:reduce)').matches
        ? 0
        : s.phase === 'pick'
          ? 580
          : s.phase === 'fly'
            ? 1040
            : s.phase === 'award'
              ? 1090
              : s.phase === 'done'
                ? 600
                : 0
      this.busy = timing > 0
      this.motion.t = this.busy ? 0 : 1
      if (timing)
        this.tweens.add({
          targets: this.motion,
          t: 1,
          duration: timing,
          ease: 'Linear',
          onComplete: () => {
            this.motion.t = 1
            this.busy = false
          },
        })
      if (!initial && s.phase === 'fly') this.tone(890)
      if (!initial && s.phase === 'award')
        this.tone(s.players.some((p) => p.alias === frame.me && p.place === 1) ? 1100 : 420)
    }
    this.wake()
  }
  paint() {
    if (this.done || !this.geometry) return
    const { state: s, me } = this.frame
    const p = s.players.find((v) => v.alias === me)
    if (!p) {
      this.game.loop.sleep()
      return
    }
    const canvas = this.game.canvas
    const c = this.game.context as CanvasRenderingContext2D
    const l = this.geometry
    if (
      s.phase === 'mini' &&
      !this.lowDensity &&
      canvas.width > l.w * 1.05 &&
      this.resolution.sample(this.mini.time, performance.now(), !document.hidden)
    ) {
      this.lowDensity = true
      this.resizePixels(l.w, l.h)
    }
    c.save()
    c.setTransform(canvas.width / l.w, 0, 0, canvas.height / l.h, 0, 0)
    c.lineJoin = c.lineCap = 'round'
    const areas: Zone[] = []
    if (s.phase === 'mini' && s.run) {
      const run = this.mini.redraw()
      drawMini(c, s, p, l, areas, run, this.mini.time, this.mini.down, this.mini.x)
      this.busy = this.mini.time < 9.1
    } else if (s.phase === 'award') {
      awards(c, s, p, l, this.motion.t)
    } else {
      const hits = this.table.draw(c, l, s, p, this.motion.t, this.ui.theme, this.prior)
      if (s.phase === 'done' && this.ui.showResults) standings(c, l, s, p, this.motion.t)
      hud(c, s, p, l, areas, this.press?.id || '', this.audible, this.ui, this.table.view.changed)
      if (!this.ui.panel) areas.push(...hits)
    }
    c.restore()
    this.areas = areas
    if (this.infoChanged) {
      this.infoChanged = false
      Object.assign(canvas.dataset, {
        renderer: this.table.renderer,
        view: JSON.stringify(this.table.view.pos),
        phase: s.phase,
        kind: s.kind,
        seat: p.seat,
        step: s.step,
        turn: s.turn,
        lap: s.lap,
        zones: JSON.stringify(areas),
      })
      canvas.setAttribute(
        'aria-label',
        describe(s, p) +
          (s.phase === 'mini'
            ? s.kind === 'rings'
              ? '。左右方向键控制飞机'
              : s.kind === 'pop'
                ? '。点击画面中的金色泡泡'
                : s.kind === 'treasure'
                  ? '。数字键 1、2、3 选岛'
                  : '。空格操作'
            : '。回车开始或掷骰，数字键选择飞机，F 键翻骰。'),
      )
    }
    if (!this.busy && !this.done) this.game.loop.sleep()
  }
}
export default function Party(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const instance = useRef<Flight | null>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
    instance.current?.forward(props)
  }, [props])
  useLayoutEffect(() => {
    const node = canvas.current!
    const scene = new Flight(latest.current)
    instance.current = scene
    const game = new Game({
      type: CANVAS,
      canvas: node,
      parent: node.parentElement!,
      width: Math.max(1, node.clientWidth),
      height: Math.max(1, node.clientHeight),
      banner: false,
      autoFocus: false,
      backgroundColor: '#adebff',
      scene: [scene],
      audio: { noAudio: true },
      fps: { target: 60, limit: 45 },
      input: { keyboard: false, gamepad: false, activePointers: 2, windowEvents: false },
      disableContextMenu: false,
      scale: { autoCenter: 0, mode: 0, expandParent: false },
      render: { antialias: true, roundPixels: false },
    })
    const observer = new ResizeObserver(scene.resizeBoard)
    observer.observe(node)
    node.addEventListener('keydown', scene.key)
    node.addEventListener('keyup', scene.keyUp)
    node.addEventListener('pointercancel', scene.clearPress)
    const leave = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') scene.clearPress()
    }
    node.addEventListener('pointerleave', leave)
    window.addEventListener('blur', scene.clearPress)
    document.addEventListener('visibilitychange', scene.wake)
    return () => {
      scene.done = true
      instance.current = null
      observer.disconnect()
      node.removeEventListener('keydown', scene.key)
      node.removeEventListener('keyup', scene.keyUp)
      node.removeEventListener('pointercancel', scene.clearPress)
      node.removeEventListener('pointerleave', leave)
      window.removeEventListener('blur', scene.clearPress)
      document.removeEventListener('visibilitychange', scene.wake)
      void scene.effects?.close().catch(() => {})
      scene.table?.dispose()
      game.destroy(false)
      if (game.isRunning && !game.loop.running) game.loop.wake()
    }
  }, [])
  return (
    <canvas
      ref={canvas}
      className="party-game party party-board"
      role="application"
      aria-label="飞行派对"
      tabIndex={0}
    />
  )
}
