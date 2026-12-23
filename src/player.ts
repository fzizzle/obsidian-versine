import { closestSetting, difference, numberAt, numericUnit, startFromAlias } from './values'
import { Renderer } from './renderer'
import { installFocus } from './focus'
import { clamp, playback, phaseAt, sleepUntilChange } from './motion'
import type { Drawing as Diagram } from './packed'

export interface StudyState {
  a?: number
  b?: number
  speed: number
  looping: boolean
}

interface Actions {
  claim(): void
  focus?(open: boolean): void
  exit(direction: number): void
  menu(event: MouseEvent, svg: SVGSVGElement, index: number, study: StudyState): void
}

// Text for the readout. Numbers keep their decimal points in one column, so the
// digits stand still while they change; no digit is ever dropped.
interface Readout {
  labels: string[]
  numeric: boolean
  editUnit?: string
  origin: number
  widest: number
}
const readouts = new WeakMap<Diagram['values'], Readout>()
function readout(diagram: Diagram): Readout {
  const { values } = diagram
  const cached = readouts.get(values)
  if (cached) return cached
  const parts = values.map((v) => /^([−+-]?\d+)(?:\.(\d+))?(?![\d.]*e)/.exec(String(v)))
  const numeric = parts.every((m) => m)
  const lead = Math.max(...parts.map((m) => m?.[1].length ?? 0))
  // The odd exact limit (−1.3235 among steps of 0.05) should not pad all the others.
  const lengths = parts.map((m) => m?.[2]?.length ?? 0).sort((a, b) => a - b)
  const usual = lengths[Math.floor(0.9 * (lengths.length - 1))]
  const text = (i: number) => {
    let v = String(values[i])
    if (!numeric) return v
    const [, whole, decimals = ''] = parts[i]!
    if (typeof values[i] === 'number' && decimals.length < usual)
      v += (decimals ? '' : '.') + '0'.repeat(usual - decimals.length)
    return '\u2007'.repeat(lead - whole.length) + v.replace(/^-/, '−')
  }
  // Where the quantity itself is zero, in settings. Zero for one-sided ranges.
  const n = numeric ? values.map((v) => parseFloat(String(v).replace('−', '-'))) : []
  const k = n.findIndex((a, i) => (a < 0 && n[i + 1] >= 0) || (a > 0 && n[i + 1] <= 0))
  const signed = n.some((v) => v < 0) && n.some((v) => v > 0)
  const labels = values.map((_, i) => text(i))
  const result = {
    labels,
    numeric,
    editUnit: numericUnit(diagram),
    origin: signed && k >= 0 ? k + n[k] / (n[k] - n[k + 1]) : 0,
    widest: Math.max(...labels.map((v) => v.length)),
  }
  readouts.set(values, result)
  return result
}

export class Player {
  readonly root: HTMLElement
  readonly scene: HTMLElement
  private readonly renderer: Renderer
  private readonly win: Window
  private readonly reduced: MediaQueryList
  private readonly last: number
  private readonly start: number
  private slider?: HTMLElement
  private button?: HTMLButtonElement
  private thumb?: HTMLElement
  private fill?: HTMLElement
  private value?: Text
  private readout?: ReturnType<typeof readout>
  private index = -1
  private dark: boolean
  private visible = false
  private active = false
  private requested = 0
  private wake?: number
  private focus?: ReturnType<typeof installFocus>
  private low = 0
  private span: number
  a?: number
  b?: number
  speed = 1
  looping = false
  private time?: number
  private phase = 0
  private reverse = false
  private tween?: { from: number; to: number; start: number; duration: number }
  private drag?: { id: number; offset: number; width: number }
  private pending?: number
  playing = false
  position: number

  constructor(
    doc: Document,
    private diagram: Diagram,
    private actions: Actions,
    initial?: number,
    study?: StudyState,
    title?: string,
    alias?: string | null,
  ) {
    this.win = doc.defaultView!
    this.reduced = this.win.matchMedia('(prefers-reduced-motion: reduce)')
    this.span = this.last = diagram.frames.length - 1
    if (study) {
      this.speed = study.speed
      if (study.a !== undefined && study.a <= this.last) this.a = study.a
      if (study.b !== undefined && study.b <= this.last) this.b = study.b
      this.looping = study.looping && this.canLoop()
    }
    this.start = startFromAlias(diagram, alias ?? null) ?? diagram.start
    this.position = clamp(initial ?? this.start, this.last)
    this.dark = doc.body.classList.contains('theme-dark')
    const root = (this.root = doc.createElement('span'))
    root.className = 'isvg'
    root.contentEditable = 'false'
    root.style.width = diagram.width + 'px'
    const scene = (this.scene = doc.createElement('span'))
    scene.className = 'isvg-scene'
    root.append(scene)
    this.renderer = new Renderer(scene, diagram)
    for (const name of [
      'click',
      'mousedown',
      'mouseup',
      'pointerdown',
      'dragstart',
      'touchstart',
      'touchend',
    ]) {
      root.addEventListener(name, (e) => e.stopPropagation())
    }
    root.oncontextmenu = (e) => {
      if (e.target === this.editor) return
      e.preventDefault()
      e.stopPropagation()
      this.stop()
      this.draw(Math.round(this.position))
      actions.menu(e, this.renderer.svg, this.index, this.snapshot())
    }
    if (this.last) this.controls(doc)
    this.draw(this.position)
    if (this.last) {
      const caption = this.renderer.svg.querySelector('title')?.textContent?.trim() || title || diagram.label
      this.focus = installFocus(this, caption, actions.focus)
    }
  }

