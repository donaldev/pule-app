import { useEffect, useState } from 'react'
import { Icon } from '../../components/ui/Icon'
import { displayDate } from '../results/presentation'
import { frameAnalytics, type FrameNight } from './frameAnalytics'
import { compareMeasurements, personalInsightPeriods } from './insights'
import type { PersonalNight } from './performance'
import type { StatsSource } from './statsSource'

export function StatsHighlights({ source, nights, playerId, longest }: {
  source: StatsSource; nights: PersonalNight[]; playerId: string; longest: number | null
}) {
  const [frames, setFrames] = useState<FrameNight[] | null>(null)
  useEffect(() => {
    let active = true
    source.frames(playerId).then(rows => { if (active) setFrames(rows) }).catch(() => {})
    return () => { active = false }
  }, [source, playerId])

  const periods = personalInsightPeriods(nights, frames, playerId)
  const latestDate = periods ? new Date(Date.parse(periods.recent.period.end) - 86_400_000).toISOString().slice(0, 10) : null
  const candidates = periods ? ([
    ['nightWinRate', 'Night win rate', 'decisive nights'],
    ['frameWinRate', 'Frame win rate', 'recorded frames'],
    ['breakHold', 'Break hold', 'breaks with a recorded winner'],
    ['breakSteal', 'Break steal', 'opponent breaks with a recorded winner'],
    ['foulsPerFrame', 'Fouls per recorded frame', 'frames with recorded fouls'],
  ] as const).flatMap(([key, title, unit]) => {
    const comparison = compareMeasurements(periods.recent[key], periods.previous[key])
    const raw = comparison.difference
    const fouls = key === 'foulsPerFrame'
    if (raw === null || Math.abs(raw) < (fouls ? 0.1 : 5)) return []
    return [{ key, title, unit, ...comparison, change: raw, fouls, positive: fouls ? raw < 0 : raw > 0,
      weight: Math.abs(raw) * (fouls ? 50 : 1) }]
  }).sort((a, b) => b.weight - a.weight) : []
  const visible = [candidates.find(row => row.positive), candidates.find(row => !row.positive)]
    .filter(row => row !== undefined)

  const { records, breaks, coverage } = frameAnalytics(nights, frames, playerId)
  const nightIds = new Set(nights.map(night => night.id))
  const measuredWins = (frames ?? []).filter(night => night.detail_eligible && nightIds.has(night.id))
    .flatMap(night => night.frames)
    .filter(frame => frame.winner === playerId && frame.duration_quality === 'server_measured'
      && frame.elapsed_ms !== null && frame.elapsed_ms > 0)
  const fastest = measuredWins.reduce((best, frame) => Math.min(best, frame.elapsed_ms!), Infinity)
  const seconds = Math.round(fastest / 1000)
  const tendencies = [
    { label: 'Wins on your break', rate: breaks.hold },
    { label: 'Wins on the opponent’s break', rate: breaks.steal },
  ].filter(({ rate }) => rate.total >= 8 && rate.percent !== null)
  const achievements = [
    Number.isFinite(fastest) && { icon: 'clock' as const, label: 'Fastest measured win', value: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, note: `${measuredWins.length} timed wins` },
    !!records.biggestComeback && { icon: 'undo' as const, label: 'Biggest comeback', value: records.biggestComeback, note: `Frames behind · ${coverage.comebackNights} complete nights` },
    !!breaks.goldenBreaks && { icon: 'target' as const, label: 'Golden breaks', value: breaks.goldenBreaks, note: `${coverage.events} wins with a recorded win type` },
    longest !== null && longest > 1 && { icon: 'trophy' as const, label: 'Longest win streak', value: longest, note: 'Consecutive head-to-head wins' },
    !!records.mostFrames && { icon: 'chart' as const, label: 'Most frame wins in a night', value: records.mostFrames, note: `${coverage.nights} recorded nights` },
  ].filter(record => record !== false)

  return <>
    <section className="insight-section" aria-labelledby="personal-insights-title">
      <h2 id="personal-insights-title">What stands out</h2>
      {visible.length > 0 && periods ? <>

        <div className="insight-grid">{visible.map(row => {
          const maximum = row.fouls ? Math.max(1, row.recent.value!, row.previous.value!) : 100
          const format = (value: number) => row.fouls ? value.toFixed(2) : `${value.toFixed(1)}%`
          const relativeFouls = row.fouls && row.previous.value! > 0
            ? Math.round(Math.abs(row.change) / row.previous.value! * 100) : null
          const headline = row.fouls
            ? `${relativeFouls === null ? Math.abs(row.change).toFixed(2) : relativeFouls + '%'} ${row.change < 0 ? 'fewer' : 'more'} fouls per frame`
            : `${row.title} ${row.change > 0 ? 'up' : 'down'} ${Math.abs(row.change).toFixed(1)} points`
          return <article className="insight-card" key={row.key}>
            <h3>{headline}</h3>
            <dl className="insight-bars">{([['Recent', row.recent], ['Previous', row.previous]] as const).map(([label, measure]) =>
              <div key={label}>
                <dt>{label}</dt><dd>{format(measure.value!)} · {measure.numerator} / {measure.denominator}</dd>
                <meter aria-hidden="true" max={maximum} value={measure.value!} />
              </div>)}</dl>

          </article>
        })}</div>
        <details className="insight-method"><summary>How comparisons work</summary>
          <p>Equal 28-day periods ending {displayDate(latestDate)}. Each sample needs at least eight observations.</p>
          {visible.map(row => <p key={row.key}>{row.title}: {row.fouls ? 'fouls' : 'wins'} divided by {row.unit}.</p>)}
        </details>
      </> : <p className="stats-note">No clear recent change to highlight.</p>}
    </section>
    {tendencies.length > 0 && <section className="insight-section" aria-labelledby="break-tendencies-title">
      <h2 id="break-tendencies-title">Your break game</h2>
      <dl className="insight-card insight-bars insight-tendencies">{tendencies.map(({ label, rate }) => <div key={label}>
        <dt>{label}</dt><dd><strong>{Math.round(rate.percent!)}%</strong> <span>· {rate.won}/{rate.total}</span></dd>
        <meter aria-hidden="true" max={100} value={rate.percent!} />
      </div>)}</dl>
      <details className="insight-method"><summary>What counts</summary><p>Career frames with both the breaker and winner recorded.</p></details>
    </section>}
    {achievements.length > 0 && <section className="insight-section" aria-labelledby="personal-achievements-title">
      <h2 id="personal-achievements-title">Personal bests</h2>
      <dl className="insight-grid insight-records">{achievements.map(record => <div className="insight-card" key={record.label}>
        <Icon name={record.icon} size={18} /><dt>{record.label}</dt><dd className="insight-value" title={record.note}>{record.value}<span className="sr-only"> · {record.note}</span></dd>
      </div>)}</dl>
    </section>}
  </>
}
