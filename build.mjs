import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
const common = { bundle: true, minify: true, target: 'es2020', legalComments: 'inline' }
const worker = await build({ ...common, entryPoints: ['src/worker.ts'], write: false })
const gif = await build({ ...common, entryPoints: ['src/gif-worker.ts'], write: false })
await build({
  ...common,
  banner: { js: '/*! gifenc\n' + readFileSync('node_modules/gifenc/LICENSE.md', 'utf8') + '*/' },
  entryPoints: ['src/main.ts'],
  format: 'cjs',
  outfile: 'main.js',
  external: ['obsidian', '@codemirror/view', '@codemirror/state', 'electron', 'node:*'],
  define: {
    GIF_WORKER: JSON.stringify(gif.outputFiles[0].text),
    WORKER_SOURCE: JSON.stringify(worker.outputFiles[0].text),
  },
})
