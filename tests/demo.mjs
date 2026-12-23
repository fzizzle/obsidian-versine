import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'
const { page, close } = await launch(true)
page.setDefaultTimeout(5000)
try {
  const view = page.locator('.markdown-preview-view:visible').first()
  const beam = view.locator('[src="Diagrams/beam.svg"] .isvg')
  await beam.waitFor()
  await page.mouse.move(10, 10)
  await beam.scrollIntoViewIfNeeded()
  const shot = async (name) => beam.screenshot({ path: 'dist/' + name + '.png' })
  await shot('beam-dark')
  await page.evaluate(() => {
    document.body.classList.replace('theme-dark', 'theme-light')
    app.workspace.trigger('css-change')
  })
  await page.waitForTimeout(300)
  await shot('beam-light')
  const slider = beam.locator('.isvg-range')
  const track = await beam.locator('.isvg-track').boundingBox()
  const x = track.x + (track.width * 24) / 80
  await page.mouse.move(x, track.y + 2)
  await page.waitForTimeout(720)
  assert.equal(await page.locator('.tooltip:visible').count(), 0)
  await page.mouse.click(x + 6, track.y + 2)
  await page.waitForTimeout(180)
  assert.equal(await slider.getAttribute('aria-valuenow'), '24')
  await slider.press('End')
  await page.waitForTimeout(180)
  assert.equal(await slider.getAttribute('aria-valuenow'), '80')
  await page.mouse.click(x + 2, track.y + 9)
  await page.waitForTimeout(180)
  assert.equal(await slider.getAttribute('aria-valuenow'), '24')
  console.log('Off-center thumb grab, start marker and tooltip suppression passed')
  for (const name of [
    'beam.svg',
    'hollow-tube.svg',
    'one-file.svg',
    'section-stress.html',
    'mohr-facet.html',
  ]) {
    const embed = view.locator('[src="Diagrams/' + name + '"]')
    await embed.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const player = embed.locator('.isvg')
    await player.waitFor()
    if (name === 'one-file.svg') {
      const handle = player.locator('.isvg-range')
      const rail = await player.locator('.isvg-track').boundingBox()
      for (const key of ['Home', 'End']) {
        await handle.press(key)
        await page.waitForTimeout(200)
        const fill = await player.locator('.isvg-fill').boundingBox()
        assert.ok(Math.abs(fill.width - rail.width / 2) < 1)
        assert.ok(Math.abs(fill.x - rail.x - (key === 'Home' ? 0 : rail.width / 2)) < 1)
      }
      console.log('Signed fill grows in both directions from zero')
    }
    for (const width of [320, 480, 680]) {
      const result = await player.evaluate((el, width) => {
        el.style.maxWidth = width + 'px'
        const row = el.querySelector('.isvg-controls')
        return [
          row.scrollWidth - row.clientWidth,
          el.querySelector('.isvg-range').getBoundingClientRect().width,
        ]
      }, width)
      assert.ok(result[0] <= 1 && result[1] > 40, name + ' ' + width + 'px ' + result)
    }
  }
  console.log('Packaged demo opened in Reading view and all five players fit at 320, 480 and 680 px')
} finally {
  await close()
}