  get focused() {
    return this.focus?.open ?? false
  }

  snapshot(): StudyState {
    return { a: this.a, b: this.b, speed: this.speed, looping: this.looping }
  }

  formatValue(index: number) {
    const unit = this.diagram.unit
    return String(this.diagram.values[index]) + (unit ? (unit === '°' ? '' : ' ') + unit : '')
  }

  get delta() {
    const unit = this.readout?.editUnit
    if (unit === undefined || this.a === undefined || this.b === undefined) return ''
    return difference(this.diagram, this.a, this.b, unit)
  }

  private canLoop() {
    return this.a !== undefined && this.b !== undefined && this.a !== this.b
  }

  pin(which: 'a' | 'b') {
    const current = this.tween?.to ?? Math.round(this.position)
    this.stop()
    this.draw(current)
    const other = which === 'a' ? 'b' : 'a'
    if (this[other] === current) this[other] = undefined
    this[which] = this[which] === current ? undefined : current
    if (!this.canLoop()) this.looping = false
    this.focus?.refresh()
  }

  recall(which: 'a' | 'b') {
    const index = this[which]
    if (index !== undefined) this.seek(index)
  }

  setLoop(on: boolean) {
    this.looping = on && this.canLoop()
    if (this.playing) this.alignPlayback()
    this.focus?.refresh()
  }

  setSpeed(n: number) {
    if (![0.25, 0.5, 1, 2].includes(n) || n === this.speed) return
    this.speed = n
    if (this.playing) {
      this.time = undefined
      this.cancel()
      this.schedule()
    }
    this.focus?.refresh()
  }

  private alignPlayback() {
    this.low = this.looping ? Math.min(this.a!, this.b!) : 0
    this.span = this.looping ? Math.abs(this.b! - this.a!) : this.last
    const at = clamp(this.position - this.low, this.span)
    if (at === 0 || at === this.span) this.reverse = at === this.span
    this.phase = phaseAt(at, this.span, this.reverse)
    if (this.low + at !== this.position) this.draw(this.low + at)
    this.time = undefined
    this.cancel()
    this.schedule()
  }

