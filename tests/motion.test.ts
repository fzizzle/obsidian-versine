import { test } from 'node:test'
import assert from 'node:assert/strict'
import { duration, phaseAt, playback, sleepUntilChange } from '../src/motion'

test('round trip starts at the selected setting in either direction', () => {
  for (const n of [2, 10, 20, 30, 61, 81, 200]) {
    const last = n - 1
    for (let i = 0; i <= last; i += 0.25)
      for (const reverse of [true, false]) {
        const t = phaseAt(i, last, reverse)
        assert.ok(Math.abs(playback(t, last) - i) < 1e-8)
        if (i > 0 && i < last) assert.equal(playback(t + 1, last) < i, reverse)
      }
  }
})

test('turns smoothly with a 300ms hold and repeats without wrapping across the diagram', () => {
  assert.deepEqual([2, 15, 61].map(duration), [2000, 3000, 6000])
  for (const t of [6000, 6150, 6300]) assert.equal(playback(t, 60), 60)
  for (const t of [12300, 12450, 12600]) assert.equal(playback(t, 60), 0)
  for (let t = 0; t < 30000; t += 8) assert.ok(Math.abs(playback(t, 60) - playback(t + 8, 60)) < 0.09)
})

test('playback sleeps through holds and waits for the next discrete step in either direction', () => {
  assert.equal(sleepUntilChange(3300, 1, true), 0)
  assert.equal(sleepUntilChange(2000, 9, false), 300)
  assert.equal(sleepUntilChange(2250, 9, false), 50)
  assert.equal(sleepUntilChange(1000, 9, false), 0)
  for (const last of [1, 9, 60, 199]) {
    for (let t = 0; t < 15000; t += 31.13) {
      const dt = sleepUntilChange(t, last, true)
      const now = Math.round(playback(t, last))
      assert.ok(dt >= 0)
      assert.equal(Math.round(playback(t + dt * 0.9999, last)), now)
      assert.notEqual(Math.round(playback(t + dt + 0.01, last)), now)
    }
  }
})
