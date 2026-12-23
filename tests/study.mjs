import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { page, context, vault, close } = await launch(true)
page.setDefaultTimeout(4500)
const wait = (ms) => page.waitForTimeout(ms)
const note = () => readFileSync(join(vault, 'Start here.md'), 'utf8')
const initial = note()
try {
  const inline = page.locator('.markdown-preview-view:visible [src="Diagrams/beam.svg"] .isvg')
  await inline.waitFor()
  await inline.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await wait(200)
  await inline.evaluate((el) => {
    window.originalRoot = el.querySelector('.isvg-scene svg')
    window.p = [...app.plugins.plugins['interactive-svg'].slots.values()].find(
      (s) => s.player?.root === el,
    ).player
  })
  const dialog = page.locator('dialog[open]')
  const slider = dialog.locator('.isvg-range')
  await inline.locator('.isvg-range').press('f')
  await slider.waitFor()
  assert.ok(await slider.evaluate(() => p.renderer.svg === originalRoot))
  await slider.press('a')
  await slider.press('Shift+ArrowRight')
  await wait(180)
  await slider.press('b')
  await slider.press('l')
  assert.deepEqual(await page.evaluate(() => p.snapshot()), { a: 24, b: 34, speed: 1, looping: true })
  await slider.press('1')
  await wait(180)
  assert.equal(await slider.getAttribute('aria-valuenow'), '24')
  await slider.press('2')
  await wait(180)
  assert.equal(await slider.getAttribute('aria-valuenow'), '34')
  await page.mouse.move(5, 5)
  await dialog.screenshot({ path: 'dist/focus.png' })
  await dialog.getByLabel('2 times speed', { exact: true }).check()
  assert.equal(await page.evaluate(() => p.speed), 2)
  const initialPosition = await page.evaluate(() => p.position)
  await slider.press('Space')
  const bounds = await page.evaluate(async (first) => {
    const trace = [first]
    const start = performance.now()
    await new Promise((resolve) => {
      const sample = (t) => {
        trace.push(p.position)
        if (t - start > 2440) resolve()
        else requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    return [Math.min(...trace), Math.max(...trace), trace.at(-1)]
  }, initialPosition)
  assert.equal(bounds[0], 24)
  assert.equal(bounds[1], 34)
  assert.ok(bounds[2] > 33.5)
  await slider.press('Space')
  await wait(200)
  await slider.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(
    await page.evaluate(() => p.renderer.svg === originalRoot && !p.playing && !p.requested && !p.wake),
    true,
  )
  console.log('Focus view returns the original SVG. Both pins, recall and a 2× reverse loop passed.')
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  await page.evaluate(() => {
    p.setSpeed(0.25)
    p.recall('a')
    p.toggle()
  })
  await wait(120)
  assert.deepEqual(await page.evaluate(() => [!!p.wake, !!p.requested]), [true, false])
  await page.evaluate(() => p.pause())
  assert.equal(await page.evaluate(() => !!p.wake), false)
  await inline.locator('.isvg-range').press('a')
  assert.equal(await page.evaluate(() => p.looping), false)
  console.log(
    'Reduced motion sleeps between steps, releases its timer on pause, and clearing a pin disables looping.',
  )
  assert.equal(note(), initial)
  await inline.hover()
  await inline.locator('.isvg-expand').click()
  await slider.waitFor()
  await slider.press('Home')
  await dialog.locator('[data-pin="a"] .isvg-recall').click()
  await dialog.locator('.isvg-loop').click()
  assert.equal(await page.evaluate(() => p.looping), true)
  await dialog.locator('[data-pin="b"] .isvg-recall').click()
  assert.equal(await slider.getAttribute('aria-valuenow'), '34')
  await dialog.locator('[data-pin="b"] .isvg-set').click()
  assert.equal(await page.evaluate(() => p.b), undefined)
  await dialog.locator('.isvg-close').click()
  await inline.locator('.isvg-expand').press('Space')
  await slider.waitFor()
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 320,
    height: 680,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await slider.press('b')
  await wait(250)
  const fit = await dialog.locator('.isvg-panel').evaluate((el) => ({
    width: el.clientWidth,
    scroll: el.scrollWidth,
    height: el.clientHeight,
    used: el.scrollHeight,
  }))
  console.log('Compact touch layout', fit)
  assert.ok(fit.width === 320 && fit.scroll <= fit.width && fit.used <= fit.height)
  assert.ok(
    await dialog
      .locator('.isvg-pin-value')
      .evaluateAll((nodes) => nodes.every((node) => node.scrollWidth <= node.clientWidth + 1)),
  )
  assert.equal(note(), initial)
  await page.evaluate(() => app.plugins.disablePlugin('interactive-svg'))
  await wait(300)
  assert.equal(await page.locator('dialog[open],.isvg,.isvg-spacer').count(), 0)
  console.log('Unload with focus open passed. Note remained unchanged.')
} finally {
  await close()
}
