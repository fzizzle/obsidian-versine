import { shapeReader, type Drawing as Diagram } from './packed'
import type { Shape } from './types'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** A coordinate that changes by more than this between two settings is a jump, not a movement. */
const JUMP = 24

/** The nine colours the diagrams are drawn with, light then dark. Either may be the source. */
const PALETTE: readonly (readonly [light: string, dark: string])[] = [
  ['#1e304b', '#eef5ff'], // ink
  ['#566882', '#b6c8df'], // reference
  ['#afc0d5', '#536b8b'], // guide
  ['#2063cd', '#80b9ff'], // accent
  ['#dceafe', '#203f68'], // wash
  ['#96bef8', '#315f9d'], // shade
  ['#b83373', '#ff8fc1'], // inlet
  ['#087b62', '#5cdfbb'], // outlet
]
const PAPER = ['#f7f8fb', '#121e31'] as const

// Shapes that use the paper colour to cover what lies behind them need the colour of the page
// itself. The last fallback is what a picture saved on its own gets.
const paperFor = (index: 0 | 1): string =>
  `var(--interactive-svg-paper, var(--background-primary, ${PAPER[index]}))`

const colours = (index: 0 | 1): ReadonlyMap<string, string> => {
  const map = new Map<string, string>()
  for (const pair of PALETTE) for (const source of pair) map.set(source, pair[index])
  for (const source of PAPER) map.set(source, paperFor(index))
  return map
}
const LIGHT = colours(0)
const DARK = colours(1)

const GEOMETRY = new Set([
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'width',
  'height',
  'points',
  'd',
  'transform',
])

/** An attribute value taken apart: text[0] num[0] text[1] num[1] … text[n]. */
interface Numbers {
  text: string[]
  num: number[]
  /** What is compared to find jumps: `num`, with relative path coordinates made absolute. */
  at: number[]
}

/** One changing attribute between two settings; numbers that stay the same are part of `text`. */
interface Tween {
  name: string
  text: string[]
  from: number[]
  by: number[]
}

interface Node {
  el: SVGElement
  tag: string
  /** The nearest setting's shape id and its currently interpolated attributes. */
  shape: number
  moving?: Tween[]
  /** Attributes as they are in the document, so that only differences are written. */
  live: Record<string, string>
  text: Text | null
  children: Node[]
}

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
const PATH_NUMBER = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y
const PATH_FLAG = /[\s,]*([01])/y
const PATH_COMMAND = /[\s,]*([MmZzLlHhVvCcSsQqTtAa])/y
const PATH_ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
/** Scaling and skewing hide how far a shape moves, so they change at once. */
const MOVING_TRANSFORM = /^\s*(?:(?:translate|rotate)\s*\([^()]*\)[\s,]*)+$/

function parseList(value: string): Numbers {
  const text: string[] = []
  const num: number[] = []
  let end = 0
  NUMBER.lastIndex = 0
  for (let match; (match = NUMBER.exec(value));) {
    // Never empty between two numbers: "5-3" must not become "52" when -3 turns into 2.
    const gap = value.slice(end, match.index).replace(/[\s,]+/g, ' ')
    text.push(gap || (num.length ? ' ' : ''))
    num.push(Number(match[0]))
    end = match.index + match[0].length
  }
  text.push(value.slice(end).trimEnd())
  return { text, num, at: num }
}

function parsePath(value: string): Numbers | null {
  const text: string[] = []
  const num: number[] = []
  const at: number[] = []
  let pos = 0
  let pending = ''
  let x = 0,
    y = 0,
    startX = 0,
    startY = 0
  const read = (pattern: RegExp): string | null => {
    pattern.lastIndex = pos
    const match = pattern.exec(value)
    if (!match) return null
    pos = pattern.lastIndex
    return match[1]!
  }
  while (value.slice(pos).trim()) {
    const letter = read(PATH_COMMAND)
    if (!letter) return null
    pending += letter
    const command = letter.toUpperCase()
    const relative = letter !== command
    const arity = PATH_ARITY[command]!
    if (!arity) {
      x = startX
      y = startY
      continue
    }
    for (let group = 0; ; group++) {
      const baseX = relative ? x : 0
      const baseY = relative ? y : 0
      let ended = false
      for (let i = 0; i < arity; i++) {
        if (command === 'A' && (i === 3 || i === 4)) {
          // Arc flags choose one of four arcs. They are part of the form, not numbers.
          const flag = read(PATH_FLAG)
          if (!flag) return null
          pending += ` ${flag} `
          continue
        }
        const token = read(PATH_NUMBER)
        if (token === null) {
          if (i || !group) return null
          ended = true
          break
        }
        const n = Number(token)
        text.push(pending || ' ')
        pending = ''
        num.push(n)
        if (command === 'A' && i < 3) at.push(n)
        else if (command === 'V' || (command !== 'H' && (command === 'A' ? i === 6 : i % 2))) {
          at.push(baseY + n)
          if (i === arity - 1) y = baseY + n
        } else {
          at.push(baseX + n)
          if (i >= arity - 2) x = baseX + n
        }
      }
      if (ended) break
      if (command === 'M' && !group) {
        startX = x
        startY = y
      }
    }
  }
  text.push(pending)
  return { text, num, at }
}

