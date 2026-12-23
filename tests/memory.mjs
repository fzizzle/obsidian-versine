import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'

// Measure the actual worker return values in V8. A batch amortizes incidental
// changes in the app heap. This excludes native SVG nodes and the worker heap.
const { page, context, close } = await launch()
try {
  const cdp = await context.newCDPSession(page)
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    return (await cdp.send('Runtime.getHeapUsage')).usedSize
  }
  await page.waitForTimeout(2100)
  const count = 20
  for (const path of [
    'beam.html',
    'hollow-tube.html',
    'one-file.svg',
    'section-stress.html',
    'mohr-facet.html',
  ]) {
    await page.evaluate(async (path) => {
      const store = app.plugins.plugins['interactive-svg'].store
      window.testSource = await app.vault.readBinary(app.vault.getFileByPath(path))
      window.batch = []
      await store.parse(testSource.slice(0))
    }, path)
    const start = await heap()
    await page.evaluate(async (count) => {
      const store = app.plugins.plugins['interactive-svg'].store
      for (let i = 0; i < count; i++) batch.push(await store.parse(testSource.slice(0)))
    }, count)
    const retained = await heap()
    const nodes = await page.evaluate(() => {
      const plugin = app.plugins.plugins['interactive-svg']
      const sample = [...plugin.slots.values()].find((s) => s.player)?.player
      if (!sample) throw Error('Expected a visible player')
      const Player = sample.constructor
      window.players = batch.map((drawing) => {
        const player = new Player(document, drawing, { claim() {}, exit() {}, menu() {} })
        for (let i = 0; i < drawing.frames.length - 1; i++) player.draw(i + 0.35)
        player.draw(drawing.start)
        return player
      })
      return players[0].root.querySelectorAll('*').length
    })
    const drawn = await heap()
    const bytes = await page.evaluate(() => {
      for (const player of players) player.destroy()
      players.length = 0
      const sample = batch[0]
      batch.length = 0
      return (
        sample.shapes.data.byteLength +
        sample.shapes.offsets.byteLength +
        sample.frames.reduce((n, f) => n + f.byteLength, 0)
      )
    })
    const after = await heap()
    const perDiagram = Math.round((retained - (start + after) / 2) / count) + bytes
    console.log(path, perDiagram, 'bytes per diagram, including', bytes, 'bytes of typed arrays')
    // V8 can rewrite the storage of strings during playback. Report the combined
    // cost against baseline, since subtracting two heap estimates amplifies noise.
    const warmed = Math.round((drawn - (start + after) / 2) / count) + bytes
    console.log('  Warm player including data', warmed, 'JS bytes plus native storage for', nodes, 'elements')
    assert.ok(warmed > 0 && warmed < 300000)
    assert.ok(perDiagram > 0 && perDiagram < 300000)
  }
} finally {
  await close()
}
