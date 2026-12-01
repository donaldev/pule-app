import { actorAuthorization, getSupabase } from '../../data/remote/supabase'

import type { MatchCameraState } from '../../data/remote/database.types'

export const matchCameraLabels = { disconnected: 'Disconnected', ready: 'Ready', recording: 'Recording', saving: 'Saving video', unavailable: 'Camera unavailable' }

export async function getMatchCamera(userId: string, sessionId: string) {
  const { data, error } = await getSupabase().rpc('get_match_camera', { p_session: sessionId })
    .setHeader('Authorization', await actorAuthorization(userId)).retry(false)
    .abortSignal(AbortSignal.timeout(2500))
  if (error) throw error
  return data
}

export async function reportMatchCamera(userId: string, sessionId: string, device: string, state: MatchCameraState, frame: string | null) {
  const { data, error } = await getSupabase().rpc('match_camera_heartbeat', {
    p_session: sessionId, p_device: device, p_state: state, p_frame: frame,
  }).setHeader('Authorization', await actorAuthorization(userId)).retry(false)
    .abortSignal(AbortSignal.timeout(2500))
  if (error) throw error
  return data
}

export async function requestMatchCamera(userId: string, sessionId: string, device: string, frame: string) {
  const { data, error } = await getSupabase().rpc('request_match_camera_frame', {
    p_session: sessionId, p_device: device, p_frame: frame,
  }).setHeader('Authorization', await actorAuthorization(userId)).retry(false).abortSignal(AbortSignal.timeout(3000))
  if (error) throw error
  return data
}