function parse(name: string, value: string): Numbers | null {
  if (name === 'd') return parsePath(value)
  if (name === 'transform' && !MOVING_TRANSFORM.test(value)) return null
  return parseList(value)
}

/** How a shape gets from one setting to the next, or nothing where it has to change at once. */
function tweensBetween(a: Shape, b: Shape): Tween[] | null {
  const tweens: Tween[] = []
  // Only inspect geometry present on this shape. Most elements have two
  // changing coordinates and no path or transform at all.
  for (const name in b.attrs) {
    if (GEOMETRY.has(name) && a.attrs[name] === undefined) return null
  }
  for (const name in a.attrs) {
    if (!GEOMETRY.has(name)) continue
    const from = a.attrs[name]
    const to = b.attrs[name]
    if (from === to) continue
    if (from === undefined || to === undefined) return null
    // Most movement is a single coordinate. Avoid tokenizing both endpoints.
    const x = Number(from)
    const y = Number(to)
    if (Number.isFinite(x) && Number.isFinite(y)) {
      if (Math.abs(x - y) > JUMP) return null
      if (x !== y) tweens.push({ name, text: ['', ''], from: [x], by: [y - x] })
      continue
    }
    const p = parse(name, from)
    const q = parse(name, to)
    if (!p || !q || p.num.length !== q.num.length) return null
    if (p.text.some((part, i) => part !== q.text[i])) return null
    if (p.at.some((n, i) => !(Math.abs(n - q.at[i]!) <= JUMP))) return null
    const tween: Tween = { name, text: [], from: [], by: [] }
    let still = ''
    p.num.forEach((n, i) => {
      still += p.text[i]
      if (n === q.num[i]) {
        still += n
        return
      }
      tween.text.push(still)
      tween.from.push(n)
      tween.by.push(q.num[i]! - n)
      still = ''
    })
    tween.text.push(still + p.text[p.num.length])
    if (tween.from.length) tweens.push(tween)
  }
  return tweens.length ? tweens : null
}

function valueAt(tween: Tween, t: number): string {
  let value = tween.text[0]!
  for (let i = 0; i < tween.from.length; i++) {
    value += Math.round((tween.from[i]! + tween.by[i]! * t) * 100) / 100 + tween.text[i + 1]!
  }
  return value
}

/** Draws a diagram into one SVG that stays the same element and is only ever changed in place. */
export class Renderer {
  private readonly doc: Document
  private readonly root: Node
  private readonly read: (id: number) => Shape
  /** The live elements, in the order of the shapes of the setting `near`. */
  private nodes: Node[] = []
  private near = -1
  private position = NaN
  private dark = false
  /** The way from setting `segment` to the next, by shape number. Empty if they differ in form. */
  private segment = -1
  private tweens = new Map<number, Tween[]>()
  private shifted?: Map<number, Tween[]>

  constructor(
    host: HTMLElement,
    private readonly diagram: Diagram,
  ) {
    this.doc = host.ownerDocument
    this.read = shapeReader(diagram.shapes)
    this.root = this.create('svg')
    host.append(this.root.el)
  }

  get svg(): SVGSVGElement {
    return this.root.el as SVGSVGElement
  }

