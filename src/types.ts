export interface Shape {
  tag: string
  attrs: Record<string, string>
  text?: string
  parent: number
}

export interface Diagram {
  label: string
  values: (number | string)[]
  unit: string
  start: number
  width: number
  height: number
  shapes: Shape[]
  frames: Uint32Array[]
}
