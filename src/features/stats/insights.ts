import { frameAnalytics, reconciledFrames, type FrameNight, type FrameObservation } from './frameAnalytics'
import { resultFor, type PersonalNight } from './performance'

type Measurement = { numerator: number; denominator: number; value: number | null }
type Period = { start: string; end: string }
const dayMs = 86_400_000
const dateKey = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const measure = (numerator: number, denominator: number, multiplier = 1): Measurement =>
  ({ numerator, denominator, value: denominator ? multiplier * numerator / denominator : null })

/** Adjacent, equal calendar windows. End dates are exclusive. */
export function comparisonPeriods(lastDate: string, days = 28): { recent: Period; previous: Period } {
  const last = Date.parse(lastDate + 'T00:00:00Z')
  if (!Number.isFinite(last) || dateKey(last) !== lastDate || !Number.isSafeInteger(days) || days < 1 || days > 3660)
    throw new RangeError('Invalid comparison period.')
  const end = last + dayMs
  const split = end - days * dayMs
  return { recent: { start: dateKey(split), end: dateKey(end) },
    previous: { start: dateKey(split - days * dayMs), end: dateKey(split) } }
}

export function periodInsights(nights: PersonalNight[], details: FrameNight[] | null, playerId: string, period: Period) {
  const selected = nights.filter(n => n.date !== null && n.date >= period.start && n.date < period.end
    && n.participants.some(player => player.player_id === playerId))
  const rooms = new Map(details?.map(n => [n.id, n]))
  const summary = frameAnalytics(selected, details, playerId)
  let wins = 0, losses = 0, draws = 0
  const frames = selected.flatMap(n => {
    const detail = rooms.get(n.id)
    const outcome = resultFor(n, playerId)
    if (outcome === 'W') wins++
    if (outcome === 'L') losses++
    if (outcome === 'D') draws++
    return detail?.detail_eligible ? detail.frames.filter(f => f.players.some(p => p.id === playerId)) : []
  })
  const frameRate = (rows: FrameObservation[]) => {
    const known = rows.filter(f => f.players.some(p => p.id === f.winner))
    return measure(known.filter(f => f.winner === playerId).length, known.length, 100)
  }
  const timed = frames.filter(f => f.elapsed_ms !== null && f.duration_quality === 'server_measured')
  const withFouls = (hasFoul: boolean) => frames.filter(f => {
    const count = f.players.find(p => p.id === playerId)?.fouls
    return count != null && (count > 0) === hasFoul
  })
  const phases: FrameObservation[][] = [[], [], []]
  for (const night of selected) {
    const ordered = reconciledFrames(night, rooms.get(night.id))
    if (!ordered || ordered.length < 3 || night.participants.length !== 2) continue
    ordered.forEach((frame, i) => {
      if (frame.players.some(p => p.id === playerId)) phases[Math.floor(i * 3 / ordered.length)].push(frame)
    })
  }
  return {
    period, nights: selected.length, wins, losses, draws,
    nightWinRate: measure(wins, wins + losses, 100),
    frameWinRate: frameRate(frames),
    foulsPerFrame: measure(summary.style.fouls ?? 0, summary.coverage.fouls),
    breakHold: measure(summary.breaks.hold.won, summary.breaks.hold.total, 100),
    breakSteal: measure(summary.breaks.steal.won, summary.breaks.steal.total, 100),
    withFouls: frameRate(withFouls(true)), withoutFouls: frameRate(withFouls(false)),
    durationBands: [
      { maxMinutesExclusive: 3, rate: frameRate(timed.filter(f => f.elapsed_ms! < 180_000)) },
      { maxMinutesExclusive: 6, rate: frameRate(timed.filter(f => f.elapsed_ms! >= 180_000 && f.elapsed_ms! < 360_000)) },
      { maxMinutesExclusive: null, rate: frameRate(timed.filter(f => f.elapsed_ms! >= 360_000)) },
    ],
    nightPhases: { early: frameRate(phases[0]), middle: frameRate(phases[1]), late: frameRate(phases[2]) },
    frameDataAvailable: details !== null,
  }
}

/** Keep the observation counts even when a difference should not be promoted as an insight. */
export function compareMeasurements(recent: Measurement, previous: Measurement, minimumSample = 8) {
  return { recent, previous, difference: recent.denominator >= minimumSample && previous.denominator >= minimumSample
    && recent.value !== null && previous.value !== null ? recent.value - previous.value : null }
}

export function personalInsightPeriods(nights: PersonalNight[], details: FrameNight[] | null, playerId: string, days = 28) {
  const latest = nights.reduce<string | null>((date, night) =>
    night.date && night.participants.some(player => player.player_id === playerId) && (!date || night.date > date) ? night.date : date, null)
  if (!latest) return null
  const { recent, previous } = comparisonPeriods(latest, days)
  return { recent: periodInsights(nights, details, playerId, recent), previous: periodInsights(nights, details, playerId, previous) }
}