  private controls(doc: Document) {
    const row = doc.createElement('span')
    row.className = 'isvg-controls'
    const button = (this.button = doc.createElement('button'))
    button.type = 'button'
    button.className = 'isvg-play'
    button.setAttribute('aria-label', 'Play')
    button.onclick = () => this.toggle()
    const slider = (this.slider = doc.createElement('span'))
    slider.className = 'isvg-range'
    slider.tabIndex = 0
    slider.setAttribute('role', 'slider')
    slider.setAttribute('aria-label', this.diagram.label || 'Diagram setting')
    slider.setAttribute('aria-valuemin', '0')
    slider.setAttribute('aria-valuemax', String(this.last))
    slider.style.setProperty('--start', (100 * this.start) / this.last + '%')
    const span = (name: string, ...children: (Node | string)[]) => {
      const el = doc.createElement('span')
      el.className = name
      el.append(...children)
      return el
    }
    const fill = (this.fill = span('isvg-fill'))
    const thumb = (this.thumb = span('isvg-thumb'))
    const track = span('isvg-track', span('isvg-rail', fill), thumb)
    slider.append(track)
    const { label: name, unit } = this.diagram
    const { widest, numeric } = (this.readout = readout(this.diagram))
    // A symbol and a number read as one equation: a = 1.20 m.
    const label = span('isvg-label', name + (name && numeric && !/[=:]$|\s/.test(name) ? ' =' : ''))
    label.title = name
    const value = span('isvg-value', (this.value = doc.createTextNode('')))
    if (unit) value.append(span('isvg-unit', unit === '°' ? unit : '\u00a0' + unit))
    // Reserve room for the widest value so the track never shifts under a drag.
    value.style.width = Math.min(24, widest + 0.5 + (unit ? 0.5 + 1.5 * unit.length : 0)) + 'ch'
    if (this.readout.editUnit !== undefined) {
      value.tabIndex = 0
      value.setAttribute('role', 'button')
      value.setAttribute('aria-label', 'Enter a value for ' + (name || 'this diagram'))
      value.onclick = () => this.editValue()
    }
    row.append(button, slider, label, value)
    this.root.append(row)
    this.root.onkeydown = (e) => {
      if (e.target === this.editor || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      if (
        (e.key === 'Enter' && (e.target === slider || e.target === value)) ||
        (e.key === ' ' && e.target === value)
      ) {
        if (this.readout?.editUnit === undefined) return
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) this.editValue()
        return
      }
      const step = e.shiftKey ? 10 : 1
      const at = this.tween?.to ?? Math.round(this.position)
      switch (e.key) {
        case 'f':
        case 'F':
          if (!e.repeat) this.focus?.toggle()
          break
        case 'a':
        case 'A':
          if (!e.repeat) this.pin('a')
          break
        case 'b':
        case 'B':
          if (!e.repeat) this.pin('b')
          break
        case '1':
          this.recall('a')
          break
        case '2':
          this.recall('b')
          break
        case 'l':
        case 'L':
          if (!e.repeat) this.setLoop(!this.looping)
          break
        case ' ':
          if (e.target !== slider) return // Preserve native button activation.
          if (!e.repeat) this.toggle()
          break
        case 'ArrowLeft':
          this.seek(at - step)
          break
        case 'ArrowRight':
          this.seek(at + step)
          break
        case 'Home':
          this.seek(0)
          break
        case 'End':
          this.seek(this.last)
          break
        case 'Escape':
          if (this.focus?.open) this.focus.toggle()
          else if (this.playing) this.pause()
          else if (at !== this.start) this.seek(this.start, 260)
          else this.actions.exit(0)
          break
        case 'ArrowUp':
          if (this.focused) this.seek(at + step)
          else this.actions.exit(-1)
          break
        case 'ArrowDown':
          if (this.focused) this.seek(at - step)
          else this.actions.exit(1)
          break
        default:
          return
      }
      e.stopPropagation()
      e.preventDefault()
    }
    for (const target of [this.scene, slider]) {
      target.ondblclick = (e) => {
        e.stopPropagation()
        this.seek(this.start, 260)
      }
      target.onpointerdown = (e) => {
        if (e.button || !e.isPrimary || this.drag) return
        e.preventDefault()
        slider.focus({ preventScroll: true })
        this.stop()
        const bounds = (target === slider ? track : target).getBoundingClientRect()
        const width = Math.max(bounds.width, 1)
        const holding = (index: number) => e.clientX - (index / this.last) * width
        const near = (index: number, reach: number) => Math.abs(holding(index) - bounds.left) <= reach
        const mouse = e.pointerType === 'mouse'
        let offset = bounds.left
        // The drawing and the dot are taken where they are held, so a grab never
        // changes the value. A press on the start mark lands exactly on the start.
        if (target !== slider || near(this.position, mouse ? 8 : 14)) offset = holding(this.position)
        else if (near(this.start, mouse ? 4 : 10)) offset = holding(this.start)
        this.drag = { id: e.pointerId, width, offset }
        target.setPointerCapture(e.pointerId)
        if (target === slider) this.move(e)
      }
      target.onpointermove = (e) => this.move(e)
      target.onpointerup = (e) => {
        this.move(e)
        this.release(e)
      }
      target.onlostpointercapture = target.onpointercancel = (e) => this.release(e)
    }
  }

  private editor?: HTMLInputElement
  private editValue() {
    const value = this.value?.parentElement
    const unit = this.readout?.editUnit
    if (!value || this.editor || unit === undefined) return
    const start = this.tween?.to ?? Math.round(this.position)
    this.stop()
    this.draw(start)
    const input = (this.editor = value.ownerDocument.createElement('input'))
    input.className = 'isvg-entry'
    input.type = 'text'
    input.inputMode = 'decimal'
    input.enterKeyHint = 'done'
    input.maxLength = 200
    input.setAttribute('aria-label', (this.diagram.label || 'Value') + (unit ? ' in ' + unit : ''))
    input.value = String(numberAt(this.diagram, start))
    input.style.width = value.style.width
    const finish = (commit: boolean, focus: boolean) => {
      if (this.editor !== input) return
      const index = commit ? closestSetting(this.diagram, input.value, unit) : undefined
      if (commit && index === undefined && focus) {
        input.setCustomValidity('Enter a number such as ' + this.formatValue(start))
        input.reportValidity()
        input.select()
        return
      }
      this.editor = undefined
      input.onblur = null
      input.replaceWith(value)
      if (index !== undefined) this.draw(index)
      if (focus) this.slider?.focus({ preventScroll: true })
    }
    input.onkeydown = (e) => {
      e.stopPropagation()
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
      e.preventDefault()
      finish(e.key === 'Enter', true)
    }
    input.oninput = () => input.setCustomValidity('')
    input.onblur = () => finish(true, false)
    value.replaceWith(input)
    input.focus({ preventScroll: true })
    input.select()
  }