  /** Shows a setting, or for a fractional position the drawing on the way to the next one. */
  draw(position: number, dark: boolean): void {
    const last = this.diagram.frames.length - 1
    if (last < 0 || Number.isNaN(position)) return
    position = Math.max(0, Math.min(last, position))
    if (position === this.position && dark === this.dark) return

    const near = Math.round(position)
    const from = Math.floor(position)
    const t = position - from
    const themed = dark !== this.dark
    const resting = t === 0
    const crossed = near !== this.near
    const entered = !resting && from !== this.segment
    this.position = position
    this.dark = dark

    if (crossed && (this.near < 0 || !this.sameForm(this.near, near))) this.reshape(near)
    this.near = near
    if (entered) this.enter(from)
    const active = near !== from && this.shifted ? this.shifted : this.tweens

    if (resting || crossed || entered || themed) {
      const frame = this.diagram.frames[near]!
      for (let i = 0; i < frame.length; i++) {
        const node = this.nodes[i]!
        const id = frame[i]!
        const moving = resting ? undefined : active.get(i)
        if (node.shape !== id || themed) {
          this.apply(node, this.read(id), moving)
          node.shape = id
        } else if (node.moving) {
          // A segment boundary often changes only the interpolation endpoints.
          // Restore just those attributes that stopped moving at the boundary.
          for (const old of node.moving) {
            if (!moving?.some((next) => next.name === old.name)) {
              this.set(node, old.name, this.read(id).attrs[old.name])
            }
          }
        }
        node.moving = moving
      }
    }
    if (resting) {
      // A settled player can spend minutes sitting on this setting. Drop the
      // previous segment's path data and shifted indices until motion resumes.
      this.segment = -1
      this.tweens.clear()
      this.shifted = undefined
      return
    }
    for (const [i, tweens] of active) {
      const node = this.nodes[i]!
      node.moving = tweens
      for (const tween of tweens) this.set(node, tween.name, valueAt(tween, t))
    }
  }

  private shape(frame: number, i: number): Shape {
    return this.read(this.diagram.frames[frame]![i]!)
  }

  private sameForm(a: number, b: number): boolean {
    const A = this.diagram.frames[a]!
    const B = this.diagram.frames[b]!
    if (A.length !== B.length) return false
    for (let i = 0; i < A.length; i++) {
      if (A[i] === B[i]) continue
      const shapes = this.diagram.shapes
      if (!Array.isArray(shapes)) {
        const { layouts, data, offsets } = shapes
        const p = layouts[data[offsets[A[i]]]]
        const q = layouts[data[offsets[B[i]]]]
        if (p !== q && (p.tag !== q.tag || p.parent !== q.parent)) return false
        continue
      }
      const p = shapes[A[i]]
      const q = shapes[B[i]]
      if (p.tag !== q.tag || p.parent !== q.parent) return false
    }
    return true
  }

  private enter(from: number): void {
    this.segment = from
    this.tweens.clear()
    this.shifted = undefined
    if (!this.sameForm(from, from + 1)) {
      this.matchEdges(from)
      return
    }
    const A = this.diagram.frames[from]!
    const B = this.diagram.frames[from + 1]!
    // The root is the canvas; it does not move.
    for (let i = 1; i < A.length; i++) {
      if (A[i] === B[i]) continue
      const tweens = tweensBetween(this.shape(from, i), this.shape(from + 1, i))
      if (tweens) this.tweens.set(i, tweens)
    }
  }

  // Optional annotations can shift the indices of otherwise identical elements.
  // Match painted siblings from each edge only. Never match across a group or
  // extrapolate through the unmatched middle of a drawing.
  private matchEdges(from: number) {
    const a = this.diagram.frames[from]
    const b = this.diagram.frames[from + 1]
    const shapes = this.diagram.shapes
    for (const frame of [a, b]) {
      for (let i = 1; i < frame.length; i++) {
        const id = frame[i]
        const parent = Array.isArray(shapes)
          ? shapes[id].parent
          : shapes.layouts[shapes.data[shapes.offsets[id]]].parent
        if (parent !== 0) return
      }
    }
    const shifted = (this.shifted = new Map<number, Tween[]>())
    const pair = (i: number, j: number) => {
      if (a[i] === b[j]) return true
      const x = this.read(a[i])
      const y = this.read(b[j])
      if (x.tag !== y.tag || x.attrs.fill !== y.attrs.fill || x.attrs.stroke !== y.attrs.stroke) return false
      const motion = tweensBetween(x, y)
      if (motion) {
        this.tweens.set(i, motion)
        shifted.set(j, motion)
      }
      return true
    }
    let head = 1
    while (head < a.length && head < b.length && pair(head, head)) head++
    for (let i = a.length - 1, j = b.length - 1; i >= head && j >= head; i--, j--) {
      if (!pair(i, j)) break
    }
  }

