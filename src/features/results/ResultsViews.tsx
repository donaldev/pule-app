import { lazy, useEffect, useMemo, useState } from 'react'
const RivalriesView = lazy(() => import('../stats/RivalriesView').then(m => ({default:m.RivalriesView})))
const MyStatsView = lazy(() => import('../stats/MyStatsView').then(m => ({default:m.MyStatsView})))
import { createStatsSource } from '../stats/statsSource'
import { PageHeading } from '../../components/ui/Primitives'
import { PuleLoading } from '../../components/ui/PuleLoading'
import { Icon } from '../../components/ui/Icon'
import type { NightResult, SessionState } from '../../data/remote/database.types'
import { countPublishedReplays } from '../../data/remote/replayService'
import { getSessionState, listIndependentHistory } from '../../data/remote/scoringService'
import type { ConnectedGame } from '../connected/useConnectedGame'
import { MatchContext } from '../connected/MatchContext'
import { participantKey, playerContextLabel } from '../connected/matchupPresentation'
import { displayDate, frameRate, nightOutcome, rankPlayers } from './presentation'

export function PersonalHome({ name, game }: { name: string; game: ConnectedGame }) {
  // The existing session list is ordered newest first. Load details for one result only.
  const latestId = game.sessions.find(session => session.status === 'finalized')?.id
  const active = game.sessions.find(session => session.status === 'active')
  const { groupId, listsLoading } = game
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ id: string; group: string; state: SessionState | null } | null>(null)

  useEffect(() => {
    if (!latestId || listsLoading) return
    let live = true
    getSessionState(latestId).then(state => {
      if (live) setResult({ id: latestId, group: groupId, state: state.session.group_id === groupId && state.session.id === latestId && state.session.status === 'finalized' ? state : null })
    }).catch(() => {
      if (live) setResult({ id: latestId, group: groupId, state: null })
    })
    return () => { live = false }
  }, [groupId, latestId, listsLoading, retry])

  const selected = result?.id === latestId && result?.group === groupId ? result : null
  const loading = game.loading || listsLoading || (!!latestId && !selected && !game.error)
  const failed = !!game.error || (!!selected && !selected.state)
  const personal = game.standings.find(row => row.player_id === game.matchupCatalog?.player_id)
  const decisive = personal ? personal.wins + personal.losses : 0
  const highlight = personal && decisive >= 8 && personal.wins > personal.losses && !game.error ? personal : null

  return <div className="personal-home">
    <PageHeading label={name || game.matchupCatalog?.player_name || ''} title="Home" />
    <a className="button home-play" href={active ? `#/session/${active.id}` : '#/play'}>
      <Icon name="play" />{active ? 'Resume match night' : 'Start match night'}<Icon name="arrow" />
    </a>
    {active && <p className="home-active-context">{game.options?.venues.find(v => v.id === active.venue_id)?.display_name ?? 'Match in progress'} · <a href="#/play">Start a new match</a></p>}
    <nav className="home-collections" aria-label="Your collections">
      <a href="#/account/shots"><Icon name="target" />My Shots<Icon name="arrow" size={16} /></a>
      <a href="#/account/replays"><Icon name="video" />My Replays<Icon name="arrow" size={16} /></a>
    </nav>
    {game.groups.length > 0 && <MatchContext game={game} labelText="Match group" />}
    {selected?.state && <section className="home-results">
      <div className="section-title"><h2>Latest result</h2><a href="#/matches">History <Icon name="arrow" /></a></div>
      <NightCard state={selected.state} game={game} />
    </section>}
    {loading && !selected?.state && <PuleLoading label="Loading latest result" />}
    {failed && !loading && <p role="alert">The latest result couldn’t be loaded. <button className="text-button" onClick={() => { setResult(null); if (game.error) game.refresh(); else setRetry(value => value + 1) }}>Try again</button></p>}
    {!latestId && !loading && !failed && <section className="home-first-match">
      <h2>{active ? 'Match night in progress' : 'Your first match night'}</h2>
      <p>{active ? 'Your scoreboard will appear here when the night finishes.' : 'Pick your players and venue to get started. Your latest result will appear here.'}</p>
    </section>}
    {highlight && <a className="home-highlight" href="#/stats/personal">
      <Icon name="trophy" />
      <span><strong>{Math.round(100 * highlight.wins / decisive)}% win rate head to head</strong>
        <small>{highlight.wins} of {decisive} nights with a winner in this group · {highlight.draws} {highlight.draws === 1 ? 'draw' : 'draws'}</small>
      </span>
      <Icon name="arrow" size={18} />
    </a>}
  </div>
}
function useNightResults(game:ConnectedGame, enabled:boolean) {
  const [states,setStates]=useState<Record<string,SessionState>>({})
  const [failures,setFailures]=useState<string[]>([])
  const [loading,setLoading]=useState(false)
  const [retry,setRetry]=useState(0)
  const key=game.sessions.map(s=>s.id).join(',')
  useEffect(()=>{
    let live=true
    if(!enabled || !game.groupId || game.listsLoading)return
    const ids=key?key.split(','):[]
    let cursor=0
    queueMicrotask(()=>{if(live){setStates({});setFailures([]);setLoading(ids.length>0)}})
    async function worker(){while(live && cursor<ids.length){const id=ids[cursor++];try{const s=await getSessionState(id);if(live && s.session.group_id===game.groupId)setStates(p=>({...p,[id]:s}));else if(live)setFailures(p=>[...p,id])}catch{if(live)setFailures(p=>[...p,id])}}}
    Promise.all(Array.from({length:Math.min(4,ids.length)},worker)).finally(()=>{if(live)setLoading(false)})
    return()=>{live=false}
  },[game.groupId,game.listsLoading,key,enabled,retry])
  // Responses are checked against the active scope even before effects clean up old data.
  const scoped=Object.values(states).filter(s=>s.session.group_id===game.groupId && game.sessions.some(r=>r.id===s.session.id))
  return {states:scoped,loading:loading || (enabled && scoped.length+failures.length<game.sessions.length),failures,retry:()=>setRetry(x=>x+1)}
}
function NightCard({state,game,replayCount}:{state:NightResult;game:ConnectedGame;replayCount?:number}){
  const active=state.session.status==='active'
  const pair=state.participants.length===2
  const venue = state.session.venue_name ?? game.options?.venues.find(v => v.id === state.session.venue_id)?.display_name
  return <a className={`night-result-card ${pair?'pair-result':''} ${nightOutcome(state)==='Draw'?'draw-result':''}`} href={`#/session/${state.session.id}`} aria-label={`Open match: ${state.participants.map(p=>`${p.display_name} ${state.scores[p.player_id] ?? 'score not recorded'}`).join(' and ')}, ${nightOutcome(state)}, ${displayDate(state.session.occurred_on)}`}>
    <div className="night-result-title"><span className={active?'result-badge active-night':'result-badge'}>{active?'In progress':nightOutcome(state)}</span></div>
    <div className="night-scorelines">{state.participants.map(p=><div key={p.player_id} className={state.session.status==='finalized' && Object.values(state.scores).filter(s=>s===state.scores[p.player_id]).length===1 && state.scores[p.player_id]===Math.max(...Object.values(state.scores).filter((s):s is number=>s!==null)) ? 'result-winner' : ''}><strong>{p.display_name}</strong><span>{state.scores[p.player_id] ?? '—'}</span></div>)}</div>
    <div className="night-result-meta"><span>{[venue, displayDate(state.session.occurred_on)].filter(Boolean).join(' · ')}</span>{replayCount !== undefined && replayCount > 0 && <span className="replay-count" aria-label={`${replayCount} published ${replayCount === 1 ? 'replay' : 'replays'}`}><Icon name="video" size={16} />{replayCount}</span>}</div>
    <div className="night-result-footer"><span>{active?'Resume match':state.session.record_kind==='result_only'?'View result':'View match'} <Icon name="arrow" /></span></div>
  </a>

}
function IndependentHistory({ game }: { game: ConnectedGame }) {
  const [nights, setNights] = useState<NightResult[] | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const userId = game.userId
  useEffect(() => {
    let live = true
    listIndependentHistory(userId).then(results => { if (live) setNights(results) })
      .catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [userId, retry])
  if (error) return <p role="alert">Play Together history couldn’t be loaded. <button className="text-button" onClick={() => {
    setError(false)
    setRetry(value => value + 1)
  }}>Try again</button></p>
  if (!nights) return <p role="status">Loading Play Together matches…</p>
  if (!nights.length) return game.groups.length ? null : <section className="personal-connection">
    <h2>No completed nights</h2><p>Completed nights will appear here.</p><a className="button" href="#/play">Start a night</a>
  </section>
  return <section className="result-list" aria-label="Play Together history">
    <h2>Play Together</h2>
    {nights.map(night => <NightCard key={night.session.id} state={night} game={game} />)}
  </section>
}

export function HistoryView({game,groupView=true}:{game:ConnectedGame;groupView?:boolean}){
  const setGroupView=(show:boolean)=>{window.location.hash=show?'/matches/group':'/matches/personal'}
  const ownPlayer=game.matchupCatalog?.player_id
  const result=useNightResults(game,groupView || !!ownPlayer)
  const [selectedMatchup,setSelectedMatchup]=useState('')
  const matchups=[...new Map(result.states.map(s=>[participantKey(s.participants.map(p=>p.player_id)),s.participants])).entries()].filter(([key])=>key)
  const selectedKey=selectedMatchup
  const includesNight=(id:string)=>(groupView || result.states.some(s=>s.session.id===id && s.participants.some(p=>p.player_id===ownPlayer))) && (!selectedKey || participantKey(result.states.find(s=>s.session.id===id)?.participants.map(p=>p.player_id)??[])===selectedKey)
  const finalized=game.sessions.filter(s=>s.status==='finalized').sort((a,b)=>(b.occurred_on??'').localeCompare(a.occurred_on??'')||a.id.localeCompare(b.id))
  const active=game.sessions.filter(s=>s.status!=='finalized')
  const visibleReplayKey = result.loading || game.listsLoading ? '' : result.states.filter(s => includesNight(s.session.id)).map(s => s.session.id).sort().join(',')
  const replayScope = `${game.userId}:${game.groupId}:${visibleReplayKey}`
  const [replayCounts, setReplayCounts] = useState<{ scope: string; counts: Record<string, number> } | null>(null)
  useEffect(() => {
    let alive = true
    if (!visibleReplayKey) return
    countPublishedReplays(game.userId, visibleReplayKey.split(',')).then(counts => { if (alive) setReplayCounts({ scope: replayScope, counts }) }).catch(() => { if (alive) setReplayCounts(null) })
    return () => { alive = false }
  }, [game.userId, replayScope, visibleReplayKey])
  const countFor = (id: string) => replayCounts?.scope === replayScope ? replayCounts.counts[id] : undefined
  return <div className="results-page history-page"><PageHeading label="" title="Match history" />
    <div className="results-tabs" role="group" aria-label="History view"><button aria-pressed={!groupView} onClick={()=>setGroupView(false)}>My history</button><button aria-pressed={groupView} onClick={()=>setGroupView(true)}>Match history</button></div>
    {!groupView && ownPlayer && <IndependentHistory game={game} />}
    {!groupView && !ownPlayer ? <section className="results-empty"><h2>Personal history</h2><p>Claim your existing games to see them here.</p>{game.groups.length>0&&<button className="button button-secondary" onClick={()=>setGroupView(true)}>View match results</button>}</section>
    : game.loading ? <p role="status">Loading results…</p> : !game.groups.length ? (groupView ? <section className="personal-connection"><h2>No matches yet</h2><p>Head to Play to choose players and start recording matches.</p><a className="button" href="#/play">Go to Play</a></section> : null) : <>
      <MatchContext game={game} />
      {matchups.length>1&&<label className="matchup-filter">Players<select aria-label="Players" value={selectedKey} onChange={e=>setSelectedMatchup(e.target.value)}><option value="">All available nights</option>{matchups.map(([key,players],index)=><option key={key} value={key!}>{playerContextLabel(players)} · {index+1}</option>)}</select></label>}
      {(game.listsLoading||result.loading)&&<p role="status">Loading match results…</p>}
      {game.error&&<p role="alert">We couldn’t load these results. <button className="text-button" onClick={game.refresh}>Try again</button></p>}
      {!!result.failures.length&&<p role="alert">Some results couldn’t be loaded. <button className="text-button" onClick={result.retry}>Try again</button></p>}
      {!game.listsLoading&&!game.error&&!game.sessions.length&&<section className="personal-connection"><h2>No completed nights</h2><p>Completed nights will appear here.</p><a className="button" href="#/play">Start a night</a></section>}
      {active.some(s=>includesNight(s.id))&&<section className="result-list"><h2>In progress</h2>{active.filter(s=>includesNight(s.id)).map(s=>result.states.find(x=>x.session.id===s.id)).filter((s):s is SessionState=>!!s).map(s=><NightCard key={s.session.id} state={s} game={game} replayCount={countFor(s.session.id)}/>)}</section>}
      <section className="result-list" aria-label="Completed nights">{finalized.some(s=>includesNight(s.id))&&<h2>Completed</h2>}{finalized.filter(s=>includesNight(s.id)).map(s=>{const saved=result.states.find(x=>x.session.id===s.id);return saved?<NightCard key={s.id} state={saved} game={game} replayCount={countFor(saved.session.id)}/>:null})}</section>
      {game.sessions.length===100&&<p className="annotation">Showing the latest 100 recorded nights.</p>}
    </>}
  </div>
}
export function StandingsView({game,personal=false}:{game:ConnectedGame;personal?:boolean}){
  const source=useMemo(()=>createStatsSource(game.userId),[game.userId])
  const [tab,setTab]=useState<'leaders'|'rivalries'|'personal'>(personal?'personal':'leaders')
  const ranked=rankPlayers(game.standings)
  const rows=ranked
  return <div className="results-page stats-page"><PageHeading label="" title="Stats" />
    <div className="results-tabs stats-tabs" role="group" aria-label="Stats view">{(['personal','rivalries','leaders'] as const).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t==='personal'?'My stats':t==='rivalries'?'Rivalries':'Leaderboards'}</button>)}</div>
    {tab==='personal'?<MyStatsView source={source}/>:tab==='rivalries'?<RivalriesView source={source}/>:<>
    {!game.groups.length ? <section className="personal-connection"><h2>No stats yet</h2><p>Finish a night to start building your record.</p><a className="button" href="#/play">Go to Play</a></section> : <><MatchContext game={game}/>
    <section className="ranked-standings" aria-labelledby="group-standings-title">
      <h2 id="group-standings-title"><Icon name="trophy" size={19} />{game.groups.find(group => group.id === game.groupId)?.name ?? 'Group standings'}</h2>
      <p className="stats-note">All-time standings · Ranked by night wins</p>
      {game.listsLoading&&<PuleLoading label="Loading standings" />}
      {game.error&&<p role="alert">We couldn’t load stats. <button className="text-button" onClick={game.refresh}>Try again</button></p>}
      {!game.listsLoading&&!game.error&&!rows.length&&<p>The first completed night starts your leaderboard.</p>}
      {!!rows.length && <>
        <table aria-label="Group rankings">
          <thead><tr><th scope="col">Rank</th><th scope="col">Player</th>
            <th scope="col"><abbr title="Night wins">W</abbr></th><th scope="col"><abbr title="Night losses">L</abbr></th>
            <th scope="col"><abbr title="Night draws">D</abbr></th></tr></thead>
          <tbody>{rows.map(p=><tr key={p.player_id}><td><span className="standing-place" data-leader={p.rank === 1 || undefined}>{p.rank}</span></td><th scope="row">{p.display_name}</th>
            <td>{p.wins}</td><td>{p.losses}</td><td>{p.draws}</td></tr>)}</tbody>
        </table>
        <details><summary>Ranking and frame stats</summary>
          <p className="stats-note">Ranked by night wins, then fewer losses, frames won and frame difference. Tied records share a place. W/L/D counts two-player nights.</p>
          <dl className="ranking-support">{rows.map(p=><div key={p.player_id}><dt>{p.display_name}</dt>
            <dd>{p.nights} nights · {frameRate(p.wins,p.losses)===null?'No decisive nights':`${frameRate(p.wins,p.losses)!.toFixed(1)}% decisive-night win rate`}</dd>
            <dd>Frames: {p.frames_won} won, {p.frames_lost??'—'} lost, {p.frames_played??'—'} played</dd>
            <dd>Frame difference {p.frames_lost===null?'—':p.frames_won-p.frames_lost} · Frame win rate {p.frames_lost===null||p.frames_won+p.frames_lost===0?'—':`${frameRate(p.frames_won,p.frames_lost)!.toFixed(1)}%`}</dd>
          </div>)}</dl>
        </details>
      </>}
    </section>
    </>}</>}
  </div>
}
