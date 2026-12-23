import type { Drawing } from './packed'

type Scale = Pick<Drawing, 'label' | 'unit' | 'values'>
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

// A few authors put the degree sign in every value instead of the unit field.
// Keep categorical and mixed scales entirely outside the number editor.
export function numericUnit({ values, unit }: Scale): string | undefined {
  const degrees = !unit && String(values[0]).endsWith('°')
  for (const value of values) {
    if (typeof value === 'number' && !degrees) continue
    const text = String(value).trim().replace('−', '-')
    if (degrees && !text.endsWith('°')) return
    const raw = degrees ? text.slice(0, -1).trimEnd() : text
    if (!decimal.test(raw) || !Number.isFinite(Number(raw))) return
  }
  return degrees ? '°' : unit
}

export function numberAt(d: Scale, index: number) {
  const v = d.values[index]
  return typeof v === 'number' ? v : parseFloat(v.replace('−', '-'))
}

// Search the actual samples. Their spacing can change near a discontinuity,
// and a diagram may be authored in descending order.
export function closestSetting(d: Scale, input: string, unit = numericUnit(d)) {
  if (unit === undefined) return
  let text = input.trim().replace('−', '-').replace(',', '.')
  if (unit && text.endsWith(unit)) text = text.slice(0, -unit.length).trimEnd()
  if (!decimal.test(text)) return
  const n = Number(text)
  if (!Number.isFinite(n)) return
  let best = 0
  let distance = Infinity
  for (let i = 0; i < d.values.length; i++) {
    const delta = Math.abs(numberAt(d, i) - n)
    if (delta === 0) return i
    if (delta < distance) {
      distance = delta
      best = i
    }
  }
  return best
}

function symbol(d: Scale) {
  return (
    d.label
      .trim()
      .replace(/\s*[=:]$/, '')
      .trim() || 'value'
  )
}

export function startFromAlias(d: Scale, alt: string | null) {
  if (!alt) return
  const split = alt.lastIndexOf('=')
  if (split < 0 || alt.slice(0, split).trim() !== symbol(d)) return
  return closestSetting(d, alt.slice(split + 1))
}

function quantity(text: string, unit: string) {
  return text + (unit && unit !== '°' ? ' ' : '') + unit
}

export function embedAt(d: Scale, path: string, index: number, width: number) {
  const unit = numericUnit(d)
  if (unit === undefined || /[\[\]|#^\r\n<>\\]/.test(path + symbol(d) + unit)) return
  const value = numberAt(d, index)
  if (closestSetting(d, String(value), unit) !== index) return
  const size = Number.isSafeInteger(width) && width > 0 ? '|' + width : ''
  return '![[' + path + '|' + symbol(d) + ' = ' + quantity(String(value), unit) + size + ']]'
}

export function difference(d: Scale, a: number, b: number, unit: string) {
  const delta = numberAt(d, b) - numberAt(d, a)
  if (!Number.isFinite(delta)) return ''
  // Suppress binary subtraction noise (e.g. 1.15 - 1.1).
  const sign = delta < 0 ? '−' : delta > 0 ? '+' : ''
  return quantity(sign + Number(Math.abs(delta).toPrecision(12)), unit)
}
