import { useEffect, useState } from 'react'
import type { MatchCameraStatus, SavedFrame } from '../../data/remote/database.types'
import { getMatchCamera, matchCameraLabels, requestMatchCamera } from './matchCameraService'

const disconnected: MatchCameraStatus = { state: 'disconnected' }

export function useMatchCameraController(userId: string, sessionId: string, enabled: boolean) {
  const [status, setStatus] = useState<MatchCameraStatus>(disconnected)
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState(() => {
    try { return localStorage.getItem(`pule:record-frame:${userId}`) !== 'off' } catch { return true }
  })
  useEffect(() => {
    if (!enabled) return
    let live = true
    let busy = false
    async function update() {
      if (busy || document.hidden) return
      busy = true
      try {
        const current = await getMatchCamera(userId, sessionId)
        if (live) setStatus(current ?? disconnected)
      } catch {
        if (live) setStatus(disconnected)
      } finally { busy = false }
    }
    void update()
    const timer = window.setInterval(update, 1500)
    return () => { live = false; window.clearInterval(timer) }
  }, [userId, sessionId, enabled])
  const ready = enabled && status.state === 'ready'
  return {
    ready, selected, notice, label: matchCameraLabels[status.state],
    frameId: 'frame_id' in status ? status.frame_id : null,
    select(value: boolean) {
      setSelected(value)
      try { localStorage.setItem(`pule:record-frame:${userId}`, value ? 'on' : 'off') } catch { /* Keep the selection for this page. */ }
    },
    async frameStarted(frame: SavedFrame | undefined) {
      setNotice('')
      if (status.state !== 'ready' || !ready || !selected || !frame) return
      try {
        const accepted = await requestMatchCamera(userId, sessionId, status.device_id, frame.id)
        if (accepted) return
      } catch { /* Scoring has already succeeded. */ }
      setNotice(`Could not request recording for frame ${frame.frame_number}.`)
    },
  }
}
