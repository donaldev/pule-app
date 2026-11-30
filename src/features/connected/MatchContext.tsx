import type { ConnectedGame } from './useConnectedGame'
import { playerContextLabel } from './matchupPresentation'

/** Existing authorized histories, not a claim that each container is an exact matchup. */
export function MatchContext({ game, labelText = 'Saved matches' }: { game: ConnectedGame; labelText?: string }) {
  const catalog = game.matchupCatalog
  const groups = game.groups.filter(group => group.id !== catalog?.setup_group_id || catalog.setup_has_matches !== false)
  if (!groups.length) return null
  const selected = groups.some(group => group.id === game.groupId)
  const profiles = game.playerContexts ?? []
  const participants = (id: string) => game.matchupCatalog?.matchups.find(m=>m.group_id===id)?.player_ids
  const label = (id: string, index: number) => playerContextLabel(
    profiles.filter(p => p.group_id === id && (!participants(id) || participants(id)!.includes(p.player_id))), `Saved matches ${index + 1}`,
  )
  return <div className="results-context">
    {groups.length > 1 || !selected ? <label>{labelText}<select value={selected ? game.groupId : ''} disabled={game.busy} onChange={e => game.selectGroup(e.target.value, false)}>
      {!selected && <option value="" disabled>Choose saved matches</option>}
      {groups.map((g, index) => <option value={g.id} key={g.id}>{label(g.id, index)} · {index + 1}</option>)}
    </select></label> : <span>{labelText !== 'Saved matches' && <small>{labelText}</small>}{playerContextLabel((game.options?.players ?? []).filter(p=>!participants(game.groupId) || participants(game.groupId)!.includes(p.player_id)))}</span>}
  </div>
}
