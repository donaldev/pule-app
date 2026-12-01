import type { Database, Json } from './database.types'
import { actorAuthorization, getSupabase } from './supabase'
import { DatabaseOperationError } from './scoringService'

type Functions = Database['app']['Functions']
export type InvitationPreview =
  | { status: 'joined'; match_id: string; match_status: 'draft' | 'active' | 'finalized' }
  | { status: 'open'; organizer?: string | null; venue?: string | null }
  | { status: 'invalid' | 'closed' }

export interface JoinLobbyOverview {
  revision: number
  status: 'draft' | 'active' | 'finalized' | 'abandoned'
  opponents: { id: string; name: string; can_add: boolean }[]
}

async function request<Name extends keyof Functions>(userId: string | undefined, name: Name, args: Functions[Name]['Args']) {
  const rpc = getSupabase().rpc(name, args).retry(false).abortSignal(AbortSignal.timeout(20_000))
  if (userId) rpc.setHeader('Authorization', await actorAuthorization(userId))
  const { data, error } = await rpc
  if (error) throw new DatabaseOperationError(error)
  return data
}

function asPreview(data: Json | null): InvitationPreview {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invitation status is unavailable.')
  if (data.status === 'joined' && (typeof data.match_id !== 'string'
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.match_id))) throw new Error('Match destination is unavailable.')
  if (!['joined','open','invalid','closed'].includes(String(data.status))) {
    throw new Error('Invitation status is unavailable.')
  }
  return data as InvitationPreview
}

export async function previewMatchJoin(token: string, userId?: string) {
  return asPreview(await request(userId, 'preview_match_invite', { p_token: token }))
}

export async function joinMatchNight(userId: string, token: string) {
  return asPreview(await request(userId, 'accept_match_invite', { p_token: token }))
}

export async function getMatchJoinLink(userId: string, matchId: string) {
  const token = await request(userId, 'get_match_join_link', { p_session: matchId })
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Join link could not be opened.')
  return token
}

export async function getJoinLobbyOverview(userId: string, matchId: string) {
  const data = await request(userId, 'get_join_lobby_overview', { p_session: matchId }) as unknown as JoinLobbyOverview
  if (!data || !Array.isArray(data.opponents) || !Number.isSafeInteger(data.revision)) {
    throw new Error('Match lobby could not be loaded.')
  }
  return data
}
