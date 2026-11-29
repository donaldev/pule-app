import { useEffect, useRef, useState } from 'react'
import { Back } from '../../components/ui/Primitives'
import { Icon } from '../../components/ui/Icon'
import { listMyShots, signFrameReplay } from '../../data/remote/replayService'
import type { MyShot } from '../../data/remote/database.types'
import { displayDate } from '../results/presentation'
import { ReplayViewer } from './ReplayViewer'
import { playbackTime } from './shotTimeline'

const keyOf = (shot: MyShot) => `${shot.frame_id}:${shot.candidate_key}`
let thumbnailWork = Promise.resolve()

function FavouriteThumbnail({ userId, shot }: { userId: string; shot: MyShot }) {
  const tile = useRef<HTMLSpanElement>(null)
  const [image, setImage] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      thumbnailWork = thumbnailWork.then(async () => {
        if (controller.signal.aborted) return
        const input = new AbortController()
        try {
          const { openShotThumbnails } = await import('./shotMedia')
          const source = await openShotThumbnails(await signFrameReplay(userId, shot),
            AbortSignal.any([controller.signal, input.signal, AbortSignal.timeout(15_000)]))
          const image = await source.get((shot.effective_replay_start_ms + shot.effective_replay_end_ms) / 2)
          if (!controller.signal.aborted) setImage(image)
        } finally {
          input.abort()
        }
      }).catch(() => { /* The shot remains playable if its thumbnail is unavailable. */ })
    })
    if (tile.current) observer.observe(tile.current)
    return () => { observer.disconnect(); controller.abort() }
  }, [userId, shot])
  return <span className="shot-tile-image my-shot-thumbnail" ref={tile}>
    {image && <img src={image} alt="" />}
    <span className="my-shot-play"><Icon name="play" size={19} /></span>
    <span className="my-shot-duration">{playbackTime(shot.effective_replay_end_ms - shot.effective_replay_start_ms)}</span>
  </span>
}

export function MyShots({ userId }: { userId: string }) {
  const [shots, setShots] = useState<MyShot[]>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [playing, setPlaying] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const gallery = useRef<HTMLUListElement>(null)
  function play(key: string | undefined) {
    setSelected(key)
    setPlaying(key)
  }
  useEffect(() => {
    if (!playing && selected) gallery.current?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [playing, selected])
  useEffect(() => {
    const controller = new AbortController()
    listMyShots(userId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setShots(rows.toSorted((a, b) =>
        (b.occurred_on ?? '').localeCompare(a.occurred_on ?? '')))
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [userId, attempt])

  const index = shots?.findIndex(shot => keyOf(shot) === playing) ?? -1
  const current = shots?.[index]
  function navigate(direction: number) {
    const next = shots?.[index + direction]
    if (next) play(keyOf(next))
  }

  return <section className="narrow-page my-replays my-shots">
    <Back to="/account">Account</Back>
    <header className="my-shots-heading">
      <h1>My Shots</h1>
      {shots && <p aria-live="polite">{shots.length} saved {shots.length === 1 ? 'shot' : 'shots'}</p>}
    </header>
    {!shots && !error && <p role="status">Loading favourite shots…</p>}
    {error && <div role="alert"><p>My Shots could not be loaded.</p>
      <button type="button" className="button button-secondary"
        onClick={() => { setError(false); setAttempt(n => n + 1) }}>Try again</button>
    </div>}
    {shots?.length === 0 && <p className="my-replays-empty">Favourite a shot from any replay to save it here.</p>}
    {!!shots?.length && <ul className="shot-collection" ref={gallery}>
      {shots.map(shot => <li key={keyOf(shot)}>
        <button type="button" aria-pressed={selected === keyOf(shot)} onClick={() => play(keyOf(shot))}>
          <FavouriteThumbnail userId={userId} shot={shot} />
          <span className="my-shot-context">
            <strong>{shot.venue_name}</strong>
            <span>Frame {shot.frame_number}{shot.opponent ? ` · vs ${shot.opponent}` : ''}</span>
            {shot.occurred_on && <time dateTime={shot.occurred_on}>{displayDate(shot.occurred_on)}</time>}
          </span>
        </button>
      </li>)}
    </ul>}
    {current && shots && <ReplayViewer userId={userId} replay={current} onClose={() => setPlaying(undefined)}
      description={[`Frame ${current.frame_number}`, current.opponent && `vs ${current.opponent}`, current.venue_name, displayDate(current.occurred_on)].filter(Boolean).join(' · ')}
      collection={{ shot: current, index, count: shots.length, navigate, removed: () => {
        const rest = shots.filter(shot => keyOf(shot) !== keyOf(current))
        const next = rest[Math.min(index, rest.length - 1)]
        setShots(rest)
        play(next ? keyOf(next) : undefined)
      } }} />}
  </section>
}
