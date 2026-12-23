import type { Diagram, Shape } from './types'

type Words = Uint16Array | Uint32Array
interface Layout {
  tag: string
  parent: number
  names: string[]
}

interface Packed {
  strings: string[]
  layouts: Layout[]
  offsets: Words
  data: Words
}
export type Drawing = Omit<Diagram, 'shapes' | 'frames'> & { shapes: Packed | Shape[]; frames: Words[] }

// Share the attribute names, nesting and element type across shapes. A record
// contains just the layout index, text index and one index per attribute value.
export function pack(diagram: Diagram) {
  const strings: string[] = []
  const ids = new Map<string, number>()
  function intern(value: string) {
    let n = ids.get(value)
    if (n === undefined) {
      n = strings.length
      ids.set(value, n)
      strings.push(value)
    }
    return n
  }
  intern('')
  const layouts: Layout[] = []
  const layoutIds = new Map<string, number>()
  const starts = new Uint32Array(diagram.shapes.length)
  const words: number[] = []
  diagram.shapes.forEach((shape, i) => {
    const names = Object.keys(shape.attrs)
    const key = shape.tag + ':' + shape.parent + ':' + names.join(',')
    let layout = layoutIds.get(key)
    if (layout === undefined) {
      layout = layouts.length
      layoutIds.set(key, layout)
      layouts.push({ tag: shape.tag, parent: shape.parent, names })
    }
    starts[i] = words.length
    words.push(layout, intern(shape.text ?? ''))
    for (const name of names) words.push(intern(shape.attrs[name]))
  })
  // Each index space has its own bound. Never truncate a large drawing.
  const offsets = words.length <= 65536 ? new Uint16Array(starts) : starts
  const data =
    Math.max(strings.length, layouts.length) <= 65536 ? new Uint16Array(words) : new Uint32Array(words)
  const frames =
    diagram.shapes.length <= 65536 ? diagram.frames.map((f) => new Uint16Array(f)) : diagram.frames
  return { ...diagram, frames, shapes: { strings, layouts, offsets, data } }
}

// Keep a small moving window of decoded shapes. Use a ring for eviction so
// crossing a setting does not allocate a new Map iterator for every new shape.
export function shapeReader(shapes: Drawing['shapes']) {
  if (Array.isArray(shapes)) return (id: number) => shapes[id]
  const { offsets, strings, data, layouts } = shapes
  const cache = new Map<number, Shape>()
  const ring = new Uint32Array(96)
  let next = 0
  return (id: number) => {
    let shape = cache.get(id)
    if (shape) return shape
    let at = offsets[id]
    const { tag, parent, names } = layouts[data[at++]]
    const text = strings[data[at++]]
    const attrs: Record<string, string> = {}
    for (const name of names) attrs[name] = strings[data[at++]]
    shape = text ? { tag, parent, text, attrs } : { tag, parent, attrs }
    if (cache.size === ring.length) cache.delete(ring[next])
    ring[next] = id
    next = (next + 1) % ring.length
    cache.set(id, shape)
    return shape
  }
}
