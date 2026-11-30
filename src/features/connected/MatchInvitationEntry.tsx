import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { PageHeading } from '../../components/ui/Primitives'
import { matchLobbyPath } from '../../app/matchNavigation'
import { joinMatchNight, previewMatchJoin, type InvitationPreview } from '../../data/remote/matchInvitationService'

export function MatchInvitationEntry({ token, userId, signIn }: { token: string; userId?: string; signIn?: ReactNode }) {
  const [preview, setPreview] = useState<InvitationPreview | null>(null)
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    setPreview(await previewMatchJoin(token, userId))
    setFailure('')
  }, [token, userId])
  useEffect(() => { void refresh().catch(() => setFailure('Couldn’t load the join link.')) }, [refresh])
  useEffect(() => {
    if (preview?.status === 'joined' && window.location.hash === `#/join/${token}`) {
      window.location.replace(`#${matchLobbyPath(preview.match_id)}`)
    }
  }, [preview, token])

  async function join() {
    if (!userId || busy) return
    setBusy(true)
    setFailure('')
    try { setPreview(await joinMatchNight(userId, token)) }
    catch { setFailure('Couldn’t join the match. Check your connection and try again.') }
    finally { setBusy(false) }
  }

  return <section className="narrow-page match-lobby match-invite-entry">
    <PageHeading label="Play Together" title="Join match night" />
    {!preview && !failure && <p role="status">Opening match link…</p>}
    {preview?.status === 'open' && <>
      <section className="lobby-panel" aria-label="Match details">
        <h2>{preview.organizer ? `${preview.organizer}’s match night` : 'Match night'}</h2>
        <p>{preview.venue ?? 'Venue to be confirmed'}</p>
        <p className="annotation">Setting up</p>
      </section>
      {userId ? <button className="button lobby-primary" disabled={busy} onClick={() => void join()}>{busy ? 'Joining…' : 'Join match night'}</button> : signIn}
    </>}
    {preview?.status === 'joined' && <p role="status">Opening match night…</p>}
    {(preview?.status === 'invalid' || preview?.status === 'closed') && <>
      <p role="status">{preview.status === 'invalid' ? 'This join link isn’t available.' : 'You can’t join using this link.'}</p>
      <a className="back-link" href={userId ? '#/play' : '#/home'}>Back to {userId ? 'Play' : 'sign in'}</a>
    </>}
    {failure && <p role="alert">{failure} <button className="text-button" onClick={() => void refresh().catch(() => setFailure('Couldn’t load the join link.'))}>Check again</button></p>}
  </section>
}
