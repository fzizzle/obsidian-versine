import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from './fixture.mjs'

const { page, context, vault, close } = await launch()
const original = readFileSync(join(vault, 'Demo.md'), 'utf8')
page.setDefaultTimeout(4500)
const wait = (ms) => page.waitForTimeout(ms)
const mode = async (mode) => {
  await page.evaluate(
    (mode) =>
      app.workspace.activeLeaf.setViewState({
        type: 'markdown',
        state: { file: 'Demo.md', mode, source: false },
      }),
    mode,
  )
  await wait(500)
}
const idx = async (range) => Number(await range.getAttribute('aria-valuenow'))
const seek = async (range, key) => {
  await range.press(key)
  await wait(180)
  return idx(range)
}

try {
  for (const name of ['preview', 'source']) {
    await mode(name)
    const area = page
      .locator(name === 'preview' ? '.markdown-preview-view:visible' : '.cm-content:visible')
      .first()
    const tube = area.locator('[src="hollow-tube.svg"]')
    const range = tube.locator('.isvg-range')
    await range.waitFor()
    await range.scrollIntoViewIfNeeded()
    await wait(180)
    const start = await idx(range)
    assert.equal(await tube.locator('.isvg').evaluate((el) => el.offsetWidth), 300)
    assert.equal(await seek(range, 'ArrowRight'), start + 1)
    assert.equal(await seek(range, 'Shift+ArrowLeft'), start - 9)
    assert.equal(await seek(range, 'Home'), 0)
    assert.equal(await seek(range, 'End'), Number(await range.getAttribute('aria-valuemax')))
    await range.press('Escape')
    await wait(320)
    assert.equal(await idx(range), start)
    await tube.locator('.isvg-play').click()
    await wait(500)
    assert.ok((await idx(range)) > start)
    await range.press('Space')
    await wait(160)
    assert.equal(await tube.locator('.isvg-play').getAttribute('aria-label'), 'Play')
    const rect = await range.boundingBox()
    await page.mouse.move(rect.x + 15, rect.y + 10)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width + 50, rect.y - 85, { steps: 5 })
    await page.mouse.up()
    await wait(180)
    assert.equal(await idx(range), Number(await range.getAttribute('aria-valuemax')))
    const scene = tube.locator('.isvg-scene')
    await scene.dblclick()
    await wait(300)
    assert.equal(await idx(range), start)
    const r = await scene.boundingBox()
    await page.mouse.move(r.x + 80, r.y + 20)
    await page.mouse.down()
    await page.mouse.move(r.x + 130, r.y + 20, { steps: 4 })
    await page.mouse.up()
    await wait(170)
    assert.ok((await idx(range)) > start)
    await scene.click({ button: 'right' })
    await page.getByText('Save picture as SVG…', { exact: true }).waitFor()
    await wait(180)
    await page.keyboard.press('Escape')
    await page.locator('.menu:visible').waitFor({ state: 'hidden', timeout: 1000 })
    await wait(100)
    for (const sel of [
      '[src="beam.html"]',
      '[src="one-file.svg"]',
      'iframe,.isvg-frame',
      '[src="mohr-facet.html"]',
    ]) {
      const target = area.locator(sel).first()
      await target.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await target.locator('.isvg-range').waitFor()
    }
    console.log(name, 'passed all five embed types, play, pointer capture, drag, keyboard and context menu')
  }
  assert.equal(readFileSync(join(vault, 'Demo.md'), 'utf8'), original)
  const range = page.locator('.cm-content [src="mohr-facet.html"] .isvg-range')
  await range.scrollIntoViewIfNeeded()
  await wait(180)
  await range.press('Home')
  await wait(200)
  await range.press('Space')
  const samples = await page.evaluate(async () => {
    const plugin = app.plugins.plugins['interactive-svg']
    const slot = [...plugin.slots.values()].find((s) => s.player?.playing)
    if (!slot) throw Error('Playback not active')
    const p = slot.player
    const frames = [],
      durations = []
    const draw = p.renderer.draw.bind(p.renderer)
    p.renderer.draw = (...args) => {
      const before = performance.now()
      draw(...args)
      durations.push(performance.now() - before)
    }
    const root = p.renderer.svg
    await new Promise((resolve) => {
      const frame = (now) => {
        frames.push(now)
        if (now - frames[0] < 3100) requestAnimationFrame(frame)
        else resolve()
      }
      requestAnimationFrame(frame)
    })
    p.pause()
    p.renderer.draw = draw
    const quantile = (a, q) => +a.sort((a, b) => a - b)[Math.floor(q * a.length)]?.toFixed(3)
    const intervals = frames.slice(1).map((t, i) => t - frames[i])
    return {
      frames: frames.length,
      draws: durations.length,
      medianMs: quantile(intervals, 0.5),
      p95Ms: quantile(intervals, 0.95),
      drawP95Ms: quantile(durations, 0.95),
      drawMeanMs: +(durations.reduce((a, b) => a + b, 0) / durations.length).toFixed(3),
      rootReused: root === p.renderer.svg,
    }
  })
  console.log('Mohr playback', samples)
  assert.ok(samples.rootReused && samples.draws > 80)
  await wait(5300)
  const idle = await page.evaluate(() => {
    const plugin = app.plugins.plugins['interactive-svg']
    return {
      worker: !!plugin.store.worker,
      entries: plugin.store.entries.size,
      active: [...plugin.slots.values()].filter((s) => s.player?.requested).length,
    }
  })
  console.log('After stopping and scrolling', idle)
  assert.equal(idle.worker, false)
  assert.equal(idle.active, 0)
  assert.ok(idle.entries < 5)
  await page.evaluate(() => app.plugins.disablePlugin('interactive-svg'))
  await wait(400)
  assert.equal(await page.locator('.isvg,.isvg-host,.isvg-spacer').count(), 0)
  console.log('Unload passed')
} catch (e) {
  console.error(
    await page
      .evaluate(() => [
        document.activeElement?.outerHTML.slice(0, 200),
        ...[...(app.plugins.plugins['interactive-svg']?.slots.values() ?? [])].map((s) => [
          s.path,
          s.near,
          s.visible,
          s.player?.position,
          s.player?.active,
          s.player?.playing,
        ]),
      ])
      .catch(() => null),
  )
  throw e
} finally {
  await close()
}