  /** Fits the tree to a setting of another form, keeping every element it can. */
  private reshape(index: number): void {
    const frame = this.diagram.frames[index]!
    const wanted: number[][] = new Array(frame.length)
    for (let i = 1; i < frame.length; i++) (wanted[this.shape(index, i).parent] ??= []).push(i)

    const nodes: Node[] = new Array(frame.length)
    nodes[0] = this.root
    // Parents come before their children, so each node is in place before it is visited.
    for (let i = 0; i < frame.length; i++) {
      const node = nodes[i]!
      const old = node.children
      if (!old.length && !wanted[i]) continue
      const want = wanted[i] ?? []
      const tag = (k: number): string => this.shape(index, want[k]!).tag
      const most = Math.min(old.length, want.length)
      let head = 0
      while (head < most && old[head]!.tag === tag(head)) head++
      let tail = 0
      while (tail < most - head && old[old.length - 1 - tail]!.tag === tag(want.length - 1 - tail)) tail++

      const kept = old.slice(old.length - tail)
      const before = kept[0]?.el ?? null
      for (const gone of old.slice(head, old.length - tail)) gone.el.remove()
      const added: Node[] = []
      for (let k = head; k < want.length - tail; k++) {
        const child = this.create(tag(k))
        node.el.insertBefore(child.el, before)
        added.push(child)
      }
      node.children = [...old.slice(0, head), ...added, ...kept]
      want.forEach((k, n) => (nodes[k] = node.children[n]!))
    }
    this.nodes = nodes
  }

  private create(tag: string): Node {
    const el = this.doc.createElementNS(SVG_NS, tag) as SVGElement
    return { el, tag, shape: -1, live: {}, text: null, children: [] }
  }

  /** Makes an element show a shape, apart from the attributes that are on their way. */
  private apply(node: Node, shape: Shape, moving?: Tween[]): void {
    for (const name in node.live) {
      if (shape.attrs[name] === undefined) {
        node.el.removeAttribute(name)
        delete node.live[name]
      }
    }
    for (const name in shape.attrs) {
      // The namespace belongs to the element already; as an attribute it would be saved twice.
      if (name === 'xmlns' || moving?.some((tween) => tween.name === name)) continue
      const value = shape.attrs[name]!
      this.set(node, name, name === 'fill' || name === 'stroke' ? this.colour(shape, name, value) : value)
    }
    if (shape.text) {
      if (!node.text) {
        node.text = this.doc.createTextNode(shape.text)
        node.el.insertBefore(node.text, node.el.firstChild)
      } else if (node.text.data !== shape.text) node.text.data = shape.text
    } else if (node.text) {
      node.text.remove()
      node.text = null
    }
  }

  private set(node: Node, name: string, value: string): void {
    if (node.live[name] === value) return
    node.live[name] = value
    node.el.setAttribute(name, value)
  }

  private colour(shape: Shape, name: string, value: string): string {
    const source = value.trim().toLowerCase()
    if (name === 'fill' && (source === PAPER[0] || source === PAPER[1]) && this.isBackground(shape))
      return 'none'
    return (this.dark ? DARK : LIGHT).get(source) ?? value
  }

  /** The sheet the drawing lies on: a rectangle over the whole canvas. */
  private isBackground({ tag, parent, attrs }: Shape): boolean {
    if (tag !== 'rect' || parent !== 0 || attrs.transform) return false
    const box = this.shape(this.near, 0)
      .attrs.viewBox?.trim()
      .split(/[\s,]+/)
      .map(Number)
    const [left = 0, top = 0, width = this.diagram.width, height = this.diagram.height] = box ?? []
    const x = Number(attrs.x ?? 0)
    const y = Number(attrs.y ?? 0)
    const covers = (start: number, size: string | undefined, from: number, length: number): boolean =>
      size === '100%' ? start === from : start <= from && start + Number(size) >= from + length
    return covers(x, attrs.width, left, width) && covers(y, attrs.height, top, height)
  }
}
