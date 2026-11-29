import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { ReplayShot, ReplayShotAction } from '../../data/remote/database.types'
import { getReplayShotWorkspace, reviewReplayShot, setReplayShotFavourite } from '../../data/remote/replayService'
import { Icon } from '../../components/ui/Icon'
import { ReplayControls, ReplayOptions } from './ReplayControls'
import { downloadSavedShot } from './shotDownload'
import { ShotEditor } from './ShotEditor'
import { ShotCollection } from './ShotCollection'
import { replayBounds, type ShotBounds } from './shotTimeline'
import type { createReplayPlayback, PlaybackState } from './replayPlayback'

const boundsOf = (shot: ReplayShot): ShotBounds => ({ start: shot.effective_replay_start_ms, end: shot.effective_replay_end_ms })

export function ReplayShots({ userId, frameId, frameNumber, path, transport, playbackState,
  active, canReview, duration, position, sign, overlay, onReviewing, swipe, playingShots, onPlay, loop, options }: {
  userId: string; frameId: string; frameNumber: number; path: string
  transport: RefObject<ReturnType<typeof createReplayPlayback> | null>
  playbackState: PlaybackState; active: boolean; canReview: boolean
  duration: number; position: number; sign: () => Promise<string>
  overlay: HTMLDivElement | null; onReviewing: (reviewing: boolean) => void
  swipe: RefObject<((direction: number) => void) | null>
  playingShots: boolean; onPlay: () => void; loop: boolean; options: ReactNode
}) {
  const [shots, setShots] = useState<ReplayShot[] | null>(null)
  const [rejectedCount, setRejectedCount] = useState(0)
  const [favouritesAvailable, setFavouritesAvailable] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [mode, setMode] = useState<'view' | 'review' | 'edit'>('view')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [undo, setUndo] = useState<{ shot: ReplayShot; action: 'restore' | 'unaccept' }>()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const exporter = useRef<AbortController>(null)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getReplayShotWorkspace(userId, frameId, path, controller.signal).then(result => {
      if (controller.signal.aborted) return
      setShots(result.shots)
      setRejectedCount(result.rejectedCount)
      setFavouritesAvailable(result.favouritesAvailable)
    }).catch(() => {
      if (!controller.signal.aborted) setError('Shots could not be loaded.')
    })
    return () => controller.abort()
  }, [userId, frameId, path, attempt])
  useEffect(() => () => exporter.current?.abort(), [])

  const original = useMemo(() => shots?.toSorted((a, b) => a.shot_number - b.shot_number) ?? [], [shots])
  const ready = useMemo(() => original.filter(s => s.confidence === 'high' || s.accepted)
    .sort((a, b) => boundsOf(a).start - boundsOf(b).start || a.shot_number - b.shot_number), [original])
  const reviewing = mode !== 'view'
  const playlist = reviewing ? original : ready
  const current = playlist.find(shot => shot.candidate_key === selected)
  const index = current ? playlist.indexOf(current) : -1
  const outstanding = original.filter(shot => !shot.accepted).length
  const awaiting = original.filter(shot => shot.confidence === 'possible' && !shot.accepted).length
  const reviewed = original.length + rejectedCount - outstanding
  const total = original.length + rejectedCount
  const replayEnd = duration || Math.max(1, ...ready.map(shot => boundsOf(shot).end))

  const select = useCallback((shot: ReplayShot | undefined, play = true, repeat = mode === 'review' || loop) => {
    setSelected(shot?.candidate_key)
    if (!shot) { transport.current?.stop(); return }
    const bounds = boundsOf(shot)
    transport.current?.seek(bounds.start, play ? bounds.end : undefined, false, play && repeat ? bounds.start : undefined,
      mode === 'view' && ready.at(-1) !== shot ? () => swipe.current?.(1) : undefined)
  }, [transport, mode, loop, ready, swipe])

  useEffect(() => { onReviewing(reviewing) }, [onReviewing, reviewing])

  useEffect(() => {
    if (!active || (mode !== 'review' && (reviewing || !playingShots)) || (reviewing && busy)) return
    swipe.current = direction => {
      if (!direction) {
        if (current && mode === 'review') transport.current?.toggle(boundsOf(current), true)
        return
      }
      const shot = playlist[index < 0 ? 0 : index + direction]
      if (shot) select(shot)
    }
    return () => { swipe.current = null }
  }, [active, mode, reviewing, playingShots, busy, current, index, playlist, swipe, select, transport])

  useEffect(() => {
    if (active && playingShots && !reviewing && current) {
      transport.current?.setLoop(loop ? boundsOf(current).start : undefined)
    }
  }, [active, playingShots, reviewing, current, loop, transport])

  function startReview() {
    cancelExport()
    setMode('review')
    setMessage('')
    select(original.find(s => !s.accepted) ?? original[0], true, true)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  function finishReview() {
    setMode('view')
    setUndo(undefined)
    setMessage('')
    select(ready.find(s => s.candidate_key === selected) ?? ready[0], false)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  function reload() {
    transport.current?.stop()
    setError('')
    setMessage('')
    setShots(null)
    setUndo(undefined)
    setSelected(undefined)
    setMode('view')
    setAttempt(n => n + 1)
  }

  function advance(shot: ReplayShot) {
    const next = original.find(row => row.shot_number > shot.shot_number && !row.accepted)
    select(next ?? original.find(row => row.candidate_key !== shot.candidate_key && !row.accepted))
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  async function review(shot: ReplayShot, action: ReplayShotAction, bounds?: ShotBounds) {
    if (saving.current) return
    if (action === 'accept' && shot.accepted) {
      advance(shot)
      return
    }
    saving.current = true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const revision = await reviewReplayShot(userId, frameId, shot, action, bounds)
      const updated = { ...shot, revision }
      if (action === 'reject') {
        setUndo({ shot: updated, action: 'restore' })
        setRejectedCount(count => count + 1)
        setShots(rows => rows?.filter(row => row.candidate_key !== shot.candidate_key) ?? [])
        setMessage('Shot rejected.')
      } else if (action === 'restore') {
        setShots(rows => [...(rows ?? []), updated])
        setRejectedCount(count => Math.max(0, count - 1))
        setUndo(undefined)
        select(updated)
        setMessage('Shot restored.')
      } else if (action === 'unaccept') {
        const restored = { ...updated, accepted: false }
        setShots(rows => rows?.map(row => row.candidate_key === shot.candidate_key ? restored : row) ?? [])
        setUndo(undefined)
        select(restored)
        setMessage('Keep undone.')
      } else if (action === 'edit' && bounds) {
        const replay = replayBounds(shot, bounds)
        const edited = {
          ...updated, edit_needs_review: false,
          edited_source_start_ms: bounds.start, edited_source_end_ms: bounds.end,
          effective_replay_start_ms: replay.start, effective_replay_end_ms: replay.end,
        }
        setShots(rows => rows?.map(row => row.candidate_key === shot.candidate_key ? edited : row) ?? [])
        setUndo(previous => previous?.shot.candidate_key === shot.candidate_key ? { ...previous, shot: edited } : previous)
        setMode('review')
        transport.current?.seek(replay.start, replay.end, false, replay.start)
        setMessage('Shot boundaries saved.')
      } else if (action === 'accept') {
        setShots(rows => rows?.map(row => row.candidate_key === shot.candidate_key ? { ...updated, accepted: true } : row) ?? [])
        setUndo({ shot: updated, action: 'unaccept' })
        setMessage('Shot kept.')
      }
      if (action === 'accept' || action === 'reject') advance(shot)
      else requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The review change could not be confirmed.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function favourite(shot: ReplayShot) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const value = await setReplayShotFavourite(userId, frameId, shot, !shot.favourite)
      setShots(rows => rows?.map(row => row.candidate_key === shot.candidate_key ? { ...row, favourite: value } : row) ?? [])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update favourite.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function download(shot: ReplayShot, number: number) {
    if (exporter.current) return
    const controller = new AbortController()
    exporter.current = controller
    setExporting(true)
    setError('')
    try {
      await downloadSavedShot(userId, frameId, shot, `Pule_Frame_${frameNumber}_Shot_${number}.mp4`, controller.signal)
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not save this shot.')
    } finally {
      exporter.current = null
      if (!controller.signal.aborted) setExporting(false)
    }
  }

  function cancelExport() {
    exporter.current?.abort()
    setExporting(false)
  }

  const number = index + 1
  const bounds = current && boundsOf(current)
  const immersiveControls = active && overlay && playingShots && !reviewing && current && bounds && createPortal(
    <ReplayControls min={0} max={replayEnd} position={position} markers={ready.map(s => boundsOf(s).start)} selected={index}
      seek={ms => {
        if (ms >= bounds.start && ms < bounds.end) transport.current?.scrubPlayback(ms)
        else {
          const next = ready.reduce((nearest, candidate) =>
            Math.abs(boundsOf(candidate).start - ms) < Math.abs(boundsOf(nearest).start - ms) ? candidate : nearest)
          if (next !== current) select(next)
          else transport.current?.scrubPlayback(Math.max(bounds.start, Math.min(bounds.end - 1, ms)))
        }
      }}
      positionLabel={`Shot ${number} of ${playlist.length}`} playing={playbackState.playing} ready={playbackState.ready}
      previous={index > 0 ? () => select(playlist[index - 1]) : undefined}
      next={index < playlist.length - 1 ? () => select(playlist[index + 1]) : undefined}
      toggle={() => transport.current?.toggle(bounds, loop, index < playlist.length - 1 ? () => swipe.current?.(1) : undefined)}
      replay={() => select(current)}
      actions={<>
        {favouritesAvailable && <button type="button" className="replay-media-icon replay-favourite" disabled={busy}
          aria-label="Favourite shot" aria-pressed={!!current.favourite} onClick={() => void favourite(current)}>
          <Icon name="heart" />
        </button>}
        <button type="button" className="replay-media-icon" disabled={exporting}
          aria-label="Download shot" onClick={() => void download(current, number)}><Icon name="download" /></button>
        <ReplayOptions><button type="button" className="replay-small-restart" onClick={() => select(current)}>Replay shot</button>
          {options}{exporting && <button type="button" onClick={cancelExport}>Cancel download</button>}</ReplayOptions>
      </>}
      status={<>{exporting && <p role="status">Preparing shot…</p>}{error && <p role="alert">{error}</p>}</>} />, overlay)

  return <section hidden={!active || (playingShots && !reviewing)} className="replay-workspace" aria-label={reviewing ? 'Shot review' : 'Shots'}>
    {immersiveControls}
    {error && <div className="shot-feedback"><p role="alert">{error}</p>
      <button type="button" className="button button-secondary" disabled={busy} onClick={reload}>Reload shots</button></div>}
    {!shots && !error && <p role="status">Loading shots…</p>}
    {shots && !total && <p>No shots are available for this replay.</p>}
    {mode === 'edit' && current ? <ShotEditor key={current.candidate_key} shot={current} number={number} busy={busy}
      onScrub={ms => transport.current?.seek(ms, undefined, true)} onPreview={bounds => transport.current?.seek(bounds.start, bounds.end)}
      onSave={bounds => void review(current, 'edit', bounds)} onCancel={() => {
        select(current, true, true)
        setMode('review')
      }} /> : <>
      {!!total && <header className="shot-workspace-heading">
        <div>
          <h3 ref={heading} tabIndex={-1}>{reviewing ? 'Review shots' : 'Shot gallery'}</h3>
          <p>{reviewing ? `${reviewed} of ${total} reviewed` : `${ready.length} watchable${canReview && awaiting ? ` · ${awaiting} awaiting review` : ''}`}</p>
        </div>
        {reviewing && <button type="button" className="button button-secondary shot-review-done" disabled={busy} onClick={finishReview}>Done</button>}
        {canReview && !reviewing && !!original.length && <button type="button" className="button button-secondary"
          onClick={startReview}>{outstanding ? 'Review Shots' : 'Edit Shots'}</button>}
      </header>}

      {reviewing && <progress className="shot-review-progress" aria-label="Shot review progress" value={reviewed} max={total || 1} />}
      {current && reviewing && <p className="shot-review-position">
        Candidate {current.shot_number} <span>{current.accepted ? 'Kept' : current.confidence === 'high' ? 'High confidence' : 'Possible shot'}</span>
      </p>}
      {reviewing && current && <div className="shot-actions shot-review-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void review(current, 'accept')}>Keep</button>
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => void review(current, 'reject')}>Reject</button>
      </div>}
      {reviewing && !!shots?.length && <div className="shot-transport">
        <button type="button" className="button button-secondary" disabled={busy || index <= 0}
          onClick={() => select(playlist[index - 1])}>Previous</button>
        <button type="button" className="button" disabled={!playbackState.ready || !playlist.length}
          onClick={() => current ? transport.current?.toggle(boundsOf(current), reviewing) : select(playlist[0])}>
          {playbackState.playing ? 'Pause' : 'Play shot'}
        </button>
        <button type="button" className="button button-secondary" disabled={busy || index >= playlist.length - 1}
          onClick={() => select(playlist[index + 1])}>Next</button>
      </div>}

      {reviewing ? <>
        {current && <div className="shot-review-adjust"><button type="button" className="button button-secondary" disabled={busy || !playbackState.ready}
            onClick={() => { select(current, false); setMode('edit') }}>Adjust Clip</button>
        </div>}
        {!current && <p>{outstanding ? 'Choose Next to continue reviewing.' : 'All candidates have been reviewed.'}</p>}
        <div className="shot-review-finish">
          <p role="status">{message}</p>
          {undo && <button type="button" className="button button-secondary" disabled={busy}
            onClick={() => void review(undo.shot, undo.action)}>Undo</button>}
        </div>
      </> : <>
        {!!ready.length && active && <ShotCollection shots={ready} selected={selected}
          onSelect={shot => { onPlay(); select(shot) }} sign={sign} visible={!playingShots} />}
        {!!total && !ready.length && <p>No shots are ready to watch yet.</p>}
      </>}
    </>}
  </section>
}
