import type { Diagram, Shape } from './types'

// Reads the settings of a diagram page into shapes. Needs no DOM and runs nothing from the page.
// The SVG reader is small and strict on purpose: what is not listed here is refused, and a tag
// that was seen before is recognised by its text, because most of a drawing repeats.

const MAX_TEXT = 4 * 1024 * 1024
const MAX_SETTINGS = 200
const MAX_SHAPES = 2000
const MAX_NUMBERS = 20_000
const MAX_DEPTH = 64
const MAX_LABEL = 200
const MAX_NUMBER = 1e6
const SVG_NS = 'http://www.w3.org/2000/svg'

function fail(message: string): never {
  throw new Error(message)
}

const quote = (text: string) => JSON.stringify(text.length > 40 ? text.slice(0, 40) + '…' : text)

// ---- Attribute values. A check returns how many numbers the value holds, or -1 to refuse it.

type Check = (value: string) => number

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
const SEPARATOR = /[ \t\r\n]*(?:,[ \t\r\n]*)?/y
const SPACE = /[ \t\r\n]*/y

function skip(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at
  return pattern.test(text) ? pattern.lastIndex : -1
}

/** The end of the number at `at`, or -1. */
function numberEnd(text: string, at: number): number {
  const end = skip(NUMBER, text, at)
  return end >= 0 && Math.abs(Number(text.slice(at, end))) <= MAX_NUMBER ? end : -1
}

/** Counts the numbers of a list that fills `text` from `from` up to `to`. */
function countList(text: string, from = 0, to = text.length): number {
  let at = skip(SPACE, text, from)
  let count = 0
  while (at < to) {
    at = numberEnd(text, at)
    if (at < 0 || at > to) return -1
    count++
    if (at === to) break
    const next = skip(SEPARATOR, text, at)
    // A comma has to be followed by another number.
    if (next >= to && text.slice(at, to).includes(',')) return -1
    at = next
  }
  return count
}

const number: Check = (value) => (numberEnd(value, 0) === value.length ? 1 : -1)
const size: Check = (value) => (Number(value) >= 0 ? number(value) : -1)
const list: Check = (value) => countList(value) || -1
const pairs: Check = (value) => {
  const count = countList(value)
  return count % 2 ? -1 : count
}
const viewBox: Check = (value) => (countList(value) === 4 ? 4 : -1)
const dashes: Check = (value) => (value === 'none' ? 0 : value.includes('-') ? -1 : list(value))
const oneOf =
  (...words: string[]): Check =>
  (value) =>
    words.includes(value) ? 0 : -1
const matching =
  (pattern: RegExp, limit: number): Check =>
  (value) =>
    value.length <= limit && pattern.test(value) ? 0 : -1

