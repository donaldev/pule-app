import { useEffect, useRef, useState } from 'react'

export function useReplayNotice() {
  const [notice, setNotice] = useState('')
  const timeout = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timeout.current), [])
  function announce(message: string) {
    clearTimeout(timeout.current)
    setNotice(message)
    if (message) timeout.current = setTimeout(() => setNotice(''), 3500)
  }
  return { notice, announce }
}

export function replayHaptic() {
  // Some browsers expose vibration but only permit it after a user gesture.
  try {
    if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(12)
  } catch {
    // Haptics should never interfere with a confirmed action.
  }
}
