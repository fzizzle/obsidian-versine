import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'

// Fixed samples give each version the same joins, direction changes and label updates.
// This isolates synchronous rendering work from screen refresh and compositor timing.
const { page, close } = await launch()
try {
  await page.waitForFunction(() =>
    [...app.plugins.plugins['interactive-svg'].slots.values()].some((s) => s.player),
  )
  for (const name of [
    'beam.html',
    'hollow-tube.html',
    'one-file.svg',
    'section-stress.html',
    'mohr-facet.html',
  ]) {
    const result = await page.evaluate(async (path) => {
      const plugin = app.plugins.plugins['interactive-svg']
      const Player = [...plugin.slots.values()].find((s) => s.player).player.constructor
      const diagram = await plugin.store.parse(await app.vault.readBinary(app.vault.getFileByPath(path)))
      const player = new Player(document, diagram, { claim() {}, exit() {}, menu() {} })
      const renderer = player.renderer
      const svg = renderer.svg
      const times = []
      for (let run = 0; run < 9; run++) {
        const start = performance.now()
        const last = diagram.frames.length - 1
        for (let i = 0; i < 720; i++) renderer.draw(((360 - Math.abs(360 - i)) * last) / 360, true)
        times.push(((performance.now() - start) * 1000) / 720)
      }
      player.destroy()
      return {
        medianUs: +times
          .slice(2)
          .sort((a, b) => a - b)[3]
          .toFixed(2),
        sameRoot: svg === renderer.svg,
      }
    }, name)
    assert.ok(result.sameRoot)
    console.log(name, result.medianUs, 'µs/update')
  }
} finally {
  await close()
}