  private move(e: PointerEvent) {
    if (e.pointerId !== this.drag?.id) return
    this.pending = clamp(((e.clientX - this.drag.offset) * this.last) / this.drag.width, this.last)
    this.schedule()
  }

  private release(e: PointerEvent) {
    if (e.pointerId !== this.drag?.id) return
    this.drag = undefined
    if (this.pending !== undefined) this.draw(this.pending)
    this.pending = undefined
    this.seek(Math.round(this.position))
  }

  private draw(position: number) {
    this.position = position
    const index = Math.round(position)
    const actual = this.reduced.matches ? index : position
    this.renderer.draw(actual, this.dark)
    if (!this.slider) return
    if (this.reduced.matches && index === this.index) return
    // Transforms only: nothing here asks the note for layout. The bar grows from
    // zero, so for a signed quantity it shows the size and the sign.
    const { origin, labels } = this.readout!
    const from = Math.min(actual, origin) / this.last
    const size = Math.abs(actual - origin) / this.last
    this.thumb!.style.transform = `translateX(${(100 * actual) / this.last}%)`
    this.fill!.style.transform = `translateX(${100 * from}%) scaleX(${size})`
    if (index === this.index) return
    const previous = this.index
    this.index = index
    if (this.focused && (index === this.a || index === this.b || previous === this.a || previous === this.b))
      this.focus?.refreshPins()
    const { values, unit } = this.diagram
    const text = String(values[index]) + (unit ? ' ' + unit : '')
    this.value!.data = labels[index]
    this.slider.setAttribute('aria-valuenow', String(index))
    this.slider.setAttribute('aria-valuetext', text)
    this.slider.classList.toggle('isvg-away', index !== this.start)
  }

  private seek(index: number, duration = 120) {
    this.stop()
    const to = clamp(index, this.last)
    if (this.reduced.matches || to === this.position || !this.active || !this.visible) {
      this.draw(to)
      return
    }
    this.tween = { from: this.position, to, start: this.win.performance.now(), duration }
    this.schedule()
  }

  private stop() {
    this.playing = false
    this.button?.setAttribute('aria-label', 'Play')
    this.tween = undefined
    this.time = undefined
    this.pending = undefined
    this.drag = undefined
    this.cancel()
  }

  pause() {
    this.seek(Math.round(this.position))
  }

  toggle() {
    if (!this.last) return
    if (this.playing) return this.pause()
    this.actions.claim()
    this.stop()
    this.playing = true
    this.button!.setAttribute('aria-label', 'Pause')
    this.alignPlayback()
  }

  private tick = (now: number) => {
    this.requested = 0
    if (this.pending !== undefined) {
      this.draw(this.pending)
      this.pending = undefined
    } else if (this.playing) {
      const dt = this.time === undefined ? 0 : Math.max(0, now - this.time)
      this.time = now
      this.phase += dt * this.speed
      const next = this.low + playback(this.phase, this.span)
      if (next !== this.position) this.reverse = next < this.position
      if (next !== this.position || this.index !== Math.round(next)) this.draw(next)
      const delay = sleepUntilChange(this.phase, this.span, this.reduced.matches) / this.speed
      if (delay > 24) {
        this.wake = this.win.setTimeout(() => {
          this.wake = undefined
          this.schedule()
        }, delay - 8)
        return
      }
    } else if (this.tween) {
      const { from, to, start, duration } = this.tween
      const t = clamp((now - start) / duration, 1)
      this.draw(to + (from - to) * (1 - t) ** 3)
      if (t === 1) this.tween = undefined
    }
    this.schedule()
  }

  private schedule() {
    if (
      this.wake === undefined &&
      !this.requested &&
      this.visible &&
      this.active &&
      (this.playing || this.tween || this.pending !== undefined)
    )
      this.requested = this.win.requestAnimationFrame(this.tick)
  }

  private cancel() {
    if (this.wake !== undefined) {
      this.win.clearTimeout(this.wake)
      this.wake = undefined
    }
    if (this.requested) this.win.cancelAnimationFrame(this.requested)
    this.requested = 0
  }

  update(visible: boolean, active: boolean, dark: boolean) {
    this.visible = visible
    this.active = active
    if (dark !== this.dark) {
      this.dark = dark
      this.draw(this.position)
    }
    if (visible && active) this.schedule()
    else {
      this.cancel()
      this.time = undefined
      if (this.tween) {
        this.draw(this.tween.to)
        this.tween = undefined
      }
    }
  }

  print() {
    this.renderer.draw(this.start, false)
  }
  restore() {
    this.draw(this.position)
  }
  destroy() {
    this.stop()
    this.focus?.destroy()
    this.root.remove()
  }
}
