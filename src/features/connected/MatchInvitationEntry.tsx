import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { PageHeading } from '../../components/ui/Primitives'
import { matchLobbyPath } from '../../app/matchNavigation'
import { acceptMatchInvite, previewMatchInvite, type InvitationPreview } from '../../data/remote/matchInvitationService'
import { signOut } from '../auth/services/authService'

const unavailable = {
  invalid: 'This invitation isn’t available.',
  expired: 'This invitation has expired. Ask the organiser for a new link.',
  closed: 'This match night is no longer accepting players.',
  restricted: 'Sign in with the account this invitation was sent to.',
  declined: 'The organiser declined your request to join.',
  revoked: 'The organiser withdrew this invitation.',
}

export function MatchInvitationEntry({ token, userId, signIn }: { token: string; userId?: string; signIn?: ReactNode }) {
  const [preview, setPreview] = useState<InvitationPreview | null>(null)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    const result = await previewMatchInvite(token, userId)
    setPreview(result)
    setFailure('')
  }, [token, userId])
  useEffect(() => { void refresh().catch(() => setFailure('Couldn’t load the invitation.')) }, [refresh])
  useEffect(() => {
    if (preview?.status !== 'pending') return
    let fetching = false
    const poll = async () => {
      if (document.hidden || fetching) return
      fetching = true
      try { await refresh() } catch { /* Try again when visible or on the next poll. */ }
      finally { fetching = false }
    }
    const interval = window.setInterval(() => void poll(), 4000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [preview?.status, refresh])
  useEffect(() => {
    if (preview?.status === 'joined' && window.location.hash === `#/join/${token}`) {
      window.location.replace(`#${matchLobbyPath(preview.match_id)}`)
    }
  }, [preview, token])

  async function join() {
    if (!userId || busy) return
    setBusy(true)
    setFailure('')
    try {
      const result = await acceptMatchInvite(userId, token)
      setPreview(result.status === 'pending' ? { ...preview, status: 'pending' } : result)
    } catch { setFailure('Couldn’t join the match. Check your connection and try again.') }
    finally { setBusy(false) }
  }

  return <section className="narrow-page match-lobby match-invite-entry">
    <PageHeading label="Play Together" title="Match night invitation" />
    {!preview && !failure && <p role="status">Loading invitation…</p>}
    {preview && (preview.status === 'open' || preview.status === 'pending') && <>
      <section className="lobby-panel" aria-label="Match details">
        <h2>{preview.organizer ? `${preview.organizer}’s match night` : 'Match night'}</h2>
        <p>{preview.venue ?? 'Venue to be confirmed'}</p>
        <p className="annotation">Setting up</p>
      </section>
      {preview.status === 'pending' ? <p role="status">Request sent. Waiting for the organiser to approve you.</p>
        : userId ? <button className="button lobby-primary" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join match night'}</button>
          : signIn}
    </>}
    {preview?.status === 'joined' && <p role="status">Opening match night…</p>}
    {preview && preview.status in unavailable && <>
      <p role="status">{unavailable[preview.status as keyof typeof unavailable]}</p>
      {preview.status === 'restricted' && userId && <button className="button button-secondary" onClick={() => {
        void signOut().catch(() => setFailure('Couldn’t switch accounts. Try signing out from Account.'))
      }}>Switch account</button>}
      <a className="back-link" href={userId ? '#/play' : '#/home'}>Back to {userId ? 'Play' : 'sign in'}</a>
    </>}
    {failure && <p role="alert">{failure} <button className="text-button" onClick={() => void refresh().catch(() => setFailure('Couldn’t load the invitation.'))}>Check again</button></p>}
  </section>
}
