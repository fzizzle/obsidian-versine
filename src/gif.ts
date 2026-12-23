import { Renderer } from './renderer'
import { duration, hold, playback } from './motion'
import type { Drawing } from './packed'
import type { StudyState } from './player'

declare const GIF_WORKER: string

export function schedule(count: number, state: StudyState) {
  const { a, b, speed } = state
  const loop = state.looping && a !== undefined && b !== undefined && a !== b
  const from = loop ? a : 0
  const to = loop ? b : count - 1
  const span = Math.abs(to - from)
  const ms = duration(span + 1)
  const steps = Math.min(150, Math.round(ms / speed / 50))
  // GIF timing is in hundredths of a second. Round cumulative time to keep
  // even a slow loop synchronized when a frame is not an exact multiple.
  const at = (i: number) => 10 * Math.round((i * ms) / (steps * speed * 10))
  return Array.from({ length: steps + 1 }, (_, i) => ({
    position: from + Math.sign(to - from) * playback((ms * i) / steps, span),
    delay: (i === steps ? at(1) : at(i + 1) - at(i)) + (i === 0 || i === steps ? hold / speed : 0),
  }))
}

interface Result {
  bytes: Uint8Array<ArrayBuffer>
  offsets: number[]
}

// Each compressed block is a complete image with its own colour table. Replay
// the interior blocks backwards, without decoding or rendering a second time.
export function assemble({ bytes, offsets }: Result) {
  const parts: BlobPart[] = [bytes]
  for (let i = offsets.length - 2; i > 0; i--) parts.push(bytes.subarray(offsets[i], offsets[i + 1]))
  parts.push(new Uint8Array([0x3b]))
  return new Blob(parts, { type: 'image/gif' })
}

export async function makeGif(
  doc: Document,
  diagram: Drawing,
  state: StudyState,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const frames = schedule(diagram.frames.length, state)
  const image = doc.createElement('img')
  const canvas = doc.createElement('canvas')
  const scale = Math.min(2, 800 / diagram.width, 640 / diagram.height)
  const width = (canvas.width = Math.max(1, Math.round(diagram.width * scale)))
  const height = (canvas.height = Math.max(1, Math.round(diagram.height * scale)))
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!ctx) throw Error('Canvas unavailable')
  const renderer = new Renderer(doc.createElement('div'), diagram)
  const svg = renderer.svg
  const serializer = new XMLSerializer()
  const url = URL.createObjectURL(new Blob([GIF_WORKER], { type: 'text/javascript' }))
  let worker: Worker
  try {
    worker = new Worker(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  let pending: ((error: Error) => void) | undefined
  const cancel = () => {
    image.removeAttribute('src')
    pending?.(new Error('Cancelled'))
    worker.terminate()
  }
  signal.addEventListener('abort', cancel, { once: true })
  const encode = (data: ImageData, delay: number, last: boolean) =>
    new Promise<Result | null>((resolve, reject) => {
      pending = reject
      worker.onmessage = ({ data }) => (data?.error ? reject(Error('Encoding failed')) : resolve(data))
      worker.onerror = worker.onmessageerror = () => reject(Error('Encoder unavailable'))
      worker.postMessage({ width, height, delay, last, pixels: data.data.buffer }, [data.data.buffer])
    })
  try {
    for (let i = 0; i < frames.length; i++) {
      signal.throwIfAborted()
      const frame = frames[i]
      renderer.draw(frame.position, false)
      // Give rasterization a bounded intrinsic size, even for an enormous canvas.
      if (!svg.hasAttribute('viewBox'))
        svg.setAttribute('viewBox', '0 0 ' + diagram.width + ' ' + diagram.height)
      svg.setAttribute('width', String(width))
      svg.setAttribute('height', String(height))
      svg.style.setProperty('--interactive-svg-paper', '#ffffff')
      const src = URL.createObjectURL(
        new Blob([serializer.serializeToString(svg)], { type: 'image/svg+xml' }),
      )
      try {
        image.src = src
        await image.decode()
        signal.throwIfAborted()
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(image, 0, 0, width, height)
      } finally {
        URL.revokeObjectURL(src)
      }
      const result = await encode(ctx.getImageData(0, 0, width, height), frame.delay, i === frames.length - 1)
      progress((i + 1) / frames.length)
      if (result) return assemble(result)
    }
    throw Error('No images')
  } finally {
    signal.removeEventListener('abort', cancel)
    worker.terminate()
    canvas.width = canvas.height = 0
    image.removeAttribute('src')
  }
}
