declare module 'gifenc' {
  export function quantize(data: Uint8Array, colors: number): number[][]
  export function applyPalette(data: Uint8Array, palette: number[][]): Uint8Array
  export function GIFEncoder(): {
    bytesView(): Uint8Array<ArrayBuffer>
    writeFrame(
      indices: Uint8Array,
      width: number,
      height: number,
      options: { palette: number[][]; delay: number; repeat: number },
    ): void
  }
}
