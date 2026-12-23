import { pack } from './packed'
import { compile } from './compiler'

self.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(data)
    const result = pack(compile(source))
    self.postMessage(result, {
      transfer: [
        result.shapes.data.buffer,
        result.shapes.offsets.buffer,
        ...result.frames.map((frame) => frame.buffer as ArrayBuffer),
      ],
    })
  } catch {
    self.postMessage(null)
  }
}
