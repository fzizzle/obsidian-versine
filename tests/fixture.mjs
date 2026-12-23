import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { once } from 'node:events'

export async function launch(demo = false) {
  const home = mkdtempSync(join(tmpdir(), 'interactive-svg-'))
  const vault = join(home, demo ? 'Versine Demo' : 'Test')
  const config = join(home, 'config/obsidian')
  const plugin = join(vault, '.obsidian/plugins/interactive-svg')
  for (const dir of [plugin, config]) mkdirSync(dir, { recursive: true })
  const json = (file, data) => writeFileSync(file, JSON.stringify(data))
  json(join(config, 'obsidian.json'), {
    vaults: { ab12345678901234: { path: vault, ts: Date.now(), open: true } },
  })
  if (demo) {
    execFileSync('python3', ['-m', 'zipfile', '-e', 'dist/Versine Demo.zip', home])
  } else {
    json(join(vault, '.obsidian/community-plugins.json'), ['interactive-svg'])
    json(join(vault, '.obsidian/app.json'), { livePreview: true })
    json(join(vault, '.obsidian/workspace.json'), {
      main: {
        id: 'main',
        type: 'split',
        direction: 'vertical',
        children: [
          {
            id: 'tab',
            type: 'tabs',
            children: [
              {
                id: 'note',
                type: 'leaf',
                state: { type: 'markdown', state: { file: 'Demo.md', mode: 'preview', source: false } },
              },
            ],
          },
        ],
      },
      active: 'note',
    })
    for (const name of ['main.js', 'manifest.json', 'styles.css'])
      copyFileSync(join(process.env.ISVG_RUNTIME || '.', name), join(plugin, name))
    const fixtures = resolve('fixtures')
    for (const name of [
      'example/beam.html',
      'one-file.svg',
      'try/mohr-facet/mohr-facet.html',
      'try/section-stress/section-stress.html',
      'try/hollow-tube/hollow-tube.html',
      'try/hollow-tube/hollow-tube.svg',
    ])
      copyFileSync(join(fixtures, name), join(vault, name.split('/').pop()))
    writeFileSync(
      join(vault, 'Demo.md'),
      `# A diagram

![[hollow-tube.svg|300]]

![[beam.html]]

![](one-file.svg)

<iframe src="file://${vault}/section-stress.html" style="height:300px;"></iframe>

![](mohr-facet.html)

End
`,
    )
  }
  const child = spawn(
    process.env.OBSIDIAN || 'obsidian',
    ['--remote-debugging-port=0', '--disable-gpu', '--ozone-platform=x11', '--user-data-dir=' + config],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: undefined,
        HOME: home,
        XDG_CONFIG_HOME: join(home, 'config'),
        XDG_CACHE_HOME: join(home, 'cache'),
        XDG_DATA_HOME: join(home, 'data'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  async function close() {
    if (child.exitCode === null && !child.signalCode) {
      child.kill()
      await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 1500))])
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    }
    rmSync(home, { force: true, recursive: true })
  }
  try {
    let log = ''
    child.stderr.on('data', (d) => {
      log += d
    })
    child.stdout.on('data', (d) => {
      log += d
    })
    for (let i = 0; i < 200 && !log.includes('ws://') && child.exitCode === null; i++)
      await new Promise((r) => setTimeout(r, 50))
    const url = log.match(/ws:\/\/[^\s]+/)?.[0]
    if (!url) throw Error(log)
    const browser = await chromium.connectOverCDP(url)
    const context = browser.contexts()[0]
    const page = context.pages()[0] || (await context.waitForEvent('page'))
    page.on('pageerror', (err) => console.error(err))
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 500))
    })
    await page
      .waitForFunction(() => window.app?.workspace?.layoutReady, undefined, { timeout: 15000 })
      .catch(() => {
        throw Error(log + ' ' + context.pages().map((p) => p.url()))
      })
    await page.bringToFront()
    await page.getByRole('button', { name: 'Trust author and enable plugins' }).click({ timeout: 5000 })
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    return { page, context, vault, close }
  } catch (e) {
    await close()
    throw e
  }
}
