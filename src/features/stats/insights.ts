import { frameAnalytics, reconciledFrames, type FrameNight, type FrameObservation } from './frameAnalytics'
import { resultFor, type PersonalNight } from './performance'

type Measurement = { numerator: number; denominator: number; value: number | null }
const measure = (numerator: number, denominator: number, multiplier = 1): Measurement =>
  ({ numerator, denominator, value: denominator ? multiplier * numerator / denominator : null })

export function periodInsights(selected: PersonalNight[], details: FrameNight[] | null, playerId: string) {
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
    nights: selected.length, wins, losses, draws,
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

/** Partition by recorded order. A same-day tie inside a window is harmless. */
export function personalInsightPeriods(nights: PersonalNight[], details: FrameNight[] | null, playerId: string) {
  const own = nights.filter(night => night.participants.some(player => player.player_id === playerId))
  if (own.length < 10 || own.some(night => !night.date)) return null
  const dates = new Map<string, PersonalNight[]>()
  for (const night of own) {
    const date = night.date!
    const sameDay = dates.get(date) ?? []
    sameDay.push(night)
    dates.set(date, sameDay)
  }
  const ordered: PersonalNight[] = []
  for (const date of [...dates.keys()].sort().reverse()) {
    const group = dates.get(date)!
    const split = [5, 10].some(boundary => ordered.length < boundary && ordered.length + group.length > boundary)
    if (split) {
      if (group.some(night => !night.instant) || new Set(group.map(night => Date.parse(night.instant!))).size !== group.length) return null
      group.sort((a,b) => Date.parse(b.instant!) - Date.parse(a.instant!))
    }
    ordered.push(...group)
    if (ordered.length >= 10) break
  }
  return { recent: periodInsights(ordered.slice(0, 5), details, playerId),
    previous: periodInsights(ordered.slice(5, 10), details, playerId) }
}
