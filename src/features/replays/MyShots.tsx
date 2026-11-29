import { PuleLoading } from '../../components/ui/PuleLoading'
import { useEffect, useRef, useState } from 'react'
import { Back } from '../../components/ui/Primitives'
import { listMyShots, signFrameReplay } from '../../data/remote/replayService'
import type { MyShot } from '../../data/remote/database.types'
import { displayDate } from '../results/presentation'
import { ReplayViewer } from './ReplayViewer'
import { ShotThumbnail } from './ShotThumbnail'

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
  return <ShotThumbnail image={image} duration={shot.effective_replay_end_ms - shot.effective_replay_start_ms} tileRef={tile} />
}

export function MyShots({ userId }: { userId: string }) {
  const [collection, setCollection] = useState<'favourites' | 'golden'>('favourites')
  const [shots, setShots] = useState<MyShot[]>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [playing, setPlaying] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const openedShot = useRef<string>(undefined)
  const gallery = useRef<HTMLUListElement>(null)
  function play(key: string | undefined) {
    setSelected(key)
    setPlaying(key)
  }
  useEffect(() => {
    if (!playing && selected && selected !== openedShot.current) gallery.current?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [playing, selected])
  useEffect(() => {
    const controller = new AbortController()
    listMyShots(userId, controller.signal, collection).then(rows => {
      if (!controller.signal.aborted) setShots(rows.toSorted((a, b) =>
        (b.occurred_on ?? '').localeCompare(a.occurred_on ?? '')))
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [userId, attempt, collection])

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
      {shots && <p aria-live="polite">{shots.length} {collection === 'golden' ? (shots.length === 1 ? 'golden break' : 'golden breaks') : (shots.length === 1 ? 'saved shot' : 'saved shots')}</p>}
    </header>
    <div className="replay-view-switch" role="group" aria-label="Shot collections">
      {(['favourites', 'golden'] as const).map(value => <button type="button" key={value}
        aria-pressed={collection === value} onClick={() => {
          if (value === collection) return
          setShots(undefined)
          setError(false)
          play(undefined)
          setCollection(value)
        }}>{value === 'golden' ? 'Golden Breaks' : 'Favourites'}</button>)}
    </div>
    {!shots && !error && <PuleLoading label="Loading shots" />}
    {error && <div role="alert"><p>My Shots could not be loaded.</p>
      <button type="button" className="button button-secondary"
        onClick={() => { setError(false); setAttempt(n => n + 1) }}>Try again</button>
    </div>}
    {shots?.length === 0 && <p className="my-replays-empty">{collection === 'golden' ? 'Golden-break wins with a single playable shot appear here.' : 'Favourite a shot from any replay to save it here.'}</p>}
    {!!shots?.length && <ul className="shot-collection" ref={gallery}>
      {shots.map(shot => <li key={keyOf(shot)}>
        <button type="button" aria-pressed={selected === keyOf(shot)} onClick={() => { openedShot.current = keyOf(shot); play(keyOf(shot)) }}>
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
      collection={{ shot: current, index, count: shots.length, navigate, favouriteChanged: favourite => {
        if (collection === 'golden' || favourite) {
          setShots(rows => rows?.map(shot => keyOf(shot) === keyOf(current) ? { ...shot, favourite } : shot))
          return
        }
        const rest = shots.filter(shot => keyOf(shot) !== keyOf(current))
        const next = rest[Math.min(index, rest.length - 1)]
        setShots(rest)
        play(next ? keyOf(next) : undefined)
      } }} />}
  </section>
}
