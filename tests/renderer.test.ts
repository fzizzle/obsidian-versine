import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Window } from 'happy-dom'
import { Renderer } from '../src/renderer'
import type { Diagram, Shape } from '../src/types'

type Draft = [tag: string, attrs: Record<string, string | number>, text?: string, parent?: number]

/** Builds a diagram the way the compiler does: equal shapes are stored once. */
function diagram(...settings: Draft[][]): Diagram {
  const shapes: Shape[] = []
  const known = new Map<string, number>()
  const root: Draft = ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 200 100' }, undefined, -1]
  const frames = settings.map((drafts) =>
    Uint32Array.from([root, ...drafts], ([tag, attrs, text, parent = 0]) => {
      const values = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, String(v)]))
      const shape: Shape = { tag, attrs: values, parent, ...(text === undefined ? {} : { text }) }
      const key = JSON.stringify(shape)
      if (!known.has(key)) known.set(key, shapes.push(shape) - 1)
      return known.get(key)!
    }),
  )
  return {
    label: 'a',
    values: settings.map((_, i) => i),
    unit: '',
    start: 0,
    width: 200,
    height: 100,
    shapes,
    frames,
  }
}

function setup(d: Diagram) {
  const document = new Window().document as unknown as Document
  const host = document.createElement('div')
  const renderer = new Renderer(host, d)
  const all = (tag: string) => [...renderer.svg.querySelectorAll(tag)]
  const get = (tag: string, name: string) => all(tag)[0]!.getAttribute(name)
  return { renderer, host, all, get }
}

/** Counts attribute writes from now on. */
function countWrites(svg: SVGSVGElement): () => number {
  let writes = 0
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    const set = el.setAttribute.bind(el)
    el.setAttribute = (name: string, value: string) => {
      writes++
      set(name, value)
    }
  }
  return () => writes
}

test('draws a setting exactly, with nesting and plain text', () => {
  const { renderer, host, all, get } = setup(
    diagram([
      ['g', { opacity: '0.50' }],
      ['text', { x: '1.0' }, 'a < b & ', 1],
      ['tspan', { dy: 3 }, 'c', 2],
      ['circle', { r: 2 }],
    ]),
  )
  renderer.draw(0, false)
  assert.equal(host.children.length, 1)
  assert.equal(renderer.svg.namespaceURI, 'http://www.w3.org/2000/svg')
  assert.equal(renderer.svg.hasAttribute('xmlns'), false)
  assert.equal(get('text', 'x'), '1.0')
  assert.equal(all('text')[0]!.parentNode, all('g')[0])
  assert.equal(all('text')[0]!.textContent, 'a < b & c')
  assert.equal(all('circle')[0]!.parentNode, renderer.svg)
})

test('glides between settings while labels belong to the nearest one', () => {
  const { renderer, all, get } = setup(
    diagram(
      [
        ['circle', { cx: '10.0', r: 5 }],
        ['text', { x: 0 }, '0 kN'],
      ],
      [
        ['circle', { cx: 20, r: 5 }],
        ['text', { x: 8 }, '1 kN'],
      ],
    ),
  )
  renderer.draw(0, false)
  const circle = all('circle')[0]
  renderer.draw(0.25, false)
  assert.equal(get('circle', 'cx'), '12.5')
  assert.equal(get('text', 'x'), '2')
  assert.equal(all('text')[0]!.textContent, '0 kN')
  renderer.draw(0.75, false)
  assert.equal(get('circle', 'cx'), '17.5')
  assert.equal(all('text')[0]!.textContent, '1 kN')
  renderer.draw(0, false)
  assert.equal(get('circle', 'cx'), '10.0', 'at rest the value is the one from the source')
  assert.equal(all('circle')[0], circle)
})

