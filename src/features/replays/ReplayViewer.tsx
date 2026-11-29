import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Icon } from '../../components/ui/Icon'
import { Modal } from '../../components/ui/Primitives'
import type { MyShot, ReplayMatch } from '../../data/remote/database.types'
import { removeFrameReplay } from '../../data/remote/recordingService'
import { downloadFrameReplay, getReplayTableCalibration, replayPlaybackLinkSeconds, setReplayShotFavourite, signFrameReplay } from '../../data/remote/replayService'
import { ImmersiveTransport } from './ImmersiveTransport'
import { useReplayZoom } from './useReplayZoom'
import { focusTransform, originalView, readReplayGeometry, tableRegion } from './tableFocus'
import type { Point } from './recordingGeometry'
import { downloadSavedShot } from './shotDownload'
import { ReplayShots } from './ReplayShots'
import { useImmersiveReplay } from './useImmersiveReplay'
import { createReplayPlayback, type PlaybackState } from './replayPlayback'

export type PlayableReplay = ReplayMatch & {
  frame_id: string
  frame_number: number
  storage_path: string
}

export function ReplayDownload({ userId, replay, iconOnly = false }: {
  userId: string
  replay: PlayableReplay
  iconOnly?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function download() {
    setBusy(true)
    setError(false)
    try {
      await downloadFrameReplay(userId, replay)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <div className="replay-download">
    <button type="button" className={iconOnly ? 'replay-icon-action' : 'button button-secondary replay-download-action'}
      aria-label={`Download replay for Frame ${replay.frame_number}`} disabled={busy} aria-busy={busy}
      onClick={() => void download()}>
      <Icon name="download" size={18} />{!iconOnly && (busy ? 'Preparing download…' : 'Download Replay')}
    </button>
    {error && <p role="alert" className="replay-download-error">Couldn’t start download. Try again.</p>}
  </div>
}

export function ReplayViewer({ userId, replay, description, onClose, onDeleted, collection }: {
  userId: string
  replay: PlayableReplay
  description?: string
  onClose: () => void
  onDeleted?: () => void
  collection?: { shot: MyShot; index: number; count: number; navigate: (direction: number) => void; removed: () => void }
}) {
  const [showShots, setShowShots] = useState(false)
  const [openedShots, setOpenedShots] = useState(false)
  const [playback, setPlayback] = useState<PlaybackState>({ ready: false, playing: false, message: 'Opening replay…', error: '' })
  const transport = useRef<ReturnType<typeof createReplayPlayback> | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [region, setRegion] = useState<{ path: string; points: Point[] | null }>()
  const [original, setOriginal] = useState(false)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [shotOverlay, setShotOverlay] = useState<HTMLDivElement | null>(null)
  const [aspect, setAspect] = useState<number>()
  const swipe = useRef<((direction: number) => void) | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  const { immersive, controls, toggle: toggleFullscreen, reveal, tap } = useImmersiveReplay(playback.playing, stage, fullscreenButton)
  const isReview = showShots && reviewing
  const tablePoints = region?.path === replay.storage_path ? region.points : null
  const base = isReview && tablePoints && !original && aspect && viewport.width && viewport.height
    ? focusTransform(tablePoints, viewport.width, viewport.height, aspect) : originalView
  const { transform, down, move, up, click, reset } = useReplayZoom(aspect, direction => {
    if (collection) navigateCollection(direction)
    else if (showShots) swipe.current?.(direction)
    reveal()
  }, isReview ? () => swipe.current?.(0) : tap, base)
  const [collectionBusy, setCollectionBusy] = useState(false)
  const [collectionError, setCollectionError] = useState('')
  const exportRequest = useRef<AbortController>(null)
  const collectionStart = collection?.shot.effective_replay_start_ms
  const collectionEnd = collection?.shot.effective_replay_end_ms
  const collectionKey = collection?.shot.candidate_key
  const finished = !isReview
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [removalMessage, setRemovalMessage] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const path = replay.storage_path
  const sign = useCallback(() => signFrameReplay(userId, { storage_path: path }), [userId, path])

  useEffect(() => {
    if (!isReview || region?.path === path) return
    const abort = new AbortController()
    void getReplayTableCalibration(userId, replay.frame_id, path, abort.signal).then(async calibration => {
      if (!calibration) return null
      const geometry = await readReplayGeometry(await sign(), abort.signal)
      return geometry && tableRegion(calibration, geometry)
    }).catch(() => null).then(points => {
      if (!abort.signal.aborted) setRegion({ path, points })
    })
    return () => abort.abort()
  }, [isReview, path, region?.path, replay.frame_id, sign, userId])

  useEffect(() => {
    if (!isReview || !stage.current) return
    const observer = new ResizeObserver(([entry]) => setViewport({
      width: entry.contentRect.width, height: entry.contentRect.height,
    }))
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [isReview])

  const reviewMode = useCallback((value: boolean) => {
    reset()
    setReviewing(value)
  }, [reset])

  useEffect(() => {
    const element = video.current!
    const controller = createReplayPlayback(element, sign,
      replayPlaybackLinkSeconds * 1000, setPlayback)
    transport.current = controller
    return () => {
      transport.current = null
      controller.destroy()
    }
  }, [sign])

  useEffect(() => {
    if (collectionStart !== undefined) transport.current?.seek(collectionStart, collectionEnd)
  }, [collectionStart, collectionEnd, collectionKey, sign])
  useEffect(() => () => exportRequest.current?.abort(), [])

  async function collectionAction(remove: boolean) {
    if (!collection || collectionBusy) return
    const controller = new AbortController()
    exportRequest.current = controller
    setCollectionBusy(true)
    setCollectionError('')
    try {
      const { shot } = collection
      if (remove) {
        await setReplayShotFavourite(userId, shot.frame_id, shot, false)
        collection.removed()
      } else {
        await downloadSavedShot(userId, shot.frame_id, shot,
          `Pule_Frame_${shot.frame_number}_Shot_${shot.shot_number}.mp4`, controller.signal)
      }
    } catch (error) {
      if (!controller.signal.aborted) setCollectionError(error instanceof Error ? error.message : 'Could not update My Shots.')
    } finally {
      exportRequest.current = null
      if (!controller.signal.aborted) setCollectionBusy(false)
    }
  }

  function navigateCollection(direction: number) {
    if (!collectionBusy) { reset(); setCollectionError(''); collection?.navigate(direction) }
  }

  const collectionControls = collection && <div className="replay-overlay-content">
    <label className="shot-range"><span>Shot timeline</span>
      <input type="range" min={collectionStart} max={collectionEnd}
        value={Math.min(collectionEnd!, Math.max(collectionStart!, position))}
        disabled={!playback.ready} onChange={e => transport.current?.seek(e.currentTarget.valueAsNumber, undefined, true)} />
    </label>
    <ImmersiveTransport position={`Shot ${collection.index + 1} of ${collection.count}`} playing={playback.playing}
      ready={playback.ready} previous={collection.index > 0 && !collectionBusy ? () => navigateCollection(-1) : undefined}
      next={collection.index + 1 < collection.count && !collectionBusy ? () => navigateCollection(1) : undefined}
      toggle={() => transport.current?.toggle({ start: collectionStart!, end: collectionEnd! })}
      replay={() => transport.current?.seek(collectionStart!, collectionEnd)} />
    <div className="shot-actions">
      <button type="button" className="button button-secondary" disabled={collectionBusy} onClick={() => void collectionAction(false)}>
        <Icon name="download" size={16} />Download shot
      </button>
      <button type="button" className="button button-secondary" disabled={collectionBusy} onClick={() => void collectionAction(true)}>Remove favourite</button>
    </div>
    {collectionBusy && <p role="status">Saving…</p>}
    {collectionError && <p role="alert">{collectionError}</p>}
  </div>

  function close() {
    if (immersive) { void toggleFullscreen(); return }
    transport.current?.stop()
    onClose()
  }

  async function remove() {
    setRemoving(true)
    setRemovalMessage('')
    try {
      await removeFrameReplay(userId, replay.frame_id, { path })
      onDeleted?.()
      close()
    } catch (reason) {
      setRemovalMessage(reason instanceof Error ? reason.message : 'Replay deletion could not be confirmed.')
    } finally {
      setRemoving(false)
    }
  }

  return <>
    <Modal title={`Frame ${replay.frame_number} replay`} onClose={close} fullScreen>
      <div className={`replay-player${showShots ? ' replay-player-shots' : ''}`} data-finished={finished} data-review={isReview}>
        {!collection && !isReview && <div className="replay-view-switch" aria-label="Replay view" role="group">
          <button type="button" aria-pressed={!showShots} onClick={() => { transport.current?.stop(); setShowShots(false) }}>Full replay</button>
          <button type="button" aria-pressed={showShots} onClick={() => {
            transport.current?.stop()
            setOpenedShots(true)
            setShowShots(true)
          }}>Shots</button>
        </div>}
        <div className="replay-media">
          {description && !isReview && <p className="replay-context">{description}</p>}
          <div className="replay-stage" ref={stage} data-immersive={immersive}
            data-controls={controls || !!playback.error}
            style={aspect ? { '--replay-aspect': aspect } as CSSProperties : undefined}
            onFocus={e => { if (!(e.target as HTMLElement).classList.contains('replay-gesture')) reveal() }}>
            <video ref={video} controls={!collection && !showShots && playback.ready && !immersive} controlsList="nofullscreen" playsInline preload="metadata"
              onLoadedMetadata={e => {
                const v = e.currentTarget
                setDuration(Math.round(v.duration * 1000) || 0)
                if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight)
              }}
              style={immersive || isReview ? { transform: `translate(${base.x + transform.x}px,${base.y + transform.y}px) scale(${base.scale * transform.scale})` } : undefined}
              onTimeUpdate={e => setPosition(Math.round(e.currentTarget.currentTime * 1000))}
              aria-label={`Frame ${replay.frame_number} replay`} />
            {(immersive || isReview) && <button type="button" className="replay-gesture" aria-label={isReview ? "Play or pause candidate" : "Show or hide playback controls"}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
              onClick={e => click(!e.detail)} />}
            {isReview && (tablePoints || transform.scale > 1) && <div className="review-zoom-controls">
              {tablePoints && <button type="button"
                onClick={() => { reset(); setOriginal(value => !value) }}>{original ? 'Table Focus' : 'Original view'}</button>}
              {transform.scale > 1 && <button type="button" onClick={reset}>Reset zoom</button>}
            </div>}
            {finished && <button type="button" ref={fullscreenButton} className="replay-fullscreen-button"
              aria-label={immersive ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => { reset(); void toggleFullscreen() }}>
              <Icon name={immersive ? 'exitFullscreen' : 'fullscreen'} />
              {!immersive && 'Fullscreen'}
            </button>}
            {immersive && transform.scale > 1 && <button type="button" className="replay-fullscreen-button replay-reset-zoom"
              onClick={() => { reset(); reveal() }}>Reset zoom</button>}
            {(playback.message || playback.error) && <div className="replay-stage-status">
              {playback.message && <p role="status">{playback.message}</p>}
              {playback.error && <><p role="alert">{playback.error}</p>
                <button type="button" className="button" onClick={() => transport.current?.retry()}>Retry playback</button></>}
            </div>}
            {immersive && <div className="replay-overlay" ref={setShotOverlay} onPointerDown={reveal}>
              {collection ? collectionControls : !showShots && <div className="replay-overlay-content">
                <label className="shot-range"><span>Replay timeline</span>
                  <input type="range" min={0} max={duration || 1} value={Math.min(position, duration)}
                    disabled={!playback.ready} onChange={e => transport.current?.seek(e.currentTarget.valueAsNumber, undefined, true)} />
                </label>
                <ImmersiveTransport playing={playback.playing} ready={playback.ready}
                  toggle={() => transport.current?.toggle({ start: 0, end: duration })}
                  replay={() => transport.current?.seek(0, duration)} />
                <div className="shot-actions"><ReplayDownload userId={userId} replay={replay} /></div>
              </div>}
            </div>}
          </div>
        </div>
        {openedShots && <ReplayShots userId={userId} frameId={replay.frame_id} path={path} transport={transport}
          playbackState={playback} active={showShots} canReview={!!onDeleted}
          duration={duration} position={position} sign={sign} frameNumber={replay.frame_number}
          overlay={shotOverlay} onReviewing={reviewMode} swipe={swipe} />}
        {collection && !immersive && collectionControls}
        {!collection && !showShots && <footer className="replay-player-actions">
          <ReplayDownload userId={userId} replay={replay} />
          {onDeleted && <button type="button" className="button button-secondary replay-delete"
            onClick={() => { setRemovalMessage(''); setConfirmDelete(true) }}>Delete Replay</button>}
        </footer>}
      </div>
    </Modal>
    {confirmDelete && <Modal title={`Delete replay for Frame ${replay.frame_number}?`} onClose={() => { if (!removing) setConfirmDelete(false) }}>
      <div className="replay-confirm">
        <p>This removes the video only. Your frame result and statistics stay unchanged.</p>
        <div className="connected-actions">
          <button className="button button-secondary" disabled={removing} onClick={() => setConfirmDelete(false)}>Keep replay</button>
          <button className="button removal-confirm" disabled={removing} onClick={() => void remove()}>{removing ? 'Deleting…' : 'Delete video'}</button>
        </div>
        {removalMessage && <p role="alert">{removalMessage}</p>}
      </div>
    </Modal>}
  </>
}
