import { matchLobbyPath } from '../../app/matchNavigation'
import { getMatchOverview, type MatchOverview } from '../../data/remote/matchLobbyService'
import { getRemovedMatch, lookupOperationReceipt, reconcileReceipt } from '../../data/remote/receiptService'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Database, SessionState, SetupResult, Standing } from '../../data/remote/database.types'
import { getSessionState, getSetupOptions, listPlayerContexts, getStandings, listGroups, listSessions, saveScoringCommand } from '../../data/remote/scoringService'
import { getMyMemberships, getMyMatchups, saveSetupCommand } from '../../data/remote/setupService'
import { OperationCoordinator, type Intent } from '../../data/local/operationCoordinator'
import { intentStore } from '../../data/local/intentStore'
import { RecoveryStorageError } from '../../data/local/intentValidation'
import { restoreStartupRecovery } from '../../data/local/startupRecovery'
import { chooseGroup, readLastGroup, rememberGroup } from './groupPreference'

type Functions = Database['app']['Functions']
export type ScoringName = 'start_session' | 'start_match_night' | 'start_frame' | 'complete_frame' | 'correct_frame' | 'finalize_session' | 'set_frame_paused'
export type SetupName = 'initialize_my_player' | 'remove_match' | 'claim_guest_email' | 'create_group' | 'create_guest_with_email' | 'create_guest' | 'create_venue' | 'resolve_matchup' | 'create_player_invitation' | 'accept_player_invitation' | 'revoke_player_invitation'
export function errorMessage(error: unknown) {
  if(error instanceof Error) {
    if(error.message.includes('match_removal_requires_owner_or_admin'))return 'Only a match owner or admin can remove this match.'
    if(error.message.includes('match_status_changed'))return 'This match has changed. Refresh before removing it.'
    if(error.message.includes('match_permanently_removed') || error.message.includes('match_unavailable'))return 'This match is no longer available. Refresh your matches.'
  }
  if (error && typeof error === 'object' && 'code' in error && error.code === '40001') return 'This night changed on another device. Load the latest saved state and review your request.'
  if (error instanceof Error && error.message.includes('assigned_scorer_required')) return 'Only an authorized scorer can change this night.'
  return error instanceof Error ? error.message : 'Could not complete this request. Please try again.'
}
const scoringNames = new Set(['start_session', 'start_match_night', 'start_frame', 'complete_frame', 'correct_frame', 'finalize_session', 'set_frame_paused'])
// Retain dispatch of old saved intents; no UI can create a rule-adoption request.
const setupNames = new Set(['initialize_my_player','remove_match','claim_guest_email', 'create_group', 'create_guest_with_email', 'create_guest', 'create_venue', 'adopt_rule_version', 'resolve_matchup', 'create_player_invitation', 'accept_player_invitation', 'revoke_player_invitation'])
async function send(intent: Intent) {
  if(navigator.onLine===false)throw new Error('You’re offline. Connect to the internet before saving.')
  if (intent.kind === 'scoring' && scoringNames.has(intent.name)) {
    return saveScoringCommand(intent.name as ScoringName, intent.args as Functions[ScoringName]['Args'], intent.userId)
  }
  if (intent.kind === 'setup' && setupNames.has(intent.name)) {
    return saveSetupCommand(intent.name as SetupName | 'adopt_rule_version', intent.args as Functions[SetupName | 'adopt_rule_version']['Args'], intent.userId)
  }
  throw new Error('Unrecognized recovery operation. Nothing was sent.')
}
export function useConnectedGame(userId: string, sessionId: string, route: string) {
  const groupPreferenceKey = `pule:last-group:${import.meta.env.VITE_SUPABASE_URL}:${userId}`
  const [coordinator] = useState(() => new OperationCoordinator(intentStore, send))
  const [intent, setIntent] = useState<Intent | null>(null)
  const [ready, setReady] = useState(false)
  const [recoveryProblem,setRecoveryProblem]=useState<RecoveryStorageError|null>(null)
  const [recoveryAttempt,setRecoveryAttempt]=useState(0)
  const startup=useRef<ReturnType<typeof restoreStartupRecovery>|null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [actionError,setActionError]=useState('')
  const [notice, setNotice] = useState('')
  const [lookupNotice, setLookupNotice] = useState('')
  const [checkingSaved, setCheckingSaved] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [overviewRefresh, setOverviewRefresh] = useState(0)
  const refreshOverview = useCallback(() => setOverviewRefresh(value => value + 1), [])
  const [overview, setOverview] = useState<{ key: string; data: MatchOverview | null } | null>(null)
  const overviewKey = JSON.stringify([userId, route, generation])
  useEffect(() => {
    let live = true
    let loadingOverview = false
    const load = async () => {
      if (loadingOverview) return
      loadingOverview = true
      try {
        const data = await getMatchOverview(userId, route === '/home')
        if (live) setOverview({ key: overviewKey, data })
      } catch {
        if (live) setOverview(previous => previous?.key === overviewKey ? previous : { key: overviewKey, data: null })
      } finally { loadingOverview = false }
    }
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, 5000)
    return () => { live = false; window.clearInterval(timer) }
  }, [userId, route, overviewKey, overviewRefresh])
  useEffect(() => {
    const refreshOnFocus = () => setOverviewRefresh(value => value + 1)
    window.addEventListener('focus', refreshOnFocus)
    return () => window.removeEventListener('focus', refreshOnFocus)
  }, [])
  const [groups, setGroups] = useState<Awaited<ReturnType<typeof listGroups>>>([])
  const [memberships, setMemberships] = useState<Awaited<ReturnType<typeof getMyMemberships>>>([])
  const [groupId, setGroupId] = useState('')
  const [matchupCatalog, setMatchupCatalog] = useState<Awaited<ReturnType<typeof getMyMatchups>>>(null)
  const [resolvedGroupId,setResolvedGroupId] = useState('')
  const [resolvedPlayers,setResolvedPlayers] = useState<string[]>([])
  const [playerContexts, setPlayerContexts] = useState<Awaited<ReturnType<typeof listPlayerContexts>>>([])
  const [optionsGroup, setOptionsGroup] = useState('')
  const [destinationGroup, setDestinationGroup] = useState('')
  const [loadedGroup, setLoadedGroup] = useState('')
  const [options, setOptions] = useState<Awaited<ReturnType<typeof getSetupOptions>> | null>(null)
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof listSessions>>>([])
  const [standingsGroup, setStandingsGroup] = useState('')
  const [standings, setStandings] = useState<Standing[]>([])
  const [state, setState] = useState<SessionState | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionLoading, setSessionLoading] = useState(!!sessionId)
  const [listsLoading, setListsLoading] = useState(false)
  useEffect(() => {
    let live = true
    startup.current ??= restoreStartupRecovery(coordinator,userId,id=>lookupOperationReceipt(id,userId),receipt=>reconcileReceipt(coordinator.current!,receipt),id=>getRemovedMatch(id,userId))
    startup.current.then(result=>{if(live){
      setIntent(result.intent);setRecoveryProblem(null);setReady(true)
      if(result.acknowledged && window.location.hash===`#/session/${result.acknowledged.args.p_session}`)window.location.hash='/matches'
    }}).catch(error=>{if(live)setRecoveryProblem(error instanceof RecoveryStorageError?error:new RecoveryStorageError('unavailable','Recovery storage could not be checked. Your saved request is preserved.'))})
    return () => { live = false }
  }, [coordinator, userId, recoveryAttempt])
  const dismissNotifications=useCallback(()=>{setError('');setNotice('');setLookupNotice('');setActionError('')},[])
  useEffect(()=>{if(!notice)return;const timer=window.setTimeout(()=>setNotice(''),3000);return()=>window.clearTimeout(timer)},[notice])
  function retryRecovery(){if(coordinator.busy)return;startup.current=null;setRecoveryProblem(null);setReady(false);setRecoveryAttempt(x=>x+1)}
  useEffect(() => {
    let live = true
    Promise.all([listGroups(), getMyMemberships(), listPlayerContexts().catch(() => []), getMyMatchups()]).then(([g, m, profiles, catalog]) => {
      if (!live) return
      const authorized = g.filter(group => m.some(member => member.group_id === group.id))
      setMatchupCatalog(catalog ? {...catalog, matchups:catalog.matchups.filter(x => authorized.some(g=>g.id===x.group_id))} : null);
      setGroups(authorized); setMemberships(m); setPlayerContexts(profiles.filter(p => authorized.some(g => g.id === p.group_id)))
      setGroupId(current => chooseGroup(authorized, current, readLastGroup(groupPreferenceKey)))
    }).catch(e => { if (live) setError(errorMessage(e)) }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [generation, groupPreferenceKey])
  useEffect(() => {
    if (groupId && groups.some(g => g.id === groupId)) rememberGroup(groupPreferenceKey, groupId)
  }, [groupId, groups, groupPreferenceKey])
  useEffect(() => {
    if (!groupId) return
    let live = true
    // Loading state is set by actions that change the group/generation.
    let request=0
    const load=()=>{
      const current=++request
      const essentials = Promise.all([getSetupOptions(groupId),listSessions(groupId)]).then(([o,s])=>{
        if(live&&current===request){setOptions(o);setSessions(s);setOptionsGroup(groupId)}
      }).catch(e=>{if(live&&current===request){setSessions([]);setError(errorMessage(e))}})
        .finally(()=>{if(live&&current===request)setDestinationGroup(groupId)})
      const rankings = getStandings(groupId).then(t=>{
        if(live&&current===request){setStandings(t);setStandingsGroup(groupId)}
      }).catch(e=>{if(live&&current===request)setError(errorMessage(e))})
      return Promise.all([essentials,rankings]).finally(()=>{if(live&&current===request){setListsLoading(false);setLoadedGroup(groupId)}})
    }
    void load()
    const recheck=()=>{if(document.visibilityState==='visible'){setListsLoading(true);void load()}}
    window.addEventListener('focus',recheck);window.addEventListener('hashchange',recheck);document.addEventListener('visibilitychange',recheck)
    return()=>{live=false;window.removeEventListener('focus',recheck);window.removeEventListener('hashchange',recheck);document.removeEventListener('visibilitychange',recheck)}
  }, [groupId, generation])
  useEffect(() => {
    if (!sessionId) return
    let live = true
    getSessionState(sessionId).then(saved => {
      if (live) { setState(saved); if (saved.session.group_id) setGroupId(saved.session.group_id) }
    }).catch(e => { if (live) setError(errorMessage(e)) })
      .finally(() => { if (live) setSessionLoading(false) })
    return () => { live = false }
  }, [sessionId, generation])

  const watching = state?.session.id === sessionId && state.session.status === 'active' && state.can_score === false
  useEffect(() => {
    if (!watching) return
    let live = true
    let running = false
    const timer = window.setInterval(async () => {
      if (running || document.hidden) return
      running = true
      try {
        const saved = await getSessionState(sessionId)
        if (live) setState(previous => previous?.session.id === sessionId && previous.session.revision <= saved.session.revision ? saved : previous)
      } catch (reason) {
        if (live && reason && typeof reason === 'object' && 'code' in reason && reason.code === '42501') {
          setState(previous => previous?.session.id === sessionId ? null : previous)
          setError('This match is no longer available.')
        }
      } finally { running = false }
    }, 3000)
    return () => { live = false; window.clearInterval(timer) }
  }, [sessionId, watching])

  function refresh() {
    setError(''); setListsLoading(Boolean(groupId)); setSessionLoading(Boolean(sessionId)); setGeneration(x => x + 1)
  }
  function apply(result: unknown) {
    setActionError('')
    let selectedGroup = groupId
    if (result && typeof result === 'object' && 'removed' in result && result.removed === true) {
      const removed = result as Omit<SetupResult, 'group_id'> & { group_id: string | null }
      if (removed.group_id) setGroupId(removed.group_id)
      setState(null); setNotice('Match removed.'); setListsLoading(Boolean(groupId)); setGeneration(x=>x+1)
      window.location.hash = '/matches'; return
    }
    if (result && typeof result === 'object' && 'session' in result) {
      const saved = result as SessionState
      setState(previous => previous?.session.id === saved.session.id
        ? { ...saved, can_score: saved.can_score ?? (saved.session.status === 'active' && previous.can_score), can_abandon: saved.can_abandon ?? (saved.session.status === 'active' && previous.can_abandon) } : saved)
      if (saved.session.group_id) selectedGroup = saved.session.group_id
      setSessionLoading(true)
      window.location.hash = `/session/${saved.session.id}`
    } else if (result && typeof result === 'object' && 'group_id' in result) {
      const saved = result as Omit<SetupResult, 'group_id'> & { group_id: string | null }
      if (saved.group_id) selectedGroup = saved.group_id
      if (saved.group_id && saved.matchup && saved.player_ids) { setResolvedGroupId(saved.group_id); setResolvedPlayers(saved.player_ids); window.location.hash = '/setup' }
      if (saved.role === 'owner' && saved.id === saved.group_id) window.location.hash = '/setup'
    }
    setGroupId(selectedGroup)
    setNotice('Saved.'); setListsLoading(Boolean(selectedGroup)); setGeneration(x => x + 1)
  }
  async function perform(run: () => Promise<unknown>, onSaved?: (result: unknown) => void) {
    const origin=window.location.hash
    setBusy(true); setError(''); setNotice('');setActionError('')
    try {
      const result = await run()
      apply(result)
      if (onSaved) queueMicrotask(() => onSaved(result))
      return true
    }
    catch (e) { if(window.location.hash===origin){setError(errorMessage(e));setActionError(errorMessage(e))}return false }
    finally { setIntent(coordinator.current); setBusy(false) }
  }
  async function checkSaved() {
    if (coordinator.busy || !coordinator.current) return
    const original = coordinator.current
    setBusy(true); setCheckingSaved(true); setLookupNotice('Checking saved operation without resending it…')
    try {
      const outcome = await coordinator.checkSaved(userId,
        id => lookupOperationReceipt(id, userId), receipt => reconcileReceipt(original, receipt))
      if (outcome.status === 'confirmed_committed') {
        setActionError('');apply(outcome.result)
        setLookupNotice('Matching receipt and current saved state confirmed. This request is acknowledged.')
      } else {setLookupNotice(outcome.message);setActionError('The previous action is still unconfirmed. Nothing was resent or cleared.')}
    } catch { setLookupNotice('The status check could not finish. Your original request is retained.') }
    finally { setIntent(coordinator.current); setCheckingSaved(false); setBusy(false) }
  }
  function submit(kind: Intent['kind'], name: string, args: Record<string, unknown>, onSaved?: (result: unknown) => void) {
    if(navigator.onLine===false){setActionError('You’re offline. Connect to the internet before saving.');return Promise.resolve(false)}
    if (!ready || coordinator.busy || coordinator.current) {setActionError(!ready?'Your saved request could not be checked. Review local save recovery in Account before scoring.':'A previous action still needs confirmation. Check its saved status before scoring.');return Promise.resolve(false)}
    const id = crypto.randomUUID()
    const operation: Intent = { kind, name, args: { ...args, p_operation: id }, id, userId, status: 'pending', createdAt: new Date().toISOString() }
    return perform(() => coordinator.submit(operation), onSaved)
  }
  function scoring<Name extends ScoringName>(name: Name, args: Omit<Functions[Name]['Args'], 'p_operation'>, onSaved?: (state: SessionState) => void) {
    return submit('scoring', name, args, onSaved && (result => onSaved(result as SessionState)))
  }
  function setup<Name extends SetupName>(name: Name, args: Omit<Functions[Name]['Args'], 'p_operation'>) {
    return submit('setup', name, args)
  }
  async function checkRemovedMatch() {
    if(coordinator.busy)return
    setBusy(true);setLookupNotice('')
    try {apply(await coordinator.acknowledgeRemovedMatch(userId,id=>getRemovedMatch(id,userId)))}
    catch(e){setLookupNotice(errorMessage(e))}
    finally{setIntent(coordinator.current);setBusy(false)}
  }
  async function discardRejected() {
    try {
      await coordinator.discardRejected(); setIntent(null); setError('');setActionError(''); refresh()
    } catch (e) { setError(errorMessage(e)) }
  }
  const independentSession = state?.session.id === sessionId && state?.session.group_id === null
  const role = memberships?.find(x => x.group_id === groupId)?.role
  const currentOverview = overview?.key === overviewKey ? overview.data : null
  const activeMatch = currentOverview?.active ?? null
  const matchLobby = currentOverview?.lobby ?? null
  const returnToMatch = activeMatch
    ? { ...activeMatch, path: `/session/${activeMatch.id}`, label: 'Resume match night' }
    : matchLobby && { ...matchLobby, path: matchLobbyPath(matchLobby.id), label: 'Return to match lobby' }
  return {
    userId, groups, groupId, playerContexts, matchupCatalog, resolvedPlayers, resolvedGroupId, memberships, role, options: optionsGroup === groupId ? options : null,
    sessions: optionsGroup === groupId ? sessions : [], standings: standingsGroup === groupId ? standings : [],
    returnToMatch,
    latestMatch: overview?.key === overviewKey ? overview.data?.latest ?? null : null,
    overviewLoading: overview?.key !== overviewKey,
    overviewFailed: overview?.key === overviewKey && overview.data === null,
    refreshOverview,
    state, loading, sessionLoading, destinationLoading: !!groupId && destinationGroup !== groupId, listsLoading: listsLoading || (!!groupId && loadedGroup !== groupId),
    ready, busy, intent, error, notice, lookupNotice, checkingSaved, checkSaved, scoring, setup, refresh, recoveryProblem, retryRecovery, dismissNotifications, checkRemovedMatch, actionError,
    inputBlocked: busy || sessionLoading || (!independentSession && (listsLoading || (!!groupId && loadedGroup !== groupId))),
    blocked: !ready || busy || !!intent || sessionLoading || listsLoading || (!!groupId && loadedGroup !== groupId),
    canScore: state?.session.id === sessionId && state.can_score !== undefined && state.session.status === 'active' ? state.can_score : independentSession ? false : ['owner', 'admin', 'scorer'].includes(role ?? ''),
    canAbandon: independentSession ? state?.can_abandon === true : ['owner', 'admin'].includes(role ?? ''),
    canAdmin: !independentSession && ['owner', 'admin'].includes(role ?? ''),
    selectGroup(id: string, goToPlay = true) { if (busy || sessionId || !groups.some(g => g.id === id)) return; setGroupId(id); setOptions(null); setSessions([]); setStandings([]); setListsLoading(true); if (goToPlay) window.location.hash = '/play' },
    retry: () => perform(() => coordinator.retry(userId)), discardRejected,
  }
}
export type ConnectedGame = ReturnType<typeof useConnectedGame>