test('a jump changes at once, for the whole shape and only for that shape', () => {
  const { renderer, get } = setup(
    diagram(
      [
        ['line', { x1: 0, y1: 0 }],
        ['circle', { cx: 0 }],
      ],
      [
        ['line', { x1: 10, y1: 30 }],
        ['circle', { cx: 24 }],
      ],
    ),
  )
  renderer.draw(0.4, false)
  assert.equal(get('line', 'x1'), '0')
  assert.equal(get('line', 'y1'), '0')
  assert.equal(get('circle', 'cx'), '9.6')
  renderer.draw(0.6, false)
  assert.equal(get('line', 'x1'), '10')
  assert.equal(get('line', 'y1'), '30')
})

test('paths and points glide only when their form is the same', () => {
  const at = (d1: string, d2: string, name = 'd', tag = 'path') => {
    const { renderer, get } = setup(diagram([[tag, { [name]: d1 }]], [[tag, { [name]: d2 }]]))
    renderer.draw(0.5, false)
    return get(tag, name)
  }
  assert.equal(at('M0 0L10 10', 'M4,0 L10,20'), 'M2 0L10 15')
  assert.equal(at('M5-3', 'M5 7'), 'M5 2', 'numbers never run together')
  assert.equal(at('M0 0L1 1', 'M0 0H1'), 'M0 0H1', 'another command')
  assert.equal(at('M0 0L1 1', 'M0 0L1 1L2 2'), 'M0 0L1 1L2 2', 'another length')
  assert.equal(at('M0 0A9 9 0 0 1 8 8', 'M0 0A9 9 0 1 1 8 6'), 'M0 0A9 9 0 1 1 8 6', 'another arc')
  assert.match(at('M0 0a9 9 0 018 8', 'M0 0a9 9 0 0 1 8 6')!, /^M0 0a9 9 0 0 +1 8 7$/)
  assert.equal(at('M0 0l20 0l20 0', 'M0 0l0 0l0 0'), 'M0 0l0 0l0 0', 'small relative steps that add up')
  assert.equal(at('M0 0L oops', 'M1 0L oops'), 'M1 0L oops', 'unreadable paths are left alone')
  assert.equal(at('0,0 10,10', '0,4 10,20', 'points', 'polygon'), '0 2 10 15')
  assert.equal(
    at('translate(2,4) rotate(10)', 'translate(4,4) rotate(20)', 'transform', 'g'),
    'translate(3 4) rotate(15)',
  )
  assert.equal(at('scale(1)', 'scale(2)', 'transform', 'g'), 'scale(2)')
})

test('settings of another form change at once and keep the elements they share', () => {
  const { renderer, all, get } = setup(
    diagram(
      [
        ['rect', { x: 0 }],
        ['circle', { cx: 0 }],
        ['text', {}, 'a'],
      ],
      [
        ['rect', { x: 10 }],
        ['g', {}],
        ['line', { x1: 1 }, undefined, 2],
        ['circle', { cx: 10 }],
        ['text', { x: 1 }, 'b'],
      ],
    ),
  )
  renderer.draw(0, false)
  const kept = [renderer.svg, all('rect')[0], all('circle')[0], all('text')[0]]
  renderer.draw(0.4, false)
  assert.equal(get('rect', 'x'), '0')
  assert.equal(all('line').length, 0)
  renderer.draw(0.6, false)
  assert.equal(get('rect', 'x'), '10')
  assert.deepEqual(
    [...renderer.svg.children].map((e) => e.tagName),
    ['rect', 'g', 'circle', 'text'],
  )
  assert.equal(all('line')[0]!.parentNode, all('g')[0])
  renderer.draw(0, false)
  assert.deepEqual(
    [...renderer.svg.children].map((e) => e.tagName),
    ['rect', 'circle', 'text'],
  )
  assert.ok([renderer.svg, all('rect')[0], all('circle')[0], all('text')[0]].every((e, i) => e === kept[i]))
  assert.equal(all('text')[0]!.hasAttribute('x'), false, 'attributes that are gone are removed')
  assert.equal(all('text')[0]!.textContent, 'a')
})

