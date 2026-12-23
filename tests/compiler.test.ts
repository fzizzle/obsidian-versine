import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { compile } from '../src/compiler'
import type { Diagram } from '../src/types'

const FIXTURES = 'fixtures/'
const read = (name: string) => readFileSync(FIXTURES + name, 'utf8')

const svg = (body: string, root = 'viewBox="0 0 100 50"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${root}>${body}</svg>`
const page = (data: unknown) =>
  `<!doctype html><html><body><script id="frames" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script>alert(1)</script></body></html>`
const data = (svgs: string[], extra: object = {}) => ({
  label: 'a',
  values: svgs.map((_, i) => i),
  start: 0,
  unit: 'm',
  svgs,
  ...extra,
})
const one = (body: string, root?: string) => compile(page(data([svg(body, root)])))
const frame = (d: Diagram, i = 0) => Array.from(d.frames[i], (id) => d.shapes[id])

const unescape = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const texts = (d: Diagram, i: number) =>
  frame(d, i)
    .filter((s) => s.tag === 'text')
    .map((s) => s.text)

for (const [name, settings, width, height, start] of [
  ['example/beam.html', 81, 680, 440, 24],
  ['try/hollow-tube/hollow-tube.html', 50, 680, 440, 25],
  ['try/mohr-facet/mohr-facet.html', 61, 760, 420, 40],
  ['try/section-stress/section-stress.html', 62, 760, 438, 29],
  ['one-file.svg', 61, 640, 380, 50],
] as const) {
  test(`reads ${name}`, () => {
    const source = read(name)
    const d = compile(source)
    assert.equal(d.values.length, settings)
    assert.equal(d.frames.length, settings)
    assert.deepEqual([d.width, d.height, d.start], [width, height, start])

    // Every element of every setting is there, in the order of the source.
    const json = /id="frames"[^>]*>([\s\S]*?)<\/(?:script|metadata)>/.exec(source)![1]
    const { svgs } = JSON.parse(json) as { svgs: string[] }
    svgs.forEach((text, i) => {
      const tags = [...text.matchAll(/<([a-z]+)/g)].map((m) => m[1])
      assert.deepEqual(
        frame(d, i).map((s) => s.tag),
        tags,
      )
      assert.deepEqual(
        texts(d, i),
        [...text.matchAll(/<text[^>]*>([^<]*)/g)].map((m) => unescape(m[1])),
      )
    })

    const total = d.frames.reduce((n, f) => n + f.length, 0)
    assert.ok(d.shapes.length < total * 0.7, `${d.shapes.length} of ${total} shapes kept`)
    assert.equal(new Set(d.shapes.map((s) => JSON.stringify(s))).size, d.shapes.length)
  })
}

test('reads parts and frames like the joined texts', () => {
  const svgs = [
    svg('<circle cx="1" cy="2" r="3"/><text>a</text>'),
    svg('<circle cx="5" cy="2" r="3"/><text>a</text>'),
  ]
  const parts: string[] = []
  const frames = svgs.map((s) =>
    s.split(/(?=<[^/])/).map((p) => {
      if (!parts.includes(p)) parts.push(p)
      return parts.indexOf(p)
    }),
  )
  const { svgs: _, ...rest } = data(svgs)
  assert.deepEqual(compile(page({ ...rest, parts, frames })), compile(page(data(svgs))))
  for (const bad of [parts.length, -1, 0.5, '0', null])
    assert.throws(() => compile(page({ ...rest, parts, frames: [frames[0], [bad]] })))
})

test('keeps structure, decoded text and equal shapes once', () => {
  const d = compile(
    page(
      data([
        svg(
          '<g transform="translate(1 2)"><text x="1">a &lt; &#946;&#x3b2; &amp;amp;</text></g><rect width="4" height="5"/>',
        ),
        svg(
          '<g transform=\'translate(1 2)\'><text  x=\'1\' >a &lt; ββ &amp;amp;</text></g><rect width="6" height="5"/>',
        ),
      ]),
    ),
  )
  assert.deepEqual(frame(d), [
    { tag: 'svg', attrs: { viewBox: '0 0 100 50' }, parent: -1 },
    { tag: 'g', attrs: { transform: 'translate(1 2)' }, parent: 0 },
    { tag: 'text', attrs: { x: '1' }, text: 'a < ββ &amp;', parent: 1 },
    { tag: 'rect', attrs: { width: '4', height: '5' }, parent: 0 },
  ])
  assert.deepEqual([...d.frames[1].slice(0, 3)], [...d.frames[0].slice(0, 3)])
  assert.equal(d.shapes.length, 5)
})

test('keeps the order of text after a tspan', () => {
  const d = one('<text>x<tspan dy="4">2</tspan> + y</text>')
  assert.deepEqual(frame(d).slice(1), [
    { tag: 'text', attrs: {}, text: 'x', parent: 0 },
    { tag: 'tspan', attrs: { dy: '4' }, text: '2', parent: 1 },
    { tag: 'tspan', attrs: {}, text: ' + y', parent: 1 },
  ])
})

test('drops names that nothing needs and takes px off sizes', () => {
  const d = one(
    '<rect id="body" class="x" width="4px" height="5"/>',
    'viewBox="0,0,100,50" role="img" width="100px"',
  )
  assert.deepEqual(frame(d)[1].attrs, { width: '4', height: '5' })
  assert.deepEqual(frame(d)[0].attrs, { viewBox: '0,0,100,50', role: 'img', width: '100' })
  assert.deepEqual([d.width, d.height], [100, 50])
})

test('accepts the plain drawing attributes', () => {
  one(`<!-- note --><path d="M0 0h1.5.5a1 1 0 01.5.5L-1-1e1zm1,2 3,4" fill="none" stroke="rgb(1, 2, 3)"
    stroke-dasharray="6 6" stroke-linejoin="round" opacity=".5"/><ellipse rx="1" ry="2" fill="tomato"/>
    <polyline points="0,0 1-1" stroke="#abc"/><g transform="rotate(-30, 1 2) scale(2)"><title>t</title></g>`)
})

test('refuses everything outside the list', () => {
  for (const body of [
    '<script>alert(1)</script>',
    '<style>*{}</style>',
    '<image href="x"/>',
    '<use href="#a"/>',
    '<a href="javascript:1"><rect/></a>',
    '<foreignObject/>',
    '<animate/>',
    '<set/>',
    '<svg/>',
    '<defs/>',
    '<linearGradient/>',
    '<metadata/>',
    '<svg:rect/>',
    '<RECT/>',
    '<constructor/>',
    '<__proto__/>',
    '<rect onload="x"/>',
    '<rect style="fill:red"/>',
    '<rect href="x"/>',
    '<rect xlink:href="x"/>',
    '<rect filter="url(#a)"/>',
    '<rect fill="url(#a)"/>',
    '<rect fill="URL(x)"/>',
    '<rect fill="u&#114;l(x)"/>',
    '<rect fill="var(--a)"/>',
    '<rect fill="#12"/>',
    '<rect constructor="1"/>',
    '<rect __proto__="1"/>',
    '<rect width="1e999"/>',
    '<rect width="-1"/>',
    '<rect width="NaN"/>',
    '<rect width="calc(1px)"/>',
    '<rect width="1 2"/>',
    '<rect cx="1"/>',
    '<text font-family="a;b"/>',
    '<text font-family="url(x)"/>',
    '<g transform="translate(1"/>',
    '<g transform="foo(1)"/>',
    '<g transform="rotate(1 2)"/>',
    '<polygon points="1 2 3"/>',
    '<polygon points="1,,2"/>',
    '<rect xmlns="http://www.w3.org/1999/xhtml"/>',
    '<path d="L1 1"/>',
    '<path d="M1"/>',
    '<path d="M1 1 L"/>',
    '<path d="M1 1Z2"/>',
    '<path d="M1 1A1 1 0 2 0 1 1"/>',
    '<path d="M1 1 x"/>',
  ])
    assert.throws(() => one(body), Error, body)
})

test('refuses broken markup', () => {
  for (const body of [
    '<g>',
    '</g>',
    '<g></rect>',
    '<rect',
    '<rect width="1/>',
    '<rect width=1 />',
    '<rect x="1" x="1"/>',
    '<rect x="1"y="1"/>',
    'loose',
    '<g>loose</g>',
    '<rect>loose</rect>',
    '<text>&nbsp;</text>',
    '<text>a & b</text>',
    '<text>&#0;</text>',
    '<text>&#xD800;</text>',
    '<text>&#x110000;</text>',
    '<text>\u0001</text>',
    '<text><![CDATA[a]]></text>',
    '<?php ?>',
    '<!-- open',
    '<!DOCTYPE svg>',
    '<tspan>a</tspan>',
    '<text><rect/></text>',
    '<title><g/></title>',
    '</svg><svg>',
  ])
    assert.throws(() => one(body), Error, body)
  assert.throws(() => compile(page(data(['<!DOCTYPE svg [<!ENTITY a "b">]>' + svg('')]))))
  assert.throws(() => compile(page(data(['<g/>']))))
  assert.throws(() => compile(page(data(['']))))
  assert.throws(() => compile(page(data(['<svg viewBox="0 0 1 1"/>']))), /xmlns/)
})

test('refuses an unusable canvas, also one that changes', () => {
  for (const root of ['', 'viewBox="0 0 0 5"', 'viewBox="0 0 5"', 'viewBox="0 0 -5 5"'])
    assert.throws(() => one('', root), Error, root)
  assert.throws(() => compile(page(data([svg(''), svg('', 'viewBox="0 0 101 50"')]))))
  const d = one('', 'width="30" height="20"')
  assert.deepEqual([d.width, d.height], [30, 20])
})

test('refuses unusable data', () => {
  const good = data([svg('')])
  for (const extra of [
    { values: [] },
    { values: [1, 2] },
    { values: [null] },
    { values: 'a' },
    { label: 1 },
    { unit: {} },
    { start: 1 },
    { start: -1 },
    { start: 0.5 },
    { start: '0' },
    { svgs: [1] },
    { svgs: {} },
    { svgs: undefined },
  ])
    assert.throws(() => compile(page({ ...good, ...extra })), Error, JSON.stringify(extra))
  for (const source of [
    '',
    'null',
    '<p>hi</p>',
    page(null),
    page([]),
    '<script id="frames" type="application/json">{</script>',
    '<script id="frames" type="application/json">{}',
    '<script id="frames">{}</script>',
    svg('<rect/>'),
  ])
    assert.throws(() => compile(source), Error, source)
})

test('finds the data only where the page really has it', () => {
  const decoy = '<script id="frames" type="application/json">{}</script>'
  const real = page(data([svg('')]))
  assert.equal(compile(`<!-- ${decoy} -->${real}`).label, 'a')
  assert.equal(compile(`<style>/* <script id="frames" type="application/json"> */</style>${real}`).label, 'a')
  assert.equal(
    compile(
      real.replace(
        '<script id="frames" type="application/json">',
        "<SCRIPT type='application/json' ID=frames>",
      ),
    ).label,
    'a',
  )
  assert.throws(() => compile(`<!-- ${decoy} -->`))
})

test('reads metadata as XML text or as CDATA', () => {
  const json = JSON.stringify(data([svg('<text>a &amp; b</text>')]))
  const escaped = json.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  for (const content of [escaped, `<![CDATA[${json}]]>`]) {
    const d = compile(
      `<?xml version="1.0"?>\n${svg(`<metadata id="frames">${content}</metadata><script>x()</script>`)}`,
    )
    assert.equal(frame(d)[1].text, 'a & b')
  }
})

test('holds the limits', () => {
  assert.throws(() => compile(' '.repeat(4 * 1024 * 1024 + 1)), /large/)
  assert.throws(() => compile(page(data(Array(201).fill(svg(''))))), /settings/)
  compile(page(data(Array(200).fill(svg('')))))
  one('<g/>'.repeat(1999))
  assert.throws(() => one('<g/>'.repeat(2000)), /shapes/)
  // The view box counts too: 4 numbers.
  one(`<polygon points="${'1 '.repeat(19996)}"/>`)
  assert.throws(() => one(`<polygon points="${'1 '.repeat(19998)}"/>`), /numbers/)
  assert.throws(() => one('<g>'.repeat(100) + '</g>'.repeat(100)), /deep/)
  // A small file must not unfold into a huge one.
  const { svgs: _, ...rest } = data(['', ''])
  const parts = [svg('<text>' + 'a'.repeat(100_000) + '</text>'), ' ']
  assert.throws(() => compile(page({ ...rest, parts, frames: [[0], Array(50).fill(0)] })), /large/)
})

test('hostile input ends quickly', () => {
  const started = performance.now()
  const n = 600_000
  for (const source of [
    '<script'.repeat(n),
    '<script>'.repeat(n / 2),
    '<!--'.repeat(n),
    '<metadata '.repeat(n / 2),
    '<svg ' + '<metadata>'.repeat(n / 2),
    page(data([svg('<rect ' + ' '.repeat(n) + 'x')])),
    page(data([svg('<path d="M' + '1'.repeat(n) + 'x"/>')])),
    page(data([svg('<text>' + '&'.repeat(n) + '</text>')])),
    page(data([svg('<g transform="' + ' '.repeat(n) + 'x"/>')])),
    page(data([svg('<rect fill="rgb(' + '1 '.repeat(n) + '"/>')])),
    page(data([svg('<rect a="1"' + ' b="1"'.repeat(n / 2) + '/>')])),
  ])
    assert.throws(() => compile(source))
  assert.ok(performance.now() - started < 3000)
})
