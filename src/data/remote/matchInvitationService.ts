import type { Database, Json } from './database.types'
import { actorAuthorization, getSupabase } from './supabase'
import { DatabaseOperationError } from './scoringService'

type Functions = Database['app']['Functions']
export type InviteDecision = Functions['decide_match_invite']['Args']['p_decision']
export type InvitationPreview =
  | { status: 'joined'; match_id: string; match_status: 'draft' | 'active' | 'finalized' }
  | { status: 'open' | 'pending'; organizer?: string | null; venue?: string | null }
  | { status: 'invalid' | 'expired' | 'closed' | 'restricted' | 'declined' | 'revoked' }

export interface InviteOverview {
  revision: number
  status: 'draft' | 'active' | 'finalized' | 'abandoned'
  invites: { id: string; state: 'issued' | 'requested'; name: string | null; unrestricted: boolean; expires_at: string }[]
  opponents: { id: string; name: string }[]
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
  if (!['joined','open','pending','invalid','expired','closed','restricted','declined','revoked'].includes(String(data.status))) {
    throw new Error('Invitation status is unavailable.')
  }
  return data as InvitationPreview
}

export async function previewMatchInvite(token: string, userId?: string) {
  return asPreview(await request(userId, 'preview_match_invite', { p_token: token }))
}

export async function acceptMatchInvite(userId: string, token: string) {
  return asPreview(await request(userId, 'accept_match_invite', { p_token: token }))
}

export async function getOpenMatchInvite(userId: string, matchId: string) {
  const token = await request(userId, 'get_open_match_invite', { p_session: matchId })
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Invitation could not be opened.')
  return token
}

export async function createMatchInvite(userId: string, args: Functions['create_match_invite']['Args']) {
  const id = await request(userId, 'create_match_invite', args)
  if (!id) throw new Error('Invitation could not be created.')
  return id
}

export async function getMatchInvites(userId: string, matchId: string) {
  const data = await request(userId, 'get_match_invites', { p_session: matchId }) as unknown as InviteOverview
  if (!data || !Array.isArray(data.invites) || !Array.isArray(data.opponents) || !Number.isSafeInteger(data.revision)) {
    throw new Error('Invitations could not be loaded.')
  }
  return data
}

export async function decideMatchInvite(userId: string, matchId: string, inviteId: string, decision: InviteDecision) {
  return request(userId, 'decide_match_invite', { p_session: matchId, p_invite: inviteId, p_decision: decision })
}
