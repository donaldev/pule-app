import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { newInvitationToken } from '../../data/remote/identityService'
import { createMatchInvite, decideMatchInvite, getMatchInvites, getOpenMatchInvite, type InviteDecision, type InviteOverview } from '../../data/remote/matchInvitationService'

export function useMatchInvitations(userId: string, matchId: string, enabled: boolean) {
  const [overview, setOverview] = useState<InviteOverview | null>(null)
  const [error, setError] = useState('')
  const running = useRef(false)
  const refresh = useCallback(async () => {
    if (!enabled || running.current) return
    running.current = true
    try {
      const next = await getMatchInvites(userId, matchId)
      setOverview(next)
      setError('')
    } catch { setError('Invitations couldn’t be refreshed.') }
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
  return { overview, error, refresh }
}

type InvitationMethod = 'qr' | 'share' | 'email'
type InvitationChoice = { method: InvitationMethod; email?: string; player?: string }

export function CreateMatchInvitations({ userId, matchId, opponents, selectedOpponent, disabled, onChange }: {
  userId: string; matchId: string; opponents: InviteOverview['opponents']; selectedOpponent: string | null; disabled: boolean; onChange: () => void
}) {
  const [emailOpen, setEmailOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [generated, setGenerated] = useState<{ url: string; qr?: string; email?: string } | null>(null)
  const inFlight = useRef<{ choice: string; token: Awaited<ReturnType<typeof newInvitationToken>> } | null>(null)

  async function create(choice: InvitationChoice) {
    if (busy || disabled) return
    setBusy(true)
    setError('')
    setFeedback('')
    setGenerated(null)
    try {
      let token: string
      if (choice.email || choice.player) {
        const key = JSON.stringify(choice)
        if (inFlight.current?.choice !== key) inFlight.current = { choice: key, token: await newInvitationToken() }
        token = inFlight.current.token.token
        await createMatchInvite(userId, { p_session: matchId, p_token_hash: inFlight.current.token.hash, p_email: choice.email, p_player: choice.player })
      } else {
        token = await getOpenMatchInvite(userId, matchId)
      }
      const url = `${window.location.origin}/#/join/${token}`
      setGenerated({ url, email: choice.email })
      onChange()
      if (choice.method === 'qr') {
        const { default: qrcode } = await import('qrcode-generator')
        const code = qrcode(0, 'M')
        code.addData(url)
        code.make()
        setGenerated({ url, qr: code.createDataURL(5, 20) })
      }
      inFlight.current = null
    } catch (failure) {
      setError(failure instanceof Error && failure.message.includes('match_invitation_limit')
        ? 'You’ve reached today’s invite limit. Use an existing link or try again tomorrow.'
        : 'Couldn’t finish the invitation. Try again.')
    } finally { setBusy(false) }
  }

  function inviteEmail(event: FormEvent) {
    event.preventDefault()
    void create({ method: 'email', email: email.trim().toLowerCase() })
  }

  const selected = opponents.find(opponent => opponent.id === selectedOpponent)
  return <section className="invite-tools" aria-label="Invite players">
    {selected && !generated && <button className="button lobby-invite-action" disabled={disabled || busy}
      onClick={() => void create({ method: 'share', player: selected.id })}>Create link for {selected.name}</button>}
    {opponents.some(opponent => opponent.id !== selectedOpponent) && <section>
      <h3>Previous opponents</h3>
      <ul className="lobby-roster">{opponents.filter(opponent => opponent.id !== selectedOpponent).map(opponent => <li key={opponent.id}>
        <strong className="lobby-player">{opponent.name}</strong>
        <button className="button button-secondary lobby-invite-action" disabled={disabled || busy} aria-label={`Invite ${opponent.name}`}
          onClick={() => void create({ method: 'share', player: opponent.id })}>Invite</button>
      </li>)}</ul>
    </section>}
    <div className="invite-actions">
      <button className="button button-secondary" disabled={disabled || busy} onClick={() => void create({ method: 'qr' })}>Show QR code</button>
      <button className="button button-secondary" disabled={disabled || busy} onClick={() => void create({ method: 'share' })}>Share invitation link</button>
      <button className="button button-secondary" disabled={disabled || busy} aria-expanded={emailOpen} onClick={() => setEmailOpen(value => !value)}>Invite by email</button>
    </div>
    {emailOpen && <form onSubmit={inviteEmail}>
      <label>Recipient email<input type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
      <button className="button" disabled={disabled || busy}>Create email invitation</button>
    </form>}
    {busy && <p role="status">Preparing invitation…</p>}
    {generated && <section className="invite-share">
      {generated.qr && <img src={generated.qr} alt="Scan to request to join this match night" />}
      <label>Invitation link<input readOnly value={generated.url} onFocus={event => event.currentTarget.select()} /></label>
      <div className="invite-actions">
        {generated.email && <a className="button button-secondary" href={`mailto:${encodeURIComponent(generated.email).replace('%40', '@')}?subject=${encodeURIComponent('Join my Pule match night')}&body=${encodeURIComponent(generated.url)}`}>Open email app</a>}
        {!generated.email && typeof navigator.share === 'function' && <button className="button button-secondary" onClick={() => {
          void navigator.share({ title: 'Join my Pule match night', url: generated.url }).catch((failure: unknown) => {
            if (!(failure instanceof Error && failure.name === 'AbortError')) setFeedback('Share is unavailable. Copy the invitation link.')
          })
        }}>Share link</button>}
        {navigator.clipboard && <button className="button button-secondary" onClick={() => {
          void navigator.clipboard.writeText(generated.url).then(() => setFeedback('Link copied.')).catch(() => setFeedback('Select the link to copy it.'))
        }}>Copy link</button>}
      </div>
      {generated.email && <p className="annotation">Send the invitation from your email app.</p>}
      <p className="annotation">One person can use this link. Links expire 24 hours after creation.</p>
    </section>}
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export function MatchInviteRequests({ userId, matchId, overview, disabled, onChange, openLinks = false }: {
  userId: string; matchId: string; overview: InviteOverview | null; openLinks?: boolean; disabled: boolean; onChange: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const invites = (overview?.invites ?? []).filter(invite => (invite.state === 'issued' && invite.unrestricted) === openLinks)
  if (!invites.length && !error) return null
  async function decide(id: string, decision: InviteDecision) {
    if (busy || disabled) return
    setBusy(true)
    setError('')
    try { await decideMatchInvite(userId, matchId, id, decision) }
    catch { setError('Couldn’t update that invitation. Check its status and try again.') }
    finally { onChange(); setBusy(false) }
  }
  const list = <ul className="lobby-roster">{invites.map(invite => <li key={invite.id}>
    <span className="lobby-player"><strong>{invite.name ?? 'Open link'}</strong>
      {!openLinks && <small>{invite.state === 'requested' ? 'Request to join' : 'Invited · awaiting acceptance'}</small>}</span>
    {invite.state === 'requested' ? <div className="invite-request-actions">
      <button className="button" disabled={busy || disabled} aria-label={`Approve ${invite.name ?? 'request'}`} onClick={() => void decide(invite.id, 'approve')}>Approve</button>
      <button className="button button-secondary" disabled={busy || disabled} aria-label={`Decline ${invite.name ?? 'request'}`} onClick={() => void decide(invite.id, 'decline')}>Decline</button>
    </div> : <button className="text-button" disabled={busy || disabled} aria-label={`Revoke ${invite.name ?? 'open link'}`}
      onClick={() => void decide(invite.id, 'revoke')}>Revoke</button>}
  </li>)}</ul>
  const feedback = error && <p role="alert">{error}</p>
  return openLinks
    ? <details className="lobby-open-links"><summary>Manage open links</summary>{list}{feedback}</details>
    : <section className="lobby-panel lobby-invitations" aria-label="Invitations and join requests">
      <h2>Invitations and requests</h2>{list}{feedback}
    </section>
}
