import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../components/ui/Icon'
import { Modal, PageHeading } from '../../components/ui/Primitives'
import { PuleLoading } from '../../components/ui/PuleLoading'
import { matchLobbyPath } from '../../app/matchNavigation'
import { addLobbyGuest, getMatchLobby, listPlayNights, openMatchLobby, saveLobbyChange, type MatchLobby, type PlayNight } from '../../data/remote/matchLobbyService'
import { MatchJoinSharing, useJoinLobbyOverview } from './MatchInvitations'
import type { ConnectedGame } from './useConnectedGame'

function lobbyError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('session_revision_conflict') || message.includes('draft_breaker_changed')) return 'This match changed elsewhere. Check the latest setup and try again.'
  if (message.includes('guest_email_unavailable')) return 'This email can’t be used for a new guest. If they’re one of your saved guests, choose them from the list.'
  if (message.includes('previous_opponent_unavailable')) return 'This player isn’t available from your match history. Share the join link instead.'
  if (message.includes('guest_unavailable')) return 'This guest is no longer available to add.'
  if (message.includes('verified_email')) return 'Confirm your account email before setting up a match.'
  if (message.includes('session_access_denied')) return 'This match night is unavailable or has been discarded.'
  return 'We couldn’t confirm that change. Check the latest setup before trying again.'
}

function ActiveMatchNights({ game }: { game: ConnectedGame }) {
  const [nights, setNights] = useState<PlayNight[]>([])
  const userId = game.userId
  useEffect(() => {
    let live = true
    listPlayNights(userId).then(rows => {
      if (live) setNights(rows.filter(night => night.status === 'active'))
    }).catch(() => { /* Existing match links remain available in History. */ })
    return () => { live = false }
  }, [userId])
  const legacy = game.sessions.filter(night => night.status === 'active')
    .map(night => ({ id: night.id, venue: game.options?.venues.find(v => v.id === night.venue_id)?.display_name }))
  if (!nights.length && !legacy.length) return null
  return <section className="lobby-panel">
    <h2>In progress</h2>
    {[...nights, ...legacy].map(night => <a key={night.id} className="connected-match-row" href={`#/session/${night.id}`}>
      <span><strong>Resume match night</strong>{night.venue && <small className="annotation">{night.venue}</small>}</span>
      <Icon name="arrow" size={18} />
    </a>)}
  </section>
}

