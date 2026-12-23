import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from '../src/compiler'
import { pack, shapeReader } from '../src/packed'

test('all shapes round trip after transfer, eviction and random access', () => {
  const diagram = compile(readFileSync('fixtures/try/mohr-facet/mohr-facet.html', 'utf8'))
  const packed = structuredClone(pack(diagram))
  const read = shapeReader(packed.shapes)
  for (const frame of packed.frames) for (const id of frame) assert.deepEqual(read(id), diagram.shapes[id])
  assert.deepEqual(read(0), diagram.shapes[0])
})

test('layout packing uses narrow indices and widens independently without overflow', () => {
  const d = compile(readFileSync('fixtures/example/beam.html', 'utf8'))
  const small = pack(d)
  assert.ok(small.shapes.offsets instanceof Uint16Array && small.frames[0] instanceof Uint16Array)
  const shapes = Array.from({ length: 65537 }, (_, i) => ({
    tag: 'text',
    parent: 0,
    text: String(i),
    attrs: { x: String(i) },
  }))
  const large = pack({ ...d, shapes, frames: [new Uint32Array([0, 65536])] })
  assert.equal(large.frames[0][1], 65536)
  assert.ok(large.shapes.offsets instanceof Uint32Array && large.shapes.data instanceof Uint32Array)
  const read = shapeReader(large.shapes)
  assert.deepEqual(read(65536), shapes[65536])
})

import { Renderer } from '../src/renderer'
import { Window } from 'happy-dom'

test('packed movement agrees with fresh SVG trees at every real setting and segment boundary', () => {
  const doc = new Window().document as unknown as Document
  for (const file of [
    'example/beam.html',
    'try/mohr-facet/mohr-facet.html',
    'try/section-stress/section-stress.html',
  ]) {
    const d = compile(readFileSync('fixtures/' + file, 'utf8'))
    const player = new Renderer(doc.createElement('span'), pack(d))
    for (let i = 0; i < d.frames.length; i++) {
      for (const position of [i + 0.8, i + 0.1, i]) {
        const dark = i % 2 === 0
        player.draw(position, dark)
        const fresh = new Renderer(doc.createElement('span'), d)
        fresh.draw(position, dark)
        assert.ok(fresh.svg.isEqualNode(player.svg), file + ' ' + position)
      }
    }
  }
})

test('the point on Mohr’s circle moves across all 60 intervals, even when annotations disappear', () => {
  const doc = new Window().document as unknown as Document
  const d = compile(readFileSync('fixtures/try/mohr-facet/mohr-facet.html', 'utf8'))
  const player = new Renderer(doc.createElement('span'), pack(d))
  function point(at: number) {
    player.draw(at, false)
    const dot = Array.from(player.svg.querySelectorAll('circle')).at(-1)!
    return [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy'))]
  }
  for (let i = 0; i < 60; i++) {
    const a = point(i),
      b = point(i + 1),
      mid = point(i + 0.5)
    for (const k of [0, 1]) assert.ok(Math.abs((a[k] + b[k]) / 2 - mid[k]) < 0.006, 'interval ' + i)
  }
})
