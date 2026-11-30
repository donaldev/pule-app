import { useCallback, useEffect, useRef, useState } from 'react'
import { getJoinLobbyOverview, getMatchJoinLink, type JoinLobbyOverview } from '../../data/remote/matchInvitationService'

export function useJoinLobbyOverview(userId: string, matchId: string, enabled: boolean) {
  const [overview, setOverview] = useState<JoinLobbyOverview | null>(null)
  const running = useRef(false)
  const refresh = useCallback(async () => {
    if (!enabled || running.current) return
    running.current = true
    try { setOverview(await getJoinLobbyOverview(userId, matchId)) }
    catch { /* The next poll or a reload can refresh the roster. */ }
    finally { running.current = false }
  }, [userId, matchId, enabled])
  useEffect(() => {
    if (!enabled) return
    const check = () => { if (!document.hidden) void refresh() }
    check()
    const timer = window.setInterval(check, 5000)
    document.addEventListener('visibilitychange', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.clearInterval(timer)
    }
  }, [enabled, refresh])
  return overview
}

export function MatchJoinSharing({ userId, matchId, disabled, selectedOpponent }: {
  userId: string; matchId: string; disabled: boolean; selectedOpponent?: string | null
}) {
  const [url, setUrl] = useState('')
  const [qr, setQr] = useState('')
  const [linkVisible, setLinkVisible] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [retry, setRetry] = useState(0)
  const linkField = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let live = true
    getMatchJoinLink(userId, matchId).then(token => {
      if (live) setUrl(`${window.location.origin}/#/join/${token}`)
    }).catch(() => { if (live) setError('The join link couldn’t be loaded.') })
    return () => { live = false }
  }, [userId, matchId, retry])

  async function showQr() {
    setError('')
    if (qr) { setQr(''); return }
    try {
      const { default: qrcode } = await import('qrcode-generator')
      const code = qrcode(0, 'M')
      code.addData(url)
      code.make()
      setQr(code.createDataURL(5, 20))
    } catch { setError('The QR code couldn’t be opened. You can still copy the join link.') }
  }
  function revealLink() {
    setLinkVisible(true)
    requestAnimationFrame(() => { linkField.current?.focus(); linkField.current?.select() })
  }
  async function copy() {
    if (!navigator.clipboard) { revealLink(); return }
    try { await navigator.clipboard.writeText(url); setFeedback('Join link copied.') }
    catch { revealLink() }
  }
  function share() {
    if (typeof navigator.share !== 'function') { revealLink(); return }
    void navigator.share({ title: 'Join my Pule match night', url }).catch((failure: unknown) => {
      if (!(failure instanceof Error && failure.name === 'AbortError')) revealLink()
    })
  }
  const email = url ? `mailto:?subject=${encodeURIComponent('Join my Pule match night')}&body=${encodeURIComponent(url)}` : ''
  return <section className="invite-tools" aria-label="Share match link">
    {selectedOpponent && <h3>Share with {selectedOpponent}</h3>}
    <div className="invite-actions">
      <button className="button button-secondary" disabled={!url || disabled} aria-expanded={!!qr} onClick={() => void showQr()}>{qr ? 'Hide QR code' : 'Show QR code'}</button>
      <button className="button button-secondary" disabled={!url || disabled} onClick={share}>Share link</button>
      {url && !disabled && <a className="button button-secondary" href={email}>Send by email</a>}
      <button className="button button-secondary" disabled={!url || disabled} onClick={() => void copy()}>Copy link</button>
    </div>
    {qr && <section className="invite-share"><img src={qr} alt="Scan to join this match night" /></section>}
    {linkVisible && <label>Join link<input ref={linkField} readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>}
    {!url && !error && <p className="annotation" role="status">Opening join link…</p>}
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error} {!url && <button className="text-button" onClick={() => {
      setError('')
      setRetry(value => value + 1)
    }}>Try again</button>}</p>}
  </section>
}
