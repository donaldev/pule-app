import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../components/ui/Icon'
import { Modal, PageHeading } from '../../components/ui/Primitives'
import { PuleLoading } from '../../components/ui/PuleLoading'
import { matchLobbyPath } from '../../app/matchNavigation'
import { addLobbyGuest, getMatchLobby, listPlayNights, openMatchLobby, saveLobbyChange, type MatchLobby, type PlayNight } from '../../data/remote/matchLobbyService'
import { CreateMatchInvitations, MatchInviteRequests, useMatchInvitations } from './MatchInvitations'
import type { ConnectedGame } from './useConnectedGame'

function lobbyError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('session_revision_conflict') || message.includes('draft_breaker_changed')) return 'This match changed elsewhere. Check the latest setup and try again.'
  if (message.includes('guest_email_unavailable')) return 'This email can’t be used for a new guest. If they’re one of your saved guests, choose them from the list.'
  if (message.includes('guest_unavailable')) return 'This guest is no longer available to add.'
  if (message.includes('verified_email')) return 'Confirm your account email before setting up a match.'
  if (message.includes('session_access_denied')) return 'This match night is unavailable or has been discarded.'
  return 'We couldn’t confirm that change. Check the latest setup before trying again.'
}

export function PlayNights({ game }: { game: ConnectedGame }) {
  const [nights, setNights] = useState<PlayNight[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const operation = useRef<string | null>(null)
  const request = useCallback(async () => {
    setError('')
    try { setNights(await listPlayNights(game.userId)) }
    catch { setError('Saved match nights couldn’t be loaded.') }
  }, [game.userId])
  useEffect(() => { void request() }, [request])
  const draft = nights?.find(night => night.status === 'draft')
  const independent = nights?.filter(night => night.status === 'active') ?? []
  const legacy = game.sessions.filter(night => night.status === 'active')
  async function open() {
    const origin = window.location.hash
    setBusy(true)
    setError('')
    try {
      operation.current ??= crypto.randomUUID()
      const id = await openMatchLobby(game.userId, operation.current)
      if (window.location.hash === origin) window.location.hash = matchLobbyPath(id)
    } catch (failure) { setError(lobbyError(failure)) }
    finally { setBusy(false) }
  }
  return <section className="narrow-page match-lobby">
    <PageHeading label="Play" title="New match night" />
    {draft ? <a className="button lobby-primary" href={`#${matchLobbyPath(draft.id)}`}>Continue match setup <Icon name="arrow" size={18} /></a>
      : nights && <button className="button lobby-primary" disabled={busy || !game.ready || !!game.intent || game.busy} onClick={() => void open()}>
        {busy ? 'Opening match night…' : 'Set up a match night'} <Icon name="arrow" size={18} />
      </button>}
    {game.intent && <p className="annotation">An action still needs checking. <a href="#/account">Open save recovery</a></p>}
    {!nights && !error && <PuleLoading label="Loading match nights" />}
    {error && <p role="alert">{error} {!nights && <button className="text-button" onClick={() => void request()}>Try again</button>}</p>}
    {!draft && nights && !independent.length && !legacy.length && <p className="annotation">Add who’s playing, choose a venue and pick the first breaker.</p>}
    {(independent.length > 0 || legacy.length > 0) && <section className="lobby-panel">
      <h2>In progress</h2>
      {[...independent, ...legacy.map(night => ({ id: night.id, venue: game.options?.venues.find(v => v.id === night.venue_id)?.display_name }))].map(night =>
        <a key={night.id} className="connected-match-row" href={`#/session/${night.id}`}>
          <span><strong>Resume match night</strong>{night.venue && <small className="annotation">{night.venue}</small>}</span>
          <Icon name="arrow" size={18} />
        </a>)}
    </section>}
  </section>
}

type Change = Parameters<typeof saveLobbyChange>[1]
type DraftChange = Pick<Change, 'p_action' | 'p_player' | 'p_venue'>

function initials(name: string) {
  return name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toLocaleUpperCase()
}

export function MatchLobbyView({ game, id }: { game: ConnectedGame; id: string }) {
  const [lobby, setLobby] = useState<MatchLobby | null>(null)
  const [pending, setPending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savedMessage, setSavedMessage] = useState('')
  const [adding, setAdding] = useState(false)
  const [addingVenue, setAddingVenue] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [guestName, setGuestName] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  const [venueName, setVenueName] = useState('')
  const fetchLobby = useCallback(async () => {
    const data = await getMatchLobby(game.userId, id)
    if (data.match.session.status !== 'draft') {
      if (window.location.hash === `#${matchLobbyPath(id)}`) window.location.replace(`#/session/${id}`)
      return
    }
    setLobby(data)
  }, [id, game.userId])
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try { await fetchLobby() }
    catch (failure) { setError(lobbyError(failure)) }
    finally { setLoading(false) }
  }, [fetchLobby])
  useEffect(() => { void load() }, [load])

  const match = lobby?.match
  const invitations = useMatchInvitations(game.userId, id, lobby?.can_manage === true)
  useEffect(() => {
    const status = invitations.overview
    if (pending || !match || !status) return
    if (status.revision > match.session.revision || status.status !== 'draft') {
      void fetchLobby().catch(failure => setError(lobbyError(failure)))
    }
  }, [fetchLobby, invitations.overview, match, pending])

  const locked = !lobby?.can_manage || pending || loading || game.busy || !game.ready || !!game.intent
  async function save(run: (operation: string, revision: number) => Promise<unknown>, onSaved?: () => void) {
    if (!match || locked) return
    setPending(true)
    setError('')
    setSavedMessage('')
    try {
      await run(crypto.randomUUID(), match.session.revision)
      if (onSaved) onSaved()
      else {
        await fetchLobby()
        setSavedMessage('Match setup saved.')
      }
    } catch (failure) {
      try { await fetchLobby() } catch { /* The saved match can be reopened from Play. */ }
      setError(lobbyError(failure))
    } finally { setPending(false) }
  }
  function change(request: DraftChange, done?: () => void) {
    return save(async (operation, revision) => {
      try {
        await saveLobbyChange(game.userId, { ...request, p_operation: operation, p_session: id, p_expected_revision: revision })
      } catch (failure) {
        if (request.p_action !== 'cancel') throw failure
        // An acknowledgement can be lost after the draft has been discarded.
        const available = await listPlayNights(game.userId)
        if (available.some(night => night.id === id)) throw failure
      }
    }, done)
  }
  function addGuest(event: FormEvent) {
    event.preventDefault()
    void save((operation, revision) => addLobbyGuest(game.userId, {
      p_operation: operation, p_session: id, p_expected_revision: revision, p_name: guestName, p_email: guestEmail,
    }), () => {
      setAdding(false)
      setGuestName('')
      setGuestEmail('')
      void load()
    })
  }
  async function start() {
    if (!match?.session.initial_breaker_id || locked) return
    const ok = await game.scoring('start_match_night', {
      p_session: id, p_breaker: match.session.initial_breaker_id, p_expected_revision: match.session.revision,
    })
    if (!ok) {
      try { await fetchLobby() } catch { /* Scoring recovery remains available in Account. */ }
      setError('The match could not be started. Check the saved setup before trying again.')
    }
  }
  if (!lobby || !match) return <section className="narrow-page match-lobby">
    <PageHeading label="Play" title="New match night" />
    {loading ? <PuleLoading label="Loading saved match setup" /> : <>
      <p role="alert">{error}</p>
      <button className="button button-secondary" onClick={() => void load()}>Try again</button>
      <a className="back-link" href="#/play">Back to Play</a>
    </>}
  </section>

  const { participants, session } = match
  const own = game.matchupCatalog?.player_id
  const venueChoices = [...new Set([...(session.venue_name ? [session.venue_name] : []), ...lobby.venues])]
  const guests = lobby.previous_guests.filter(guest => !participants.some(player => player.player_id === guest.id))
  const ready = participants.length >= 2 && !!session.venue_name && !!session.initial_breaker_id
  return <section className="narrow-page match-lobby">
    <PageHeading label="Play" title="New match night" />
    <section className="lobby-panel" aria-labelledby="lobby-roster-title">
      <h2 id="lobby-roster-title">Tonight’s players</h2>
      <ul className="lobby-roster">{participants.map(player => {
        const identity = lobby.players.find(person => person.id === player.player_id)
        const you = player.player_id === own
        const status = identity?.organizer ? (you ? 'Organiser · You' : 'Organiser') : you ? 'You' : identity?.registered ? 'Registered player' : 'Guest'
        return <li key={player.player_id}>
          <span className="lobby-initials" aria-hidden="true">{initials(player.display_name)}</span>
          <span className="lobby-player"><strong>{player.display_name}</strong><small>{status}</small></span>
          {lobby.can_manage && !identity?.organizer && <button className="text-button" disabled={locked}
            aria-label={`Remove ${player.display_name}`} onClick={() => void change({ p_action: 'remove', p_player: player.player_id })}>Remove</button>}
        </li>
      })}</ul>
      {lobby.can_manage && <button className="button button-secondary" disabled={locked} onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add player</button>}
      {participants.length < 2 && <p className="annotation">{lobby.can_manage ? 'Invite a player or add a guest to get started.' : 'Waiting for the organiser to add a player.'}</p>}
    </section>

    {lobby.can_manage && <MatchInviteRequests userId={game.userId} matchId={id}
      overview={invitations.overview} disabled={locked} onChange={() => void invitations.refresh()} />}
    {invitations.error && <p className="annotation" role="status">{invitations.error}</p>}

    <section className="lobby-panel lobby-settings" aria-label="Match details">
      <div><label htmlFor="lobby-venue">Venue</label>
        {lobby.can_manage ? <div className="lobby-venue">
          {venueChoices.length > 0 ? <select id="lobby-venue" value={session.venue_name ?? ''} disabled={locked}
            onChange={event => void change({ p_action: 'venue', p_venue: event.target.value })}>
            <option value="" disabled>Choose a venue</option>
            {venueChoices.map(venue => <option key={venue}>{venue}</option>)}
          </select> : <span id="lobby-venue" className="annotation">No venue selected</span>}
          <button className="text-button" disabled={locked} onClick={() => setAddingVenue(true)}>Add venue</button>
        </div> : <p id="lobby-venue">{session.venue_name ?? 'To be chosen'}</p>}
      </div>
      <div><label htmlFor="lobby-breaker">First breaker</label>
        {lobby.can_manage ? <select id="lobby-breaker" value={session.initial_breaker_id ?? ''} disabled={locked}
          onChange={event => void change({ p_action: 'breaker', p_player: event.target.value })}>
          <option value="" disabled>Choose a player</option>
          {participants.map(player => <option key={player.player_id} value={player.player_id}>{player.display_name}</option>)}
        </select> : <p id="lobby-breaker">{participants.find(player => player.player_id === session.initial_breaker_id)?.display_name ?? 'To be chosen'}</p>}
      </div>
    </section>
    {lobby.can_manage && <button className="button lobby-primary" disabled={!ready || locked} onClick={() => void start()}>
      <Icon name="play" size={18} /> Start match night
    </button>}
    {lobby.can_manage && !ready && <p className="annotation">Choose at least two players, a venue and the first breaker to start.</p>}
    {error && !adding && !addingVenue && !canceling && <p role="alert">{game.actionError || error}</p>}
    <p className="sr-only" role="status">{pending ? 'Saving match setup' : savedMessage}</p>
    {game.intent && <p className="annotation"><a href="#/account">Check your saved action in Account</a></p>}
    <div className="lobby-footer">
      <a className="back-link" href="#/play">Back to Play</a>
      {lobby.can_manage && <button className="text-button" disabled={locked} onClick={() => setCanceling(true)}>Discard draft</button>}
    </div>

    {adding && <Modal title="Add player" onClose={() => { if (!pending) { setAdding(false); setError('') } }}>
      <div className="connected-form lobby-dialog">
        <CreateMatchInvitations userId={game.userId} matchId={id} opponents={invitations.overview?.opponents ?? []}
          disabled={locked} onChange={() => void invitations.refresh()} />
        {invitations.overview?.invites.some(invite => invite.state === 'requested')
          && <p className="annotation" role="status">A player is waiting to join. Close this panel to review the request.</p>}
        {guests.length > 0 && <section aria-label="Saved guests"><h3>Saved guests</h3>
          <ul className="lobby-roster">{guests.map(guest => <li key={guest.id}>
            <span className="lobby-player"><strong>{guest.name}</strong><small>{guest.played ? 'Played before' : 'Saved guest'}</small></span>
            <button className="text-button" aria-label={`Add ${guest.name}`} disabled={locked} onClick={() => void change({
              p_action: 'previous_guest', p_player: guest.id,
            }, () => { setAdding(false); void load() })}>Add</button>
          </li>)}</ul>
        </section>}
        <form onSubmit={addGuest}>
          <label>Guest name<input required maxLength={100} value={guestName} onChange={event => setGuestName(event.target.value)} /></label>
          <label>Guest email<input required type="email" maxLength={254} autoComplete="off" value={guestEmail} onChange={event => setGuestEmail(event.target.value)} /></label>
          <p className="annotation">Use an email that belongs to the guest and isn’t linked to a Pule account.</p>
          <button className="button" disabled={locked || !guestName.trim() || !guestEmail.trim()}>Add guest</button>
        </form>
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>}
    {addingVenue && <Modal title="Add venue" onClose={() => { if (!pending) { setAddingVenue(false); setError('') } }}>
      <form className="connected-form lobby-dialog" onSubmit={event => {
        event.preventDefault()
        void change({ p_action: 'venue', p_venue: venueName }, () => { setAddingVenue(false); setVenueName(''); void load() })
      }}>
        <label>Venue name<input required maxLength={160} value={venueName} onChange={event => setVenueName(event.target.value)} /></label>
        <button className="button" disabled={locked || !venueName.trim()}>Use venue</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </Modal>}
    {canceling && <Modal title="Discard match setup?" onClose={() => { if (!pending) { setCanceling(false); setError('') } }}>
      <div className="lobby-dialog"><p>This removes the draft from Play. No result will be recorded.</p>
      <div className="connected-actions">
        <button className="button button-secondary" disabled={pending} onClick={() => setCanceling(false)}>Keep draft</button>
        <button className="button" disabled={locked} onClick={() => void change({ p_action: 'cancel' }, () => { if (window.location.hash === `#${matchLobbyPath(id)}`) window.location.hash = '/play' })}>Discard draft</button>
      </div>
      {error && <p role="alert">{error}</p>}</div>
    </Modal>}
  </section>
}
