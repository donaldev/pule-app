import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { MatchCameraState } from '../../data/remote/database.types'
import { matchCameraLabels, reportMatchCamera } from './matchCameraService'

type Clip = { id: string; url: string; extension: string; partial: boolean }
type Capture = { recorder: MediaRecorder; frame: string; partial: boolean }

export function MatchCamera({ userId, sessionId, open }: { userId: string; sessionId: string; open: boolean }) {
  const preview = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const device = useRef('')
  const capture = useRef<Capture | null>(null)
  const attempted = useRef(new Set<string>())
  const urls = useRef(new Set<string>())
  const mounted = useRef(false)
  const lastContact = useRef(0)
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [enabled, setEnabled] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [connection, setConnection] = useState('Waiting for camera')
  const [state, setState] = useState<MatchCameraState>('unavailable')
  const [clips, setClips] = useState<Clip[]>([])
  const [error, setError] = useState('')

  function stop(partial = false) {
    const current = capture.current
    if (!current || current.recorder.state === 'inactive') return
    current.partial ||= partial
    current.recorder.stop()
    setState('saving')
  }

  function start(frame: string) {
    const source = stream.current
    if (!source?.active || capture.current || attempted.current.has(frame)) return
    attempted.current.add(frame)
    const chunks: Blob[] = []
    try {
      const recorder = new MediaRecorder(source)
      const current: Capture = { recorder, frame, partial: false }
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data) }
      recorder.onerror = () => { current.partial = true; setError('The browser reported a recording error.') }
      recorder.onstop = () => {
        if (!mounted.current || capture.current !== current) return
        capture.current = null
        const type = recorder.mimeType || chunks[0]?.type || 'video/webm'
        const blob = new Blob(chunks, { type })
        if (blob.size) {
          const url = URL.createObjectURL(blob)
          urls.current.add(url)
          setClips(previous => [...previous, { id: frame, url, extension: type.includes('mp4') ? 'mp4' : 'webm', partial: current.partial }])
        } else setError('The browser produced an empty video.')
        setState(stream.current?.active ? 'ready' : 'unavailable')
      }
      recorder.start(1000)
      capture.current = current
      setState('recording')
    } catch {
      setError('The browser could not start recording.')
    }
  }

  function releaseCamera() {
    stream.current?.getTracks().forEach(track => track.stop())
    stream.current = null
    if (preview.current) preview.current.srcObject = null
  }

  async function enable(next: 'environment' | 'user') {
    if (!open || capture.current || switching) return
    setSwitching(true)
    setError('')
    setState('unavailable')
    releaseCamera()
    setEnabled(false)
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Camera recording requires a supported browser and HTTPS.')
      }
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: next } }, audio: false })
      if (!mounted.current || !preview.current) {
        opened.getTracks().forEach(track => track.stop())
        return
      }
      stream.current = opened
      preview.current.srcObject = opened
      for (const track of opened.getVideoTracks()) track.onended = () => {
        if (stream.current !== opened) return
        stop(true)
        releaseCamera()
        setEnabled(false)
        setState('unavailable')
        setConnection('Camera disconnected')
      }
      device.current ||= crypto.randomUUID()
      lastContact.current = performance.now()
      const facingMode = opened.getVideoTracks()[0]?.getSettings().facingMode
      setFacing(facingMode === 'user' || facingMode === 'environment' ? facingMode : next)
      setEnabled(true)
      setState('ready')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not enable the camera.')
    } finally {
      setSwitching(false)
    }
  }

  const heartbeat = useEffectEvent(async (isLive: () => boolean) => {
    const current = capture.current
    const reported = current ? current.recorder.state === 'recording' ? 'recording' : 'saving'
      : stream.current?.active && !document.hidden ? 'ready' : 'unavailable'
    try {
      const result = await reportMatchCamera(userId, sessionId, device.current, reported, current?.frame ?? null)
      if (!result || !isLive()) return
      if (result.state !== 'connected') {
        stop(true)
        setConnection(result.state === 'occupied' ? 'Another camera is connected' : 'Match closed')
        if (result.state === 'closed') {
          releaseCamera()
          setEnabled(false)
        }
        return
      }
      lastContact.current = performance.now()
      setConnection('Connected')
      if (capture.current && result.frame_id !== capture.current.frame) stop()
      else if (result.frame_id && document.visibilityState === 'visible') start(result.frame_id)
    } catch (reason) {
      if (!isLive()) return
      if (reason && typeof reason === 'object' && 'code' in reason && reason.code === '42501') {
        stop(true)
        releaseCamera()
        setEnabled(false)
        setConnection('Match connection closed')
        if (!capture.current) setState('unavailable')
      } else setConnection('Reconnecting…')
    }
  })

  const close = useEffectEvent(() => {
    stop()
    releaseCamera()
    setEnabled(false)
    setConnection('Match closed')
    if (!capture.current) setState('unavailable')
  })
  const interrupt = useEffectEvent(() => {
    if (document.hidden || !navigator.onLine) stop(true)
  })
  useEffect(() => {
    const check = () => interrupt()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('offline', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('offline', check)
    }
  }, [])
  useEffect(() => {
    if (!open) queueMicrotask(close)
  }, [open])
  useEffect(() => {
    if (!open || !enabled) return
    let live = true
    let busy = false
    const tick = async () => {
      if (performance.now() - lastContact.current >= 8000) stop(true)
      if (busy) return
      busy = true
      try { await heartbeat(() => live) } finally { busy = false }
    }
    void tick()
    const timer = window.setInterval(tick, 1200)
    return () => { live = false; window.clearInterval(timer) }
  }, [open, enabled])

  useEffect(() => {
    if (!open || !enabled || !navigator.wakeLock) return
    let live = true
    let lock: WakeLockSentinel | undefined
    let requesting = false
    async function keepAwake() {
      if (document.hidden || requesting || (lock && !lock.released)) return
      requesting = true
      try {
        const next = await navigator.wakeLock.request('screen')
        if (live) lock = next
        else await next.release()
      } catch { /* Some browsers and battery modes decline wake locks. */ }
      finally { requesting = false }
    }
    void keepAwake()
    document.addEventListener('visibilitychange', keepAwake)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', keepAwake)
      void lock?.release().catch(() => undefined)
    }
  }, [open, enabled])

  useEffect(() => {
    mounted.current = true
    const clips = urls.current
    const cleanup = () => {
      mounted.current = false
      const current = capture.current
      if (current?.recorder.state === 'recording') current.recorder.stop()
      capture.current = null
      stream.current?.getTracks().forEach(track => track.stop())
      stream.current = null
      for (const url of clips) URL.revokeObjectURL(url)
      clips.clear()
    }
    const pageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        stop(true)
        releaseCamera()
        setEnabled(false)
        setConnection('Camera disconnected')
        if (!capture.current) setState('unavailable')
      } else cleanup()
    }
    window.addEventListener('pagehide', pageHide)
    return () => { window.removeEventListener('pagehide', pageHide); cleanup() }
  }, [])

  return <section className="connected-section">
    <h2>Match camera</h2>
    {open && <>
      <p>Secure the phone where it can see the entire table and all six pockets. Leave it stationary and keep this page open throughout the match night.</p>
      <video ref={preview} autoPlay muted playsInline style={{ display: 'block', width: '100%', maxHeight: '55vh', objectFit: 'contain' }} />
      <div className="connected-actions">
        {!enabled && <button type="button" className="button" disabled={switching || state === 'saving'} onClick={() => void enable(facing)}>Enable camera</button>}
        {enabled && <button type="button" className="button button-secondary" disabled={switching || state !== 'ready'} onClick={() => void enable(facing === 'environment' ? 'user' : 'environment')}>Switch camera</button>}
        {state === 'recording' && <button type="button" className="button button-secondary" onClick={() => stop(true)}>Stop recording locally</button>}
      </div>
    </>}
    <p role="status">{connection} · {matchCameraLabels[state]}</p>
    {error && <p role="alert">{error}</p>}
    {clips.length > 0 && <ul>{clips.map((clip, index) => <li key={clip.id}>
      <a href={clip.url} download={`pule-frame-${clip.id}.${clip.extension}`}>Save video {index + 1}{clip.partial ? ' (partial)' : ''}</a>
    </li>)}</ul>}
  </section>
}