test('colours follow the theme from a light or a dark source', () => {
  for (const [paper, ink] of [
    ['#F7F8FB', '#1e304b'],
    ['#121e31', '#eef5ff'],
  ]) {
    const { renderer, all, get } = setup(
      diagram([
        ['rect', { x: 0, y: 0, width: 200, height: 100, fill: paper! }],
        ['circle', { fill: paper!, stroke: ink! }],
        ['line', { stroke: '#123456', fill: 'none' }],
      ]),
    )
    renderer.draw(0, false)
    assert.equal(get('rect', 'fill'), 'none', 'the sheet is not drawn')
    assert.equal(get('circle', 'stroke'), '#1e304b')
    assert.match(get('circle', 'fill')!, /^var\(.*#f7f8fb\)\)$/, 'paper that covers something stays')
    const circle = all('circle')[0]
    renderer.draw(0, true)
    assert.equal(get('circle', 'stroke'), '#eef5ff')
    assert.match(get('circle', 'fill')!, /^var\(.*#121e31\)\)$/)
    assert.equal(get('line', 'stroke'), '#123456', 'other colours are kept')
    assert.equal(all('circle')[0], circle)
  }
})

test('a change of theme on the way keeps the place', () => {
  const { renderer, get } = setup(
    diagram([['line', { x1: 0, stroke: '#1e304b' }]], [['line', { x1: 10, stroke: '#1e304b' }]]),
  )
  renderer.draw(0.3, false)
  renderer.draw(0.3, true)
  assert.equal(get('line', 'x1'), '3')
  assert.equal(get('line', 'stroke'), '#eef5ff')
})

test('writes only what changes', () => {
  const still: Draft = ['rect', { x: 1, y: 2, width: 3, height: 4, fill: '#1e304b' }]
  const { renderer } = setup(
    diagram(
      [still, ['circle', { cx: 0, cy: 5, r: 3 }]],
      [still, ['circle', { cx: 10, cy: 5, r: 3 }]],
      [still, ['circle', { cx: 20, cy: 5, r: 3 }]],
    ),
  )
  renderer.draw(0, false)
  const writes = countWrites(renderer.svg)
  renderer.draw(0, false)
  assert.equal(writes(), 0)
  for (const position of [0.2, 0.6, 1, 1.4]) renderer.draw(position, false)
  assert.equal(writes(), 4)
})

test('positions outside the diagram rest at its ends', () => {
  const { renderer, get } = setup(diagram([['circle', { r: 1 }]], [['circle', { r: 2 }]]))
  renderer.draw(-3, false)
  assert.equal(get('circle', 'r'), '1')
  renderer.draw(9, false)
  assert.equal(get('circle', 'r'), '2')
  renderer.draw(NaN, false)
  assert.equal(get('circle', 'r'), '2')
})

test('crossing and reversing through a stationary segment restores only the geometry that stopped', () => {
  const { renderer, get } = setup(
    diagram(
      [['circle', { cx: 0, cy: 5, r: 2 }]],
      [['circle', { cx: 10, cy: 5, r: 2 }]],
      [['circle', { cx: 10, cy: 15, r: 2 }]],
    ),
  )
  for (const [at, x, y] of [
    [0.9, 9, 5],
    [1.2, 10, 7],
    [1, 10, 5],
    [1.3, 10, 8],
    [0.8, 8, 5],
    [0, 0, 5],
  ]) {
    renderer.draw(at, false)
    assert.equal(get('circle', 'cx'), String(x))
    assert.equal(get('circle', 'cy'), String(y))
  }
})

test('inserting an annotation keeps both moving edges continuous and reuses their nodes', () => {
  const { renderer, all, get } = setup(
    diagram(
      [
        ['line', { x1: 1 }],
        ['circle', { cx: 6 }],
      ],
      [
        ['line', { x1: 9 }],
        ['text', {}, 'zero'],
        ['circle', { cx: 14 }],
      ],
    ),
  )
  renderer.draw(0, false)
  const point = all('circle')[0]
  for (const pos of [0.25, 0.5, 0.75, 1, 0.6, 0.1, 0]) {
    renderer.draw(pos, false)
    assert.equal(get('line', 'x1'), String(1 + 8 * pos))
    assert.equal(get('circle', 'cx'), String(6 + 8 * pos))
    assert.equal(all('circle')[0], point)
    assert.equal(all('text').length, Number(pos >= 0.5))
  }
})
