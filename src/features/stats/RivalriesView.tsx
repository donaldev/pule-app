import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Icon } from '../../components/ui/Icon'
import { PuleLoading } from '../../components/ui/PuleLoading'
import type { StatsSource } from './statsSource'
import { displayDate } from '../results/presentation'
import { NightTrend } from './NightTrend'
import { resultFor } from './performance'
import { rivalryOpponents, rivalryRecord } from './rivalry'
import './RivalriesView.css'
// Session-only preference; no account data or results are cached here.
const selectedOpponents=new Map<string,string>()
const RivalryProgression=lazy(()=>import('./RivalryProgression'))
class ProgressionBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}> {
 state={failed:false}
 static getDerivedStateFromError(){return {failed:true}}
 render(){return this.state.failed?this.props.fallback:this.props.children}
}
export function RivalriesView({source}:{source:StatsSource}) {
 const [progressOpen,setProgressOpen]=useState(false)
 const [data,setData]=useState<Awaited<ReturnType<StatsSource['personal']>>|null>(null)
 const [loading,setLoading]=useState(true),[error,setError]=useState(false),[retry,setRetry]=useState(0),[selected,setSelected]=useState<{playerId:string;opponentId:string}|null>(null)
 useEffect(()=>{let live=true;source.personal().then(d=>{if(live){setData(d);setError(false)}}).catch(()=>{if(live)setError(true)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[source,retry])
 if(loading)return <PuleLoading label="Loading rivalries" />
 if(error)return <section><p role="alert">Your rivalries couldn’t be loaded.</p><button className="button button-secondary" onClick={()=>{setLoading(true);setRetry(n=>n+1)}}>Try again</button></section>
 if(!data?.totals)return <section className="results-empty"><h2>Your rivalries</h2><p>Claim your existing games to see your rivalries.</p><a className="text-button" href="#/account">Account</a></section>
 if(data.nights===null)return <p className="personal-connection">Your rivalry results aren’t available yet.</p>
 const own=data.totals.player_id,opponents=rivalryOpponents(data.nights,own)
 if(!opponents.length)return <section className="results-empty"><h2>Your next rivalry starts here</h2><p>Finish a head-to-head match to see your record against an opponent.</p><a className="button" href="#/play">Play</a></section>
 const selectedId=selected?.playerId===own?selected.opponentId:selectedOpponents.get(own)
 const opponent=opponents.find(o=>o.id===selectedId)??opponents[0]
 const pairNights=data.nights.filter(n=>n.participants.length===2&&n.participants.some(p=>p.player_id===own)&&n.participants.some(p=>p.player_id===opponent.id))
 const record=rivalryRecord(pairNights,own,opponent.id),ownName=data.totals.display_name??'You'
 return <div className="my-performance personal-rivalry">
 {opponents.length>1?<label className="rivalry-opponent">Playing against<select aria-label="Playing against" value={opponent.id} onChange={e=>{selectedOpponents.set(own,e.target.value);setSelected({playerId:own,opponentId:e.target.value})}}>{opponents.map((o,i)=><option key={o.id} value={o.id}>{o.name}{opponents.filter(x=>x.name===o.name).length>1?` · Player ${i+1}`:''} · {o.nights} {o.nights===1?'night':'nights'}</option>)}</select></label>:<dl className="rivalry-opponent"><dt>Playing against</dt><dd className="rivalry-opponent-name">{opponent.name}</dd></dl>}
 <section className="rivalry-overview">
   <h2><Icon name="target" size={19} />Head to head</h2>
   <div className="personal-rivalry-score">
     <div><span>{ownName}</span><strong>{record.wins}</strong></div>
     <span aria-hidden="true">–</span>
     <div><span>{opponent.name}</span><strong>{record.losses}</strong></div>
   </div>
   <p className="rivalry-record-summary">Night wins · {record.draws} {record.draws === 1 ? 'draw' : 'draws'}</p>
   {record.winRate !== null && <div className="rivalry-comparison">
     <span>{record.wins}/{record.wins + record.losses} decisive nights won</span>
     <meter min={0} max={100} value={record.winRate} aria-label="Your share of decisive night wins" />
   </div>}
   {record.unknown && <p className="stats-note">Some final scores weren’t recorded.</p>}
 </section>
 {record.forFrames !== null && record.againstFrames !== null && record.forFrames + record.againstFrames > 0 && <section className="rivalry-tile">
   <h2>{record.forFrames === record.againstFrames ? 'Even on frames' : record.forFrames > record.againstFrames
     ? `You lead by ${record.forFrames - record.againstFrames} frames`
     : `${opponent.name} leads by ${record.againstFrames - record.forFrames} frames`}</h2>
   <p>{record.forFrames} won · {record.againstFrames} lost across {record.nights} recorded nights</p>
   <meter max={record.forFrames + record.againstFrames} value={record.forFrames} aria-label="Your share of recorded frame wins" />
 </section>}
 {record.progress.recent.length > 0 && <section className="rivalry-tile">
   <h2>Recent meetings</h2>
   <ul className="rivalry-form-strip" aria-label="Recent meetings, oldest to newest">
     {record.progress.recent.toReversed().map(night => {
       const result = resultFor(night,own)
       return <li key={night.id} className={`form-mark form-${result}`}
         aria-label={`${result === 'W' ? 'Won' : result === 'L' ? 'Lost' : result === 'D' ? 'Draw' : 'Result unavailable'} · ${displayDate(night.date)}`}>{result}</li>
     })}
   </ul>
   <details><summary>Meeting scores</summary><ul>{record.progress.recent.toReversed().map(night => <li key={night.id}>
     {displayDate(night.date)} · {night.participants.find(p=>p.player_id===own)?.frames_won??'—'}–{night.participants.find(p=>p.player_id===opponent.id)?.frames_won??'—'}
   </li>)}</ul></details>
 </section>}
 <details className="rivalry-detail" onToggle={event => setProgressOpen(event.currentTarget.open)}>
 <summary>Rivalry over time</summary>
 {progressOpen && <>{record.progress.sameDay&&<p className="stats-note">Same-day nights are grouped when their order wasn’t recorded.</p>}{record.progress.ordered?<ProgressionBoundary key={`${own}/${opponent.id}`} fallback={<><p className="stats-note">Interactive chart unavailable. Showing summary.</p><NightTrend series={record.progress.series} labels={[ownName,opponent.name]}/></>}><Suspense fallback={<PuleLoading label="Loading rivalry trend" />}><RivalryProgression key={`${own}/${opponent.id}`} nights={pairNights} series={record.progress.series} ownId={own} opponentId={opponent.id} labels={[ownName,opponent.name]}/></Suspense></ProgressionBoundary>:<p className="stats-note">Progress needs clearly dated match results.</p>}</>}
 </details>
 </div>
}
