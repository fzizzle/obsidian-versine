import { launch } from './fixture.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { page, close, vault } = await launch(true)
page.setDefaultTimeout(5000)
const note = () => readFileSync(join(vault, 'Start here.md'), 'utf8')
const initial = note()
try {
  const view = page.locator('.markdown-preview-view:visible').first()
  const beam = view.locator('[src="Diagrams/beam.svg"] .isvg')
  const slider = beam.locator('.isvg-range')
  await slider.waitFor()
  await page.evaluate(() => {
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.download.endsWith('.gif')) {
        window.gifName = this.download
        window.gifDownload = fetch(this.href)
          .then((res) => res.blob())
          .then(
            (blob) =>
              new Promise((resolve) => {
                const reader = new FileReader()
                reader.onload = () => resolve(reader.result)
                reader.readAsDataURL(blob)
              }),
          )
      } else click.call(this)
    }
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async (s) => (window.embed = s) })
  })
  const value = beam.locator('.isvg-value')
  await value.click()
  const entry = beam.locator('.isvg-entry')
  await entry.fill('2,27 m')
  await entry.press('Enter')
  assert.equal(await slider.getAttribute('aria-valuenow'), '45')
  await slider.press('Enter')
  await entry.fill('0.4')
  await entry.press('Escape')
  assert.equal(await slider.getAttribute('aria-valuenow'), '45')
  const context = async (root, label) => {
    await root.locator('.isvg-scene').click({ button: 'right' })
    await page.locator('.menu:visible').getByText(label, { exact: true }).click()
  }
  await context(beam, 'Copy embed at this value')
  assert.equal(await page.evaluate(() => window.embed), '![[Diagrams/beam.svg|a = 2.25 m]]')
  const name = 'Export animated GIF…'
  const modal = page.locator('.isvg-export')
  await context(beam, name)
  await modal.getByText('Cancel').click()
  await modal.waitFor({ state: 'detached' })
  const save = async (path) => {
    await modal.getByText('Save GIF').waitFor({ timeout: 30000 })
    await modal.getByText('Save GIF').click()
    const uri = await page.evaluate(() => window.gifDownload)
    const bytes = Buffer.from(uri.split(',')[1], 'base64')
    assert.equal(bytes.subarray(0, 6).toString(), 'GIF89a')
    assert.equal(bytes.at(-1), 59)
    assert.ok(bytes.includes('NETSCAPE2.0'))
    assert.equal(await page.evaluate(() => window.gifName), 'beam.gif')
    writeFileSync(path, bytes)
    console.log(path, bytes.length, 'bytes')
    return bytes
  }
  await context(beam, name)
  const gif = await save('dist/beam.gif')
  let copied
  if (process.env.ISVG_TEST_FILE_COPY === '1') {
    await modal.getByText('Copy GIF file').click()
    await page.getByText('GIF file copied.', { exact: false }).waitFor()
    copied = fileURLToPath(
      await page.evaluate(() =>
        Buffer.from(require('electron').clipboard.readBuffer('text/uri-list')).toString().trim(),
      ),
    )
    assert.ok(readFileSync(copied).equals(gif))
    console.log('File clipboard returns the identical animation')
  }
  await modal.getByText('Close', { exact: true }).click()
  assert.equal(await slider.getAttribute('aria-valuenow'), '45')
  await slider.press('f')
  const dialog = page.locator('dialog.isvg-focus[open]')
  const rail = dialog.locator('.isvg-range')
  await rail.press('a')
  await rail.press('Enter')
  const edit = dialog.locator('.isvg-entry')
  await edit.fill('1.20')
  await edit.press('Enter')
  await rail.press('b')
  await rail.press('l')
  assert.equal(await dialog.locator('.isvg-delta').textContent(), 'B − A = −1.05 m')
  assert.equal(await dialog.locator('[data-pin="b"] .isvg-set').getAttribute('aria-label'), 'Clear B')
  await dialog.getByLabel('2 times speed', { exact: true }).check()
  await context(dialog, name)
  const short = await save('dist/beam-loop.gif')
  assert.ok(short.length < gif.length)
  await modal.getByText('Close', { exact: true }).click()
  await dialog.locator('.isvg-close').click()
  assert.equal(note(), initial)
  await page.evaluate(async () => {
    const file = await app.vault.create(
      'Paste.md',
      'Intro\n\n' + window.embed + '\n\n![[Diagrams/beam.svg|a = 0.5 m|310]]',
    )
    await app.workspace.activeLeaf.openFile(file, { state: { mode: 'preview', source: false } })
  })
  const pasted = page.locator('.markdown-preview-view:visible .isvg-range')
  await pasted.nth(1).waitFor()
  assert.deepEqual(await pasted.evaluateAll((els) => els.map((e) => e.getAttribute('aria-valuenow'))), [
    '45',
    '10',
  ])
  await page.evaluate(() =>
    app.workspace.activeLeaf.setViewState({
      type: 'markdown',
      state: { file: 'Paste.md', mode: 'source', source: false },
    }),
  )
  const live = page.locator('.cm-content:visible .isvg-range')
  await live.nth(1).waitFor()
  await live.first().press('Enter')
  const field = page.locator('.cm-content:visible .isvg-entry')
  await field.fill('3.50')
  await field.press('Enter')
  assert.equal(await live.first().getAttribute('aria-valuenow'), '70')
  await live.first().press('Escape')
  await page.waitForTimeout(330)
  assert.equal(await live.first().getAttribute('aria-valuenow'), '45')
  assert.equal(
    await page.evaluate(() => app.workspace.activeLeaf.view.editor.getValue().includes('3.50')),
    false,
  )
  await page.evaluate(() => app.plugins.disablePlugin('interactive-svg'))
  await page.waitForTimeout(300)
  if (copied) assert.equal(existsSync(copied), false)
  console.log(
    'Entry, pasted starting values, cancellation, full GIF, reversed A/B GIF, unload and note integrity passed',
  )
} catch (err) {
  console.error(
    await page.evaluate(() => [
      document.querySelector('.isvg-export')?.innerText,
      document.activeElement?.outerHTML.slice(0, 140),
    ]),
  )
  throw err
} finally {
  await close()
}
