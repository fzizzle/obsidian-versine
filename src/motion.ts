export const clamp = (x: number, last: number) => Math.min(last, Math.max(0, x))

// Phase is milliseconds into a round trip, independent of display refresh rate.
export function duration(count: number) {
  return Math.min(6000, Math.max(2000, count * 200))
}

export const hold = 300
const ramp = 150
export function playback(phase: number, last: number) {
  const ms = duration(last + 1)
  const half = ms + hold
  const t = phase % half
  const distance =
    t >= ms
      ? ms - ramp
      : t < ramp
        ? (t * t) / (2 * ramp)
        : t > ms - ramp
          ? ms - ramp - (ms - t) ** 2 / (2 * ramp)
          : t - ramp / 2
  const x = distance / (ms - ramp)
  return last * (phase % (2 * half) < half ? x : 1 - x)
}

export function phaseAt(position: number, last: number, reverse: boolean) {
  const ms = duration(last + 1)
  const length = ms - ramp
  const d = (length * position) / last
  const t =
    d < ramp / 2
      ? Math.sqrt(2 * ramp * d)
      : d > length - ramp / 2
        ? ms - Math.sqrt(2 * ramp * (length - d))
        : d + ramp / 2
  return reverse ? 2 * ms + hold - t : t
}

// Skip animation callbacks while the endpoint is held. With reduced motion,
// wake only for the next nearest setting, even through a direction change.
export function sleepUntilChange(phase: number, last: number, discrete: boolean) {
  const ms = duration(last + 1)
  const half = ms + hold
  const t = phase % half
  if (!discrete) return t < ms ? 0 : half - t
  // A half step rounds towards the larger setting, also on the return trip.
  const setting = Math.round(playback(phase, last))
  const current = phase % (2 * half) < half ? setting : last - setting
  const next = current === last ? half + phaseAt(0.5, last, false) : phaseAt(current + 0.5, last, false)
  return Math.max(0, next - t)
}
