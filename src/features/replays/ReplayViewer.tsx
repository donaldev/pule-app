import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PuleLoading } from '../../components/ui/PuleLoading'
import { Icon } from '../../components/ui/Icon'
import { Modal } from '../../components/ui/Primitives'
import type { MyShot, ReplayMatch } from '../../data/remote/database.types'
import { removeFrameReplay } from '../../data/remote/recordingService'
import { downloadFrameReplay, getReplayTableCalibration, replayPlaybackLinkSeconds, setReplayShotFavourite, signFrameReplay } from '../../data/remote/replayService'
import { ReplayControls, ReplayOptions } from './ReplayControls'
import { useReplayZoom } from './useReplayZoom'
import { focusTransform, originalView, readReplayGeometry, tableRegion } from './tableFocus'
import type { Point } from './recordingGeometry'
import { replayHaptic, useReplayNotice } from './replayFeedback'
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
  const { notice, announce } = useReplayNotice()

  async function download() {
    setBusy(true)
    setError(false)
    announce('')
    try {
      await downloadFrameReplay(userId, replay)
      announce('Download started.')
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
    {(busy || notice) && <p role="status" className="replay-feedback">{busy ? 'Preparing download…' : notice}</p>}
    {error && <p role="alert" className="replay-download-error">Couldn’t start download. Try again.</p>}
  </div>
}

export function ReplayViewer({ userId, replay, description, onClose, onDeleted, collection, initialView = 'replay' }: {
  userId: string
  replay: PlayableReplay
  description?: string
  initialView?: 'replay' | 'shots'
  onClose: () => void
  onDeleted?: () => void
  collection?: { shot: MyShot; index: number; count: number; navigate: (direction: number) => void; favouriteChanged: (favourite: boolean) => void }
}) {
  const [showShots, setShowShots] = useState(initialView === 'shots')
  const [playingShots, setPlayingShots] = useState(false)
  const [loop, setLoop] = useState(false)
  const [slow, setSlow] = useState(false)
  const [muted, setMuted] = useState(false)
  const [tableFocus, setTableFocus] = useState(false)
  const [openedShots, setOpenedShots] = useState(initialView === 'shots')
  const [playback, setPlayback] = useState<PlaybackState>({ ready: false, playing: false, message: 'Opening replay…', error: '' })
  const transport = useRef<ReturnType<typeof createReplayPlayback> | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [region, setRegion] = useState<{ path: string; points: Point[] | null }>()
  const [original, setOriginal] = useState(false)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [reviewOverlay, setReviewOverlay] = useState<HTMLDivElement | null>(null)
  const [shotOverlay, setShotOverlay] = useState<HTMLDivElement | null>(null)
  const [aspect, setAspect] = useState<number>()
  const swipe = useRef<((direction: number) => void) | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const galleryScroll = useRef(0)
  const fullscreenButton = useRef<HTMLButtonElement>(null)
  const { immersive, controls, toggle: toggleFullscreen, reveal } = useImmersiveReplay(playback.playing && !reviewing, stage, fullscreenButton)
  const isReview = showShots && reviewing
  const gallery = showShots && !isReview && !playingShots
  const tablePoints = region?.path === replay.storage_path ? region.points : null
  const base = tablePoints && (isReview ? !original : tableFocus) && aspect && viewport.width && viewport.height
    ? focusTransform(tablePoints, viewport.width, viewport.height, aspect, isReview ? 1.4 : 1.18) : originalView
  const { transform, down, move, up, click, reset } = useReplayZoom(aspect, direction => {
    if (collection) navigateCollection(direction)
    else if (showShots) swipe.current?.(direction)
    reveal()
  }, isReview ? () => swipe.current?.(0) : reveal, base, viewport)
  const [collectionBusy, setCollectionBusy] = useState(false)
  const [collectionDownloading, setCollectionDownloading] = useState(false)
  const { notice: downloadNotice, announce } = useReplayNotice()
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
    if (gallery || region?.path === path) return
    const abort = new AbortController()
    void getReplayTableCalibration(userId, replay.frame_id, path, abort.signal).then(async calibration => {
      if (!calibration) return null
      const geometry = await readReplayGeometry(await sign(), abort.signal)
      return geometry && tableRegion(calibration, geometry)
    }).catch(() => null).then(points => {
      if (!abort.signal.aborted) setRegion({ path, points })
    })
    return () => abort.abort()
  }, [gallery, path, region?.path, replay.frame_id, sign, userId])

  useEffect(() => {
    if (!stage.current) return
    const observer = new ResizeObserver(([entry]) => setViewport({
      width: entry.contentRect.width, height: entry.contentRect.height,
    }))
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [])

  const rememberGallery = useCallback(() => {
    galleryScroll.current = stage.current?.closest('dialog')?.scrollTop ?? 0
  }, [])

  useLayoutEffect(() => {
    const dialog = stage.current?.closest('dialog')
    if (dialog) dialog.scrollTop = gallery ? galleryScroll.current : 0
  }, [gallery])

  const reviewMode = useCallback((value: boolean) => {
    if (value) { rememberGallery(); reset(); setPlayingShots(false) }
    setReviewing(value)
  }, [rememberGallery, reset])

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

  const collectionNavigation = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    collectionNavigation.current = collection && collection.index < collection.count - 1
      ? () => collection.navigate(1) : undefined
  }, [collection])
  const advanceCollection = collection && collection.index < collection.count - 1
    ? () => collectionNavigation.current?.() : undefined

  useEffect(() => {
    if (collectionStart !== undefined) {
      const next = collectionNavigation.current ? () => collectionNavigation.current?.() : undefined
      transport.current?.seek(collectionStart, collectionEnd, false, undefined, next)
    }
  }, [collectionStart, collectionEnd, collectionKey, sign])
  useEffect(() => {
    if (collectionStart !== undefined) transport.current?.setLoop(loop ? collectionStart : undefined)
  }, [collectionStart, collectionEnd, collectionKey, sign, loop])
  useEffect(() => {
    const element = video.current
    if (element) {
      const rate = slow && !isReview ? 0.5 : 1
      element.defaultPlaybackRate = rate
      element.playbackRate = rate
    }
  }, [slow, isReview, sign])
  useEffect(() => () => exportRequest.current?.abort(), [])

  async function collectionAction(changeFavourite: boolean) {
    if (!collection || collectionBusy) return
    const controller = new AbortController()
    exportRequest.current = controller
    setCollectionBusy(true)
    setCollectionDownloading(!changeFavourite)
    setCollectionError('')
    announce('')
    try {
      const { shot } = collection
      if (changeFavourite) {
        const value = await setReplayShotFavourite(userId, shot.frame_id, shot, !shot.favourite)
        replayHaptic()
        collection.favouriteChanged(value)
      } else {
        await downloadSavedShot(userId, shot.frame_id, shot,
          `Pule_Frame_${shot.frame_number}_Shot_${shot.shot_number}.mp4`, controller.signal)
        if (!controller.signal.aborted) announce('Download started.')
      }
    } catch (error) {
      if (!controller.signal.aborted) setCollectionError(error instanceof Error ? error.message : 'Could not update My Shots.')
    } finally {
      exportRequest.current = null
      if (!controller.signal.aborted) { setCollectionBusy(false); setCollectionDownloading(false) }
    }
  }

  function navigateCollection(direction: number) {
    if (!collectionBusy) { setCollectionError(''); collection?.navigate(direction) }
  }

  const toggleLoop = () => setLoop(value => !value)
  const options = <>
    <button type="button" aria-pressed={muted} onClick={() => setMuted(value => !value)}>Mute audio</button>
    {transform.scale > 1 && <button type="button" onClick={reset}>Reset zoom</button>}
  </>
  const collectionBounds = collection && { start: collectionStart!, end: collectionEnd! }
  const collectionControls = collection && collectionBounds && <ReplayControls
    min={collectionBounds.start} max={collectionBounds.end} position={position}
    positionLabel={`Shot ${collection.index + 1} of ${collection.count}`} shotTimeline
    shotDuration={collectionBounds.end - collectionBounds.start} loopEnabled={loop} onToggleLoop={toggleLoop} playing={playback.playing} ready={playback.ready}
    seek={ms => transport.current?.scrubPlayback(Math.min(ms, collectionBounds.end - 1))}
    previous={collection.index > 0 ? () => navigateCollection(-1) : undefined}
    next={collection.index + 1 < collection.count ? () => navigateCollection(1) : undefined}
    toggle={() => transport.current?.toggle(collectionBounds, loop, advanceCollection)}
    replay={() => transport.current?.seek(collectionBounds.start, collectionBounds.end, false, loop ? collectionBounds.start : undefined, advanceCollection)}
    actions={<>
      <button type="button" className="replay-media-icon replay-favourite" aria-pressed={!!collection.shot.favourite} aria-label={collection.shot.favourite ? "Remove favourite" : "Favourite shot"}
        disabled={collectionBusy} onClick={() => void collectionAction(true)}><Icon name="heart" /></button>
      <button type="button" className="replay-media-icon" aria-label="Download shot" aria-busy={collectionDownloading}
        disabled={collectionBusy} onClick={() => void collectionAction(false)}><Icon name="download" /></button>
      <ReplayOptions><button type="button" className="replay-small-restart" onClick={() =>
        transport.current?.seek(collectionBounds.start, collectionBounds.end, false, loop ? collectionBounds.start : undefined, advanceCollection)
      }>Replay shot</button>{options}</ReplayOptions>
    </>}
    status={<>{(collectionBusy || downloadNotice) && <p className="replay-feedback" role="status">
      {collectionDownloading ? 'Preparing download…' : collectionBusy ? 'Updating favourite…' : downloadNotice}</p>}{collectionError && <p role="alert">{collectionError}</p>}</>} />

  function openFullReplay() {
    if (gallery) rememberGallery()
    transport.current?.stop()
    setPlayingShots(false)
    setShowShots(false)
  }

  function openGallery() {
    if (immersive) void toggleFullscreen()
    transport.current?.stop()
    setPlayingShots(false)
    requestAnimationFrame(() => stage.current?.closest('.replay-player')
      ?.querySelector<HTMLButtonElement>('.shot-collection [aria-pressed="true"]')?.focus({ preventScroll: true }))
  }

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
    <Modal title={collection && description ? description : `Frame ${replay.frame_number} replay`} onClose={close} fullScreen>
      <div className={`replay-player${showShots ? ' replay-player-shots' : ''}`} data-finished={finished} data-review={isReview} data-gallery={gallery} data-viewer={!gallery && !isReview}>
        {!collection && !isReview && !playingShots && <div className="replay-view-switch" aria-label="Replay view" role="group">
          <button type="button" aria-pressed={!showShots} onClick={openFullReplay}>Full replay</button>
          <button type="button" aria-pressed={showShots} onClick={() => {
            transport.current?.stop()
            setPlayingShots(false)
            setOpenedShots(true)
            setShowShots(true)
          }}><Icon name="target" size={17} />Shots</button>
        </div>}
        <div className="replay-media" hidden={gallery}>
          <div className="replay-stage" ref={stage} data-immersive={immersive}
            data-controls={controls || !!playback.error}
            style={aspect ? { '--replay-aspect': aspect } as CSSProperties : undefined}
            onPointerMove={e => { if (!isReview && e.pointerType === 'mouse') reveal() }}
            onFocus={e => { if (!(e.target as HTMLElement).classList.contains('replay-gesture')) reveal() }}>
            <video ref={video} muted={muted} playsInline preload="metadata"
              onLoadedMetadata={e => {
                const v = e.currentTarget
                setDuration(Math.round(v.duration * 1000) || 0)
                if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight)
              }}
              style={!gallery ? { transform: `translate(${base.x + transform.x}px,${base.y + transform.y}px) scale(${base.scale * transform.scale})` } : undefined}
              onTimeUpdate={e => setPosition(Math.round(e.currentTarget.currentTime * 1000))}
              aria-label={`Frame ${replay.frame_number} replay`} />
            {!gallery && <button type="button" className="replay-gesture" aria-label={isReview ? "Play or pause candidate" : "Show playback controls"}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
              onClick={e => click(!e.detail)} />}
            {!gallery && <div className="replay-stage-tools">
              {isReview && transform.scale > 1 && <button type="button" className="replay-media-icon" aria-label="Reset zoom" onClick={reset}><Icon name="refresh" /></button>}
              {finished &&
                <button type="button" className="replay-media-icon replay-speed" aria-label={`Playback speed ${slow ? '0.5' : '1'} times`}
                  title={slow ? 'Switch to 1× speed' : 'Switch to 0.5× speed'}
                  aria-pressed={slow} onClick={() => setSlow(value => !value)}>{slow ? '0.5×' : '1×'}</button>}
              {tablePoints && <button type="button" className="replay-media-icon" aria-label="Table Focus"
                aria-pressed={isReview ? !original : tableFocus} title={isReview ? (!original ? 'Original view' : 'Table Focus') : (tableFocus ? 'Original view' : 'Table Focus')}
                onClick={() => {
                  reset()
                  if (isReview) setOriginal(value => !value)
                  else setTableFocus(value => !value)
                }}><Icon name="poolTable" /></button>}
              {finished && <button type="button" ref={fullscreenButton} className="replay-media-icon"
                aria-label={immersive ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => void toggleFullscreen()}>
                <Icon name={immersive ? 'exitFullscreen' : 'fullscreen'} />
              </button>}
            </div>}
            {playingShots && !isReview && <button type="button" className="replay-fullscreen-button replay-gallery-back"
              aria-label="Back to shot gallery" onClick={openGallery}><Icon name="back" /></button>}
            {isReview && <div className="review-video-controls" ref={setReviewOverlay} />}
            {(playback.message || playback.error) && <div className="replay-stage-status">
              {playback.message && (playback.message.startsWith('Tap Play') ? <p role="status">{playback.message}</p> : <PuleLoading label={playback.message} />)}
              {playback.error && <><p role="alert">{playback.error}</p>
                <button type="button" className="button" onClick={() => transport.current?.retry()}>Retry playback</button></>}
            </div>}
            {!gallery && !isReview && <div className="replay-overlay" ref={setShotOverlay} onPointerDown={reveal}>
              {collection ? collectionControls : !showShots && <ReplayControls max={duration} position={position}
                playing={playback.playing} ready={playback.ready}
                seek={ms => transport.current?.scrubPlayback(ms)}
                toggle={() => transport.current?.toggle({ start: 0, end: duration })}
                replay={() => transport.current?.seek(0, duration)}
                actions={<><ReplayDownload userId={userId} replay={replay} iconOnly />
                  <ReplayOptions>{options}{onDeleted && <button type="button" className="replay-destructive"
                    onClick={() => { if (immersive) void toggleFullscreen(); setRemovalMessage(''); setConfirmDelete(true) }}>Delete Replay</button>}</ReplayOptions>
                </>} />}
            </div>}
          </div>
        </div>
        {openedShots && <ReplayShots userId={userId} frameId={replay.frame_id} path={path} transport={transport}
          playbackState={playback} active={showShots} canReview={!!onDeleted}
          duration={duration} position={position} sign={sign} frameNumber={replay.frame_number}
          overlay={shotOverlay} reviewOverlay={reviewOverlay} onReviewing={reviewMode} swipe={swipe} playingShots={playingShots}
          onPlay={() => {
            rememberGallery()
            reveal()
            setPlayingShots(true)
            requestAnimationFrame(() => fullscreenButton.current?.focus({ preventScroll: true }))
          }} loop={loop} onToggleLoop={toggleLoop} options={options} onFullReplay={openFullReplay} />}
      </div>
    </Modal>
    {confirmDelete && <Modal title={`Delete replay for Frame ${replay.frame_number}?`} onClose={() => { if (!removing) setConfirmDelete(false) }}>
      <div className="replay-confirm">
        <p>This removes the video only. Your frame result and statistics stay unchanged.</p>
        <div className="connected-actions">
          <button className="button button-secondary" disabled={removing} onClick={() => setConfirmDelete(false)}>Keep replay</button>
          <button className="button button-secondary replay-destructive" disabled={removing} onClick={() => void remove()}>{removing ? 'Deleting…' : 'Delete video'}</button>
        </div>
        {removalMessage && <p role="alert">{removalMessage}</p>}
      </div>
    </Modal>}
  </>
}
