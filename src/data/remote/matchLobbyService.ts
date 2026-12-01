import { actorAuthorization, getSupabase } from './supabase'
import type { Database, SessionState } from './database.types'
import { DatabaseOperationError } from './scoringService'

type Functions = Database['app']['Functions']

export interface PlayNight {
  id: string
  status: 'draft' | 'active'
  venue: string | null
}

export interface MatchLobby {
  match: SessionState
  can_manage: boolean
  can_allow_readd: boolean
  players: { id: string; organizer: boolean; registered: boolean }[]
  venues: string[]
  previous_guests: { id: string; name: string; played: boolean }[]
}

async function request<Name extends keyof Functions>(userId: string, name: Name, args: Functions[Name]['Args']) {
  const authorization = await actorAuthorization(userId)
  const { data, error } = await getSupabase().rpc(name, args)
    .setHeader('Authorization', authorization).retry(false).abortSignal(AbortSignal.timeout(20_000))
  if (error) throw new DatabaseOperationError(error)
  return data
}

export async function listPlayNights(userId: string) {
  const data = await request(userId, 'get_my_play_nights', {})
  if (!Array.isArray(data)) throw new Error('Saved match nights could not be loaded.')
  return data as unknown as PlayNight[]
}

export async function getMatchLobby(userId: string, id: string) {
  const data = await request(userId, 'get_match_lobby_options', { p_session: id }) as unknown as MatchLobby
  if (data?.match?.session?.id !== id || data.match.session.group_id !== null
    || !Array.isArray(data.match.participants) || !Array.isArray(data.players)
    || !Array.isArray(data.venues) || !Array.isArray(data.previous_guests)) {
    throw new Error('Match lobby could not be loaded.')
  }
  return data
}

export async function openMatchLobby(userId: string, operation: string) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const data = await request(userId, 'create_match_night', { p_operation: operation, p_venue: null, p_timezone: timezone })
  if (!data?.session_id) throw new Error('Match night could not be opened.')
  return data.session_id
}

export function saveLobbyChange(userId: string, args: Functions['update_match_lobby']['Args']) {
  return request(userId, 'update_match_lobby', args)
}

export function addLobbyGuest(userId: string, args: Functions['add_match_guest']['Args']) {
  return request(userId, 'add_match_guest', args)
}

export async function allowEstablishedOpponent(userId: string, matchId: string) {
  if (await request(userId, 'allow_established_opponent', { p_session: matchId }) !== true) {
    throw new Error('Playing permission could not be saved.')
  }
}

export async function listPlayingPermissions(userId: string) {
  const data = await request(userId, 'get_my_playing_permissions', {})
  if (!Array.isArray(data)) throw new Error('Playing permissions could not be loaded.')
  return data as unknown as { id: string; organiser: string | null }[]
}

export async function revokePlayingPermission(userId: string, id: string) {
  if (await request(userId, 'revoke_playing_permission', { p_permission: id }) !== true) {
    throw new Error('Playing permission could not be removed.')
  }
}
