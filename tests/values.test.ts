import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closestSetting, difference, embedAt, numericUnit, startFromAlias } from '../src/values'
import { schedule } from '../src/gif'
import { duration, hold } from '../src/motion'

const height = { label: 'y', unit: 'm', values: [-1.3235, -1.3, -0.5745, -0.5735, 0, 1.2265, 1.2275] }
const angle = { label: 'φ', unit: '', values: ['−9°', '−6°', '−3°', '0°', '3°', '6°', '9°'] }
test('numeric entry handles narrow gaps, decimal commas, units and descending scales', () => {
  assert.equal(closestSetting(height, '−0,5736 m'), 3)
  assert.equal(closestSetting(height, '1.22749'), 6)
  assert.equal(closestSetting(height, '-80'), 0)
  assert.equal(closestSetting(angle, '-6'), 1)
  assert.equal(closestSetting(angle, '−7°'), 1)
  assert.equal(closestSetting({ ...height, values: [10, 5, 0] }, '6'), 1)
  assert.equal(difference(angle, 5, 2, '°'), '−9°')
  assert.equal(difference(height, 2, 3, 'm'), '+0.001 m')
})
test('invalid input, mixed labels and ambiguous copied values remain unsupported', () => {
  for (const text of ['', ' ', 'NaN', '0x10', '1,2.3', '2mm', '-', '1e999'])
    assert.equal(closestSetting(height, text), undefined)
  for (const values of [
    ['1', '2°'],
    ['left', 'right'],
    ['3 s', '5 m'],
  ]) {
    assert.equal(numericUnit({ ...angle, values }), undefined)
  }
  assert.equal(embedAt({ ...height, values: [5, 5] }, 'test.svg', 1, 0), undefined)
  assert.equal(embedAt(angle, 'a]]\n![[test.svg', 0, 0), undefined)
  assert.equal(startFromAlias(angle, 'x = 0'), undefined)
  assert.equal(startFromAlias(angle, 'φ = 3 m'), undefined)
})
test('copied values reopen at the authored sample with the original width', () => {
  const ratio = { ...height, label: 'R₁/R₂ =', unit: '' }
  assert.equal(embedAt(ratio, 'path/demo.svg', 3, 300), '![[path/demo.svg|R₁/R₂ = -0.5735|300]]')
  for (const d of [angle, height, ratio])
    for (let i = 0; i < d.values.length; i++) {
      const alt = embedAt(d, 'demo.svg', i, 0)!.split('|')[1].slice(0, -2)
      assert.equal(startFromAlias(d, alt), i)
    }
})
test('GIF follows both pin orders, holds and speeds with a bounded number of samples', () => {
  for (const speed of [0.25, 0.5, 1, 2]) {
    for (const [a, b] of [
      [4, 5],
      [1, 8],
      [60, 0],
      [12, 180],
    ]) {
      const frames = schedule(200, { a, b, looping: true, speed })
      assert.equal(frames[0].position, a)
      assert.equal(frames.at(-1)!.position, b)
      assert.ok(frames.length <= 151)
      assert.ok(frames.every(({ position }) => position >= Math.min(a, b) && position <= Math.max(a, b)))
      const ms = frames.reduce((t, f) => t + 2 * f.delay, 0) - frames[0].delay - frames.at(-1)!.delay
      assert.equal(ms, (2 * (duration(Math.abs(a - b) + 1) + hold)) / speed)
    }
  }
  const whole = schedule(81, { a: 1, b: 20, looping: false, speed: 1 })
  assert.equal(whole[0].position, 0)
  assert.equal(whole.at(-1)?.position, 80)
})