// Names, #rgb and rgb()/hsl() with plain numbers. No url(), var() or anything else that refers.
const colour = matching(
  /^(?:[a-zA-Z]+|#(?:[\da-fA-F]{3,4}|[\da-fA-F]{6}|[\da-fA-F]{8})|(?:rgb|hsl)a?\([\d.%, /]+\))$/,
  64,
)

const TRANSFORM = /(matrix|translate|scale|rotate|skewX|skewY)[ \t\r\n]*\(/y
const TRANSFORM_COUNTS: Record<string, number[]> = {
  matrix: [6],
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewX: [1],
  skewY: [1],
}
const transform: Check = (value) => {
  let at = skip(SPACE, value, 0)
  let total = 0
  while (at < value.length) {
    TRANSFORM.lastIndex = at
    const name = TRANSFORM.exec(value)?.[1]
    if (!name) return -1
    const close = value.indexOf(')', TRANSFORM.lastIndex)
    if (close < 0) return -1
    const count = countList(value, TRANSFORM.lastIndex, close)
    if (!TRANSFORM_COUNTS[name].includes(count)) return -1
    total += count
    at = skip(SEPARATOR, value, close + 1)
  }
  return total
}

const PATH_COUNTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
const path: Check = (value) => {
  let at = skip(SPACE, value, 0)
  let total = 0
  let first = true
  while (at < value.length) {
    const command = value[at].toUpperCase()
    const count = PATH_COUNTS[command]
    if (count === undefined || (first && command !== 'M')) return -1
    first = false
    at = skip(SPACE, value, at + 1)
    if (count === 0) continue
    let read = 0
    while (at < value.length && !/[a-zA-Z]/.test(value[at])) {
      // The two flags of an arc are single digits that may touch what follows.
      const flag = command === 'A' && (read % 7 === 3 || read % 7 === 4)
      if (flag) {
        if (value[at] !== '0' && value[at] !== '1') return -1
        at++
      } else {
        at = numberEnd(value, at)
        if (at < 0) return -1
      }
      read++
      at = skip(SEPARATOR, value, at)
    }
    if (read === 0 || read % count) return -1
    total += read
  }
  return total
}

// ---- What may be drawn.

const ANYWHERE: Record<string, Check> = {
  fill: colour,
  stroke: colour,
  color: colour,
  opacity: size,
  'fill-opacity': size,
  'stroke-opacity': size,
  'fill-rule': oneOf('nonzero', 'evenodd'),
  'stroke-width': size,
  'stroke-dasharray': dashes,
  'stroke-dashoffset': number,
  'stroke-linecap': oneOf('butt', 'round', 'square'),
  'stroke-linejoin': oneOf('miter', 'round', 'bevel'),
  'stroke-miterlimit': size,
  transform,
  'text-anchor': oneOf('start', 'middle', 'end'),
  'dominant-baseline': oneOf('auto', 'middle', 'central', 'hanging', 'alphabetic', 'mathematical'),
  'font-family': matching(/^[\p{L}\d ,'"_-]+$/u, 300),
  'font-size': size,
  'font-weight': matching(/^(?:normal|bold|bolder|lighter|[1-9]\d{0,2}|1000)$/, 8),
  'font-style': oneOf('normal', 'italic', 'oblique'),
}
const TEXT_PLACE = { x: list, y: list, dx: list, dy: list }

/** For each tag its own attributes, and what may stand inside it. */
const TAGS = new Map<string, { attrs: Map<string, Check>; inside: 'shapes' | 'words' | 'text' | 'names' }>()
const allow = (tag: string, inside: 'shapes' | 'words' | 'text' | 'names', own: Record<string, Check> = {}) =>
  TAGS.set(tag, { attrs: new Map(Object.entries(inside === 'text' ? own : { ...ANYWHERE, ...own })), inside })
allow('svg', 'shapes', { viewBox, width: size, height: size, role: oneOf('img') })
allow('g', 'shapes')
allow('title', 'text')
allow('desc', 'text')
allow('rect', 'names', { x: number, y: number, width: size, height: size, rx: size, ry: size })
allow('circle', 'names', { cx: number, cy: number, r: size })
allow('ellipse', 'names', { cx: number, cy: number, rx: size, ry: size })
allow('line', 'names', { x1: number, y1: number, x2: number, y2: number })
allow('polyline', 'names', { points: pairs })
allow('polygon', 'names', { points: pairs })
allow('path', 'names', { d: path })
allow('text', 'words', TEXT_PLACE)
allow('tspan', 'words', TEXT_PLACE)

function fits(tag: string, inside: string): boolean {
  if (tag === 'title' || tag === 'desc') return inside !== 'text'
  if (tag === 'tspan') return inside === 'words'
  return tag !== 'svg' && inside === 'shapes'
}

// ---- Markup.

const ENTITY = /&(?:(amp|lt|gt|quot|apos);|#(\d{1,7});|#x([\da-fA-F]{1,6});)?/g
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/

function decode(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(ENTITY, (_, name?: string, decimal?: string, hex?: string) => {
    if (name) return NAMED[name]
    const code = decimal ? parseInt(decimal, 10) : hex ? parseInt(hex, 16) : 0
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))
      fail('The drawing has an unknown character reference')
    const character = String.fromCodePoint(code)
    if (CONTROL.test(character)) fail('The drawing has a control character')
    return character
  })
}

interface Tag {
  id: number
  tag: string
  attrs: Record<string, string>
  numbers: number
  closed: boolean
  xmlns: boolean
}

const NAME = /<([a-z]+)/y
const ATTRIBUTE = /[ \t\r\n]+([a-zA-Z_][\w:.-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y
const TAG_END = /[ \t\r\n]*(\/?)>/y
const PX = /^([+-]?[\d.]+)px$/

/** Turns the SVG texts of one page into shapes that are kept once for all of them. */
class Reader {
  readonly shapes: Shape[] = []
  private readonly shapeIds = new Map<string, number>()
  private readonly tags = new Map<string, Tag>()
  private readonly tagIds = new Map<string, number>()
  private readonly plainSpan = this.identify('tspan', {})

  private identify(tag: string, attrs: Record<string, string>): number {
    const key = tag + JSON.stringify(Object.entries(attrs).sort(([a], [b]) => (a < b ? -1 : 1)))
    let id = this.tagIds.get(key)
    if (id === undefined) this.tagIds.set(key, (id = this.tagIds.size))
    return id
  }

  private readTag(source: string, at: number): { tag: Tag; end: number } {
    const near = source.indexOf('>', at) + 1
    if (!near) fail('The drawing ends inside a tag')
    const text = source.slice(at, near)
    const known = this.tags.get(text)
    if (known) return { tag: known, end: near }

    NAME.lastIndex = at
    const name = NAME.exec(source)?.[1]
    const rule = name === undefined ? undefined : TAGS.get(name)
    if (name === undefined || !rule) fail(`The drawing holds ${quote(text)}, which is not supported`)
    const attrs: Record<string, string> = {}
    const seen = new Set<string>()
    let numbers = 0
    let position = NAME.lastIndex
    for (;;) {
      ATTRIBUTE.lastIndex = position
      const match = ATTRIBUTE.exec(source)
      if (!match) break
      position = ATTRIBUTE.lastIndex
      const key = match[1]
      let value = decode(match[2] ?? match[3])
      if (seen.has(key)) fail(`The drawing gives ${quote(key)} twice in one tag`)
      seen.add(key)
      if (key === 'xmlns') {
        if (value !== SVG_NS) fail('The drawing uses another xmlns than SVG')
        continue
      }
      // Nothing can refer to these, and they must not meet the names of the app.
      if (key === 'id' || key === 'class') continue
      const check = rule.attrs.get(key)
      if (!check) fail(`The drawing uses ${quote(key)} on <${name}>, which is not supported`)
      value = value.trim().replace(PX, '$1')
      const count = check(value)
      if (count < 0) fail(`The drawing has ${key}=${quote(value)}, which is not supported`)
      numbers += count
      attrs[key] = value
    }
    TAG_END.lastIndex = position
    const end = TAG_END.exec(source)
    if (!end) fail(`The drawing has a broken <${name}> tag`)
    const tag: Tag = {
      id: this.identify(name, attrs),
      tag: name,
      attrs,
      numbers,
      closed: end[1] === '/',
      xmlns: seen.has('xmlns'),
    }
    if (TAG_END.lastIndex === near) this.tags.set(text, tag)
    return { tag, end: TAG_END.lastIndex }
  }

  /** Reads one setting: the numbers of its shapes, each before what it contains. */
  read(source: string): { frame: Uint32Array; root: Record<string, string> } {
    if (CONTROL.test(source)) fail('The drawing has a control character')
    const nodes: {
      id: number
      tag: string
      attrs: Record<string, string>
      text: string
      parent: number
      inside: string
      filled: boolean
    }[] = []
    const open: number[] = []
    let numbers = 0
    let at = 0

    const add = (id: number, tag: string, attrs: Record<string, string>, text: string) => {
      if (nodes.length >= MAX_SHAPES) fail(`A setting has more than ${MAX_SHAPES} shapes`)
      nodes.push({
        id,
        tag,
        attrs,
        text,
        parent: open.at(-1) ?? -1,
        inside: TAGS.get(tag)!.inside,
        filled: false,
      })
    }

    while (at < source.length) {
      let next = source.indexOf('<', at)
      if (next < 0) next = source.length
      if (next > at) {
        const parent = nodes[open.at(-1) ?? -1]
        const text = source.slice(at, next)
        if (parent && (parent.inside === 'words' || parent.inside === 'text')) {
          // Text after an inner element becomes a plain tspan, so that the order is kept.
          if (parent.filled) add(this.plainSpan, 'tspan', {}, decode(text))
          else parent.text += decode(text)
        } else if (/[^ \t\r\n]/.test(text)) fail(`The drawing has loose text ${quote(text.trim())}`)
        at = next
        if (at === source.length) break
      }

      if (source.startsWith('<!--', at)) {
        const end = source.indexOf('-->', at + 4)
        if (end < 0) fail('The drawing has an open comment')
        at = end + 3
      } else if (source[at + 1] === '/') {
        const end = source.indexOf('>', at)
        const index = open.pop()
        if (index === undefined || end < 0 || source.slice(at + 2, end).trimEnd() !== nodes[index].tag)
          fail('The drawing has tags that do not match')
        at = end + 1
      } else {
        const { tag, end } = this.readTag(source, at)
        const parent = nodes[open.at(-1) ?? -1]
        if (parent ? !fits(tag.tag, parent.inside) : nodes.length > 0 || tag.tag !== 'svg')
          fail(`The drawing has <${tag.tag}> where it cannot be`)
        if (!parent && !tag.xmlns) fail('The drawing has no xmlns')
        if (parent) parent.filled = true
        numbers += tag.numbers
        if (numbers > MAX_NUMBERS) fail(`A setting has more than ${MAX_NUMBERS} numbers`)
        add(tag.id, tag.tag, tag.attrs, '')
        if (!tag.closed) open.push(nodes.length - 1)
        if (open.length > MAX_DEPTH) fail('The drawing is nested too deep')
        at = end
      }
    }
    if (!nodes.length || open.length) fail('The drawing is not complete')

    const frame = new Uint32Array(nodes.length)
    nodes.forEach(({ id, tag, attrs, text, parent }, index) => {
      const key = `${id} ${parent} ${text}`
      let shape = this.shapeIds.get(key)
      if (shape === undefined) {
        shape = this.shapes.length
        this.shapeIds.set(key, shape)
        this.shapes.push(text ? { tag, attrs, text, parent } : { tag, attrs, parent })
      }
      frame[index] = shape
    })
    return { frame, root: nodes[0].attrs }
  }
}

// ---- The page around the drawings.

const attribute = (tag: string, name: string) =>
  new RegExp(`[\\s"']${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i')
    .exec(tag)
    ?.slice(1)
    .find((v) => v !== undefined)

/** The text of the first <script id="frames" type="application/json">, passing over comments and other raw text. */
function framesOfPage(source: string): string {
  const start = /<!--|<(script|style|textarea|title)(?=[\s/>])/gi
  for (let match; (match = start.exec(source));) {
    if (!match[1]) {
      const end = source.indexOf('-->', start.lastIndex)
      if (end < 0) break
      start.lastIndex = end + 3
      continue
    }
    const from = source.indexOf('>', start.lastIndex) + 1
    if (!from) break
    const close = new RegExp(`</${match[1]}(?=[\\s/>])`, 'gi')
    close.lastIndex = from
    const end = close.exec(source)
    if (!end) break
    const tag = source.slice(match.index, from)
    if (
      match[1].toLowerCase() === 'script' &&
      attribute(tag, 'id') === 'frames' &&
      attribute(tag, 'type')?.toLowerCase() === 'application/json'
    )
      return source.slice(from, end.index)
    start.lastIndex = end.index + 2
  }
  return fail('The page has no settings to show')
}

/** The text of <metadata id="frames"> in an SVG that carries its own settings. */
function framesOfSvg(source: string): string {
  const start = /<!--|<!\[CDATA\[|<metadata(?=[\s/>])/g
  for (let match; (match = start.exec(source));) {
    if (match[0] !== '<metadata') {
      const mark = match[0] === '<!--' ? '-->' : ']]>'
      const end = source.indexOf(mark, start.lastIndex)
      if (end < 0) break
      start.lastIndex = end + 3
      continue
    }
    const from = source.indexOf('>', start.lastIndex) + 1
    if (!from) break
    start.lastIndex = from
    if (attribute(source.slice(match.index, from), 'id') !== 'frames') continue
    const data = /^\s*<!\[CDATA\[/.exec(source.slice(from, from + 100))
    if (data) {
      const end = source.indexOf(']]>', from)
      if (end < 0) break
      return source.slice(from + data[0].length, end)
    }
    const end = source.indexOf('<', from)
    if (end < 0) break
    return decode(source.slice(from, end))
  }
  return fail('The drawing has no settings to show')
}

function isTexts(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

/** One function for each setting that gives its SVG text, so that joined texts are not all kept at once. */
function settingTexts(data: Record<string, unknown>): (() => string)[] {
  let total = 0
  const count = (length: number) => {
    total += length
    if (total > MAX_TEXT) fail('The drawings are too large')
  }
  if (data.svgs !== undefined) {
    const svgs = data.svgs
    if (!isTexts(svgs)) fail('The page has unusable drawings')
    svgs.forEach((svg) => count(svg.length))
    return svgs.map((svg) => () => svg)
  }
  const { parts, frames } = data
  if (!isTexts(parts) || !Array.isArray(frames)) fail('The page has no drawings')
  return frames.map((frame: unknown) => {
    if (!Array.isArray(frame)) fail('The page has unusable drawings')
    for (const index of frame) {
      if (!Number.isInteger(index) || index < 0 || index >= parts.length)
        fail('The page names a missing part')
      count(parts[index].length)
    }
    return () => frame.map((index: number) => parts[index]).join('')
  })
}

const isLabel = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_LABEL

/** Reads a diagram page (HTML, or an SVG with its settings inside). Throws when it cannot be shown. */
export function compile(source: string): Diagram {
  if (source.length > MAX_TEXT) fail('The page is too large')
  const isSvg = /^\ufeff?\s*<(?:\?xml|svg)(?=[\s>])/.test(source)
  const data = JSON.parse(isSvg ? framesOfSvg(source) : framesOfPage(source)) as Record<
    string,
    unknown
  > | null
  if (typeof data !== 'object' || data === null) fail('The page has unusable data')

  const { label, values, unit = '', start } = data
  if (!isLabel(label) || !isLabel(unit)) fail('The page has an unusable label')
  if (!Array.isArray(values) || !values.length) fail('The page has no settings')
  if (values.length > MAX_SETTINGS) fail(`The page has more than ${MAX_SETTINGS} settings`)
  if (!values.every((v) => Number.isFinite(v) || isLabel(v))) fail('The page has an unusable value')
  if (!Number.isInteger(start) || (start as number) < 0 || (start as number) >= values.length)
    fail('The page starts at a missing setting')
  const settings = settingTexts(data)
  if (settings.length !== values.length) fail('The page does not have one drawing for each value')

  const reader = new Reader()
  let canvas: number[] | undefined
  const frames = settings.map((text) => {
    const { frame, root } = reader.read(text())
    const box = root.viewBox
      ?.trim()
      .split(/[\s,]+/)
      .map(Number) ?? [0, 0, Number(root.width), Number(root.height)]
    if (!(box[2] > 0 && box[3] > 0)) fail('The drawing has no canvas')
    if (canvas && box.some((v, i) => v !== canvas![i])) fail('The settings have different canvases')
    canvas = box
    return frame
  })
  return {
    label,
    values,
    unit,
    start: start as number,
    width: canvas![2],
    height: canvas![3],
    shapes: reader.shapes,
    frames,
  }
}
