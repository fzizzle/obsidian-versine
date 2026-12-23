import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'

const { page, context, close } = await launch()
page.setDefaultTimeout(5000)
const delay = (ms) => page.waitForTimeout(ms)
try {
  await page.evaluate(async () => {
    const vault = app.vault
    const base =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="20" fill="#2063cd"/></svg>'
    await vault.create('still.svg', base)
    await vault.create('still.html', '<script>window.badDiagramExecuted=true</script>')
    const data = { label: 'r', values: [20], start: 0, svgs: [base] }
    await vault.create(
      'single.html',
      '<script id="frames" type="application/json">' + JSON.stringify(data) + '</script>',
    )
    const beam = vault.getFileByPath('beam.html')
    const source = await vault.read(beam)
    await vault.modify(beam, source + '<script>window.badDiagramExecuted=true</script>')
    const note = await vault.create(
      'Checks.md',
      'Intro\n\n![[beam.html|300]]\n\n![[beam.html|300]]\n\n![[still.svg]]\n\n![[single.html]]\n\nEnd\n',
    )
    await app.workspace.activeLeaf.openFile(note, { state: { mode: 'source', source: false } })
    app.workspace.activeLeaf.view.editor.setCursor({ line: 0, ch: 0 })
  })
  const area = page.locator('.cm-content:visible').first()
  const beams = area.locator('[src="beam.html"]')
  const first = beams.first().locator('.isvg-range')
  const second = beams.last().locator('.isvg-range')
  const value = (el) => el.getAttribute('aria-valuenow')
  await first.waitFor()
  await delay(350)
  await first.scrollIntoViewIfNeeded()
  await first.press('End')
  await delay(190)
  assert.equal(await value(first), '80')
  assert.equal(await value(second), '24')
  assert.equal(
    await beams.evaluateAll((els) => {
      const slots = app.plugins.plugins['interactive-svg'].slots
      const [a, b] = els.map((el) => slots.get(el).player)
      return a !== b && a.diagram === b.diagram
    }),
    true,
  )
  // Both embeds fit in the viewport so the only reason to sleep is focus view.
  await first.press('Space')
  await second.press('f')
  const focused = page.locator('dialog.isvg-focus[open] .isvg-range')
  await focused.waitFor()
  const playbackState = () =>
    beams.first().evaluate((el) => {
      const player = app.plugins.plugins['interactive-svg'].slots.get(el).player
      return [player.playing, player.active, !!(player.requested || player.wake)]
    })
  assert.deepEqual(await playbackState(), [true, false, false])
  await focused.press('Escape')
  await second.waitFor()
  assert.deepEqual(await playbackState(), [true, true, true])
  await second.press('Space')
  await delay(100)
  assert.equal(await beams.first().locator('.isvg-play').getAttribute('aria-label'), 'Play')
  await second.press('Space')
  await page.evaluate(() =>
    app.workspace.activeLeaf.view.editor.replaceRange('New text ', { line: 0, ch: 0 }),
  )
  await delay(250)
  assert.equal(await value(first), '80')
  await page.evaluate(async () => {
    const file = app.vault.getFileByPath('beam.html')
    await app.vault.modify(file, (await app.vault.read(file)).replace('"label": "a"', '"label": "load"'))
  })
  await beams.first().locator('[aria-label="load"]').waitFor()
  assert.equal(await value(first), '80')
  console.log('Independent controls, shared data, exclusive playback, edits and source reload passed')
  await first.scrollIntoViewIfNeeded()
  await first.press('ArrowUp')
  await delay(150)
  assert.equal(await page.evaluate(() => app.workspace.activeLeaf.view.editor.getCursor().line), 1)
  await page.keyboard.press('ArrowDown')
  await delay(150)
  assert.ok(await first.evaluate((el) => el === document.activeElement))
  // Capture the outbound PNG and SVG without changing the user's clipboard or Downloads.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'write', {
      value: async ([item]) => {
        const png = await item.getType('image/png')
        window.pngSize = png.size
      },
    })
    const original = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) {
        fetch(this.href)
          .then((r) => r.text())
          .then((text) => (window.savedSVG = text))
        return
      }
      original.call(this)
    }
  })
  for (const name of ['Copy picture', 'Save picture as SVG…']) {
    await beams.first().locator('.isvg-scene').click({ button: 'right' })
    await delay(240)
    await page.getByText(name, { exact: true }).click()
    await delay(220)
  }
  await page.waitForFunction(
    () => window.pngSize > 100 && window.savedSVG?.includes('xmlns="http://www.w3.org/2000/svg"'),
  )
  assert.ok(await page.evaluate(() => !savedSVG.includes('<script') && !savedSVG.includes('var(')))
  console.log('PNG and SVG serialization passed')
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })
  await first.press('Home')
  assert.equal(await value(first), '0')
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  // Coarse pointers change the hit area, so measure the rail once touch styles apply.
  await first.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await delay(120)
  const box = await first.locator('.isvg-track').boundingBox()
  const point = (ratio) => [{ x: box.x + box.width * ratio, y: box.y + box.height / 2 }]
  for (const [type, points] of [
    ['touchStart', point(0.2)],
    ['touchMove', point(0.6)],
    ['touchEnd', []],
  ])
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  await delay(180)
  assert.ok(Number(await value(first)) > 40)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  console.log('Key entry and exit, reduced motion and touch dragging passed')
  await area.locator('[src="single.html"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await area.locator('[src="single.html"] .isvg-scene').waitFor()
  assert.equal(await area.locator('[src="single.html"] .isvg-controls').count(), 0)
  await area.locator('[src="still.svg"] img').waitFor()
  assert.equal(await area.locator('[src="still.svg"] .isvg').count(), 0)
  assert.equal(await page.evaluate(() => !!window.badDiagramExecuted), false)
  console.log('Single frame, static fallback and inert HTML passed')
  await page.evaluate(async () => {
    const note = await app.vault.create(
      'Long.md',
      'Intro\n\n![[beam.html]]\n\n' + 'Long note.\n\n'.repeat(1000),
    )
    await app.workspace.activeLeaf.openFile(note, { state: { mode: 'source', source: false } })
    app.workspace.activeLeaf.view.editor.setCursor({ line: 0, ch: 0 })
  })
  await delay(350)
  await first.press('End')
  await delay(180)
  await first.press('a')
  await first.press('f')
  await page.locator('dialog.isvg-focus[open]').waitFor()
  await page.locator('dialog.isvg-focus .isvg-range').press('Escape')
  await first.waitFor()
  await page.evaluate(() => app.workspace.activeLeaf.view.editor.scrollTo(0, 100000))
  await first.waitFor({ state: 'detached' })
  await page.evaluate(() => app.workspace.activeLeaf.view.editor.scrollTo(0, 0))
  await first.waitFor()
  assert.equal(await value(first), '80')
  await first.press('Home')
  await first.press('1')
  await delay(190)
  assert.equal(await value(first), '80')
  console.log('Live Preview focus and long-note position and pin restoration passed')
  await page.evaluate(async () => {
    const note = await app.vault.create(
      'Nested.md',
      '> [!example] Beam\n> ![[beam.html|340]]\n\n- ![[one-file.svg|280]]\n',
    )
    await app.workspace.activeLeaf.openFile(note, { state: { mode: 'preview', source: false } })
  })
  const reading = page.locator('.markdown-preview-view:visible').first()
  await reading.locator('.callout .isvg-range').waitFor()
  await reading.locator('li .isvg-range').waitFor()
  console.log('Reading view callout and list passed')
} finally {
  await close()
}