export function PlayNights({ game }: { game: ConnectedGame }) {
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const operation = useRef<{ id: string; request?: Promise<string> } | null>(null)
  const canOpen = game.ready && !game.busy && !game.intent && !game.overviewLoading && !game.overviewFailed
  const userId = game.userId
  const returnPath = game.returnToMatch?.path
  useEffect(() => {
    if (returnPath) {
      window.location.replace(`#${returnPath}`)
      return
    }
    if (!canOpen) return
    let live = true
    const origin = window.location.hash
    operation.current ??= { id: crypto.randomUUID() }
    operation.current.request ??= openMatchLobby(userId, operation.current.id)
    operation.current.request.then(id => {
      if (live && window.location.hash === origin) window.location.replace(`#${matchLobbyPath(id)}`)
    }).catch(failure => {
      if (live) setError(lobbyError(failure))
    })
    return () => { live = false }
  }, [returnPath, canOpen, retry, userId])
  return <section className="narrow-page match-lobby">
    <PageHeading label="Play" title="New match night" />
    {game.intent || game.recoveryProblem
      ? <p className="annotation">An action still needs checking. <a href="#/account">Open save recovery</a></p>
      : game.overviewFailed ? <p role="alert">Couldn’t check for an ongoing match. <button className="text-button" onClick={game.refreshOverview}>Try again</button></p>
      : error ? <p role="alert">{error} <button className="text-button" onClick={() => {
        if (operation.current) operation.current.request = undefined
        setError('')
        setRetry(value => value + 1)
      }}>Try again</button></p> : <PuleLoading label="Opening saved match setup" />}
    {(error || game.intent || game.recoveryProblem) && <ActiveMatchNights game={game} />}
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
  const [addingGuest, setAddingGuest] = useState(false)
  const [addingVenue, setAddingVenue] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [guestName, setGuestName] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  const [venueName, setVenueName] = useState('')
  const fetchLobby = useCallback(async (isCurrent: () => boolean = () => true) => {
    const data = await getMatchLobby(game.userId, id)
    if (!isCurrent()) return
    if (data.match.session.status !== 'draft') {
      if (window.location.hash === `#${matchLobbyPath(id)}`) window.location.replace(`#/session/${id}`)
      return
    }
    setLobby(previous => previous && previous.match.session.revision > data.match.session.revision ? previous : data)
  }, [id, game.userId])
  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try { await fetchLobby() }
    catch (failure) { setError(lobbyError(failure)) }
    finally { setLoading(false) }
  }, [fetchLobby])
  useEffect(() => {
    let live = true
    queueMicrotask(() => {
      if (!live) return
      void fetchLobby(() => live)
        .catch(failure => { if (live) setError(lobbyError(failure)) })
        .finally(() => { if (live) setLoading(false) })
    })
    return () => { live = false }
  }, [fetchLobby])

  const watchingLobby = lobby?.can_manage === false
  const refreshOverview = game.refreshOverview
  useEffect(() => {
    if (!watchingLobby) return
    let live = true
    let checking = false
    async function checkLobby() {
      if (checking || document.hidden) return
      checking = true
      try { await fetchLobby(() => live) }
      catch (failure) {
        if (live && failure instanceof Error && failure.message.includes('session_access_denied')) {
          setLobby(null)
          setError(lobbyError(failure))
          refreshOverview()
        }
      } finally { checking = false }
    }
    const timer = window.setInterval(checkLobby, 3000)
    window.addEventListener('focus', checkLobby)
    return () => {
      live = false
      window.clearInterval(timer)
      window.removeEventListener('focus', checkLobby)
    }
  }, [fetchLobby, refreshOverview, watchingLobby])

  const match = lobby?.match
  const overview = useJoinLobbyOverview(game.userId, id, lobby?.can_manage === true)
  useEffect(() => {
    const status = overview
    if (pending || !match || !status || (status.revision <= match.session.revision && status.status === 'draft')) return
    let live = true
    queueMicrotask(() => {
      if (live) void fetchLobby(() => live).catch(failure => { if (live) setError(lobbyError(failure)) })
    })
    return () => { live = false }
  }, [fetchLobby, overview, match, pending])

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
      <a className="back-link" href="#/home">Back to Home</a>
    </>}
  </section>

  const { participants, session } = match
  const own = game.matchupCatalog?.player_id
  const venueChoices = [...new Set([...(session.venue_name ? [session.venue_name] : []), ...lobby.venues])]
  const opponents = (overview?.opponents ?? [])
    .filter(opponent => !participants.some(player => player.player_id === opponent.id))
  const guests = lobby.previous_guests.filter(guest => !participants.some(player => player.player_id === guest.id))
  function addOpponent(opponent: (typeof opponents)[number]) {
    void change({ p_action: 'established_opponent', p_player: opponent.id }, adding ? () => {
      setAdding(false)
      void load()
    } : undefined)
  }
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
      {lobby.can_manage && <button className="button button-secondary" disabled={locked} onClick={() => { setAddingGuest(false); setAdding(true) }}><Icon name="plus" size={18} /> Add player</button>}
      {participants.length < 2 && <p className="annotation">{lobby.can_manage ? 'Add a previous opponent, share the join link or add a guest.' : 'Waiting for the organiser to add a player.'}</p>}
    </section>

    {lobby.can_manage && opponents.length > 0 && <section className="lobby-panel" aria-labelledby="lobby-opponents-title">
      <h2 id="lobby-opponents-title">Recent opponents</h2>
      <ul className="lobby-roster">{opponents.slice(0, 3).map(opponent => <li key={opponent.id}>
        <span className="lobby-initials" aria-hidden="true">{initials(opponent.name)}</span>
        <strong className="lobby-player">{opponent.name}</strong>
        <button className="button button-secondary lobby-invite-action" disabled={locked} aria-label={`Add ${opponent.name}`}
          onClick={() => addOpponent(opponent)}>Add</button>
      </li>)}</ul>
    </section>}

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
      <a className="back-link" href="#/home">Back to Home</a>
      {lobby.can_manage && <button className="text-button" disabled={locked} onClick={() => setCanceling(true)}>Discard draft</button>}
    </div>

    <ActiveMatchNights game={game} />

    {adding && <Modal title="Add player" lockScroll onClose={() => { if (!pending) { setAdding(false); setError('') } }}>
      <div className="connected-form lobby-dialog">
        <MatchJoinSharing userId={game.userId} matchId={id} disabled={locked} />
        {opponents.length > 3 && <details className="lobby-more-opponents">
          <summary>More opponents</summary>
          <ul className="lobby-roster">{opponents.slice(3).map(opponent => <li key={opponent.id}>
            <strong className="lobby-player">{opponent.name}</strong>
            <button className="button button-secondary lobby-invite-action" disabled={locked}
              aria-label={`Add ${opponent.name}`}
              onClick={() => addOpponent(opponent)}>Add</button>
          </li>)}</ul>
        </details>}
        <button className="button button-secondary" aria-expanded={addingGuest} disabled={locked}
          onClick={() => setAddingGuest(value => !value)}>Add a guest</button>
        {addingGuest && <>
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
        </>}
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
        <button className="button" disabled={locked} onClick={() => void change({ p_action: 'cancel' }, () => { if (window.location.hash === `#${matchLobbyPath(id)}`) window.location.hash = '/home' })}>Discard draft</button>
      </div>
      {error && <p role="alert">{error}</p>}</div>
    </Modal>}
  </section>
}
