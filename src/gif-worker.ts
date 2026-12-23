import { GIFEncoder, quantize, applyPalette } from 'gifenc'

// Exactly one raster is in flight. All earlier images are compressed already.
const encoder = GIFEncoder()
const offsets: number[] = []
self.onmessage = ({ data }: MessageEvent) => {
  try {
    const { width, height, delay, pixels, last } = data
    const rgba = new Uint8Array(pixels)
    // Local palettes keep colours that appear only partway through the motion.
    const palette = quantize(rgba, 128)
    const indices = applyPalette(rgba, palette)
    offsets.push(encoder.bytesView().length)
    encoder.writeFrame(indices, width, height, { palette, delay, repeat: 0 })
    const bytes = encoder.bytesView()
    if (bytes.length > 8 * 1024 * 1024) throw Error('Animation too large')
    if (last) self.postMessage({ bytes, offsets }, { transfer: [bytes.buffer] })
    else self.postMessage(null)
  } catch {
    self.postMessage({ error: true })
  }
}
