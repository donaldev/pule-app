/** Hand-maintained migration contract. Regenerate from local Supabase before UI wiring. */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]
export type UUID = string
export type SessionRoster = [UUID, UUID, ...UUID[]]
export type FramePair = [UUID, UUID]
export type SpecialEvent = 'regular' | 'golden_break' | 'break_and_run' | 'dry_clearance' | 'super_foul'
export type Pocket = 'TL' | 'TM' | 'TR' | 'BL' | 'BM' | 'BR'
export interface SessionRow {
  id: UUID; group_id: UUID | null; venue_id: UUID | null; venue_name?: string | null; season_id: UUID | null; rule_version_id: UUID
  status: 'draft' | 'active' | 'finalized' | 'abandoned'; origin: 'native' | 'imported'
  record_kind: 'frame_log' | 'result_only'
  result_authority: 'native_frames' | 'approved_historical_reported'
  result_quality: 'approved' | 'disputed' | 'unknown'
  sequence_quality: 'reconciled' | 'partial' | 'disputed' | 'not_recorded'; detail_eligible: boolean
  occurred_on: string | null; occurred_at: string | null; timezone_snapshot: string | null
  date_precision: 'instant' | 'date_only' | 'unknown'; started_at: string | null; finalized_at: string | null
  revision: number; import_batch_id: UUID | null; legacy_match_id: string | null
  created_at: string; initial_breaker_id: UUID | null
}
export interface ReplayUploadStatus {
 upload_id: UUID; frame_id: UUID; session_id: UUID; storage_path: string; bucket: 'frame-recordings' | 'pule-frame-recordings'; source_provider?: 'supabase' | 'r2'
 status: 'reserved' | 'committed' | 'cleanup' | 'cleaned'; expected_bytes: number; content_type: 'video/mp4'; expires_at: string
 processing_status?: 'uploaded' | 'queued' | 'processing' | 'completed' | 'failed' | null
 retain_until?: string | null; attempts?: number | null; failure_code?: string | null
}
export interface FrameRecordingState { frame_id: UUID; state: 'uploading' | 'processing' | 'cleanup'; owned: boolean; failed: boolean }
export interface FrameReplay { frame_id: UUID; group_id: UUID | null; session_id: UUID; storage_path: string; created_at: string }
export interface ReplayShot {
  storage_path: string; candidate_key: string; shot_number: number
  confidence: 'high' | 'possible'; accepted: boolean; revision: number; favourite?: boolean
  source_start_ms: number; source_end_ms: number
  segment_source_start_ms: number; segment_source_end_ms: number
  segment_replay_start_ms: number; segment_replay_end_ms: number
  edited_source_start_ms: number | null; edited_source_end_ms: number | null
  effective_replay_start_ms: number; effective_replay_end_ms: number
  edit_needs_review: boolean
}
export type RejectedReplayShot = Pick<ReplayShot, 'storage_path' | 'candidate_key' | 'shot_number' | 'revision'
  | 'effective_replay_start_ms' | 'effective_replay_end_ms'>
export type ReplayShotAction = 'accept' | 'unaccept' | 'reject' | 'restore' | 'edit' | 'reset_bounds'
export type MyShot = ReplayShot & ReplayMatch & { frame_id: UUID; frame_number: number; opponent: string | null }
export interface ReplayMatch {
  venue_name: string
  occurred_on: string | null
}
export type MyReplay = ReplayMatch & {
  session_id: UUID
  frame_id: UUID
  frame_number: number
} & (
  { status: 'ready'; storage_path: string; can_delete: boolean }
  | { status: 'queued' | 'processing'; storage_path: null; can_delete: false }
)
export interface FrameParticipant { player_id: UUID; side: 1 | 2; foul_count: number | null }
export interface SavedFrame {
  id: UUID; group_id: UUID | null; session_id: UUID; frame_number: number
  status: 'running' | 'paused' | 'completed' | 'voided'; origin: 'native' | 'imported'
  winner_id: UUID | null; breaker_id: UUID | null; offender_id: UUID | null
  potted_on_break: boolean | null; black_pocket_code: Pocket | null; special_event: SpecialEvent | null
  elapsed_ms: number | null; running_since: string | null; started_at: string | null; completed_at: string | null
  duration_quality: 'server_measured' | 'imported_unverified' | 'unknown'
  detail_eligible: boolean; quality_flags: Json; revision: number; source_record_id: UUID | null
  participants: FrameParticipant[]
}
export type MatchCameraState = 'ready' | 'recording' | 'saving' | 'unavailable'
export type MatchCameraStatus = { state: MatchCameraState; device_id: string; frame_id: string | null } | { state: 'disconnected' }
export type MatchCameraHeartbeat = { state: 'connected'; frame_id: string | null } | { state: 'occupied' } | { state: 'closed' }
export interface SessionState {
  can_score?: boolean
  can_set_up_camera?: boolean
  can_abandon?: boolean
  session: SessionRow
  participants: { player_id: UUID; side: number; display_name: string }[]
  standings: SessionStanding[]
  scores: Record<UUID, number | null>
  frames: SavedFrame[]
  corrections: { revision: number; reason: string; committed_at: string }[]
}
export type NightResult = Pick<SessionState, 'participants' | 'scores'> & {
  session: Pick<SessionRow, 'id' | 'status' | 'record_kind' | 'occurred_on' | 'venue_name'> & { venue_id?: UUID | null }
}
export interface SessionStanding { player_id: UUID; frames_won: number; frames_lost: number | null; frames_played: number | null; rank: number | null }
export interface SetupResult { removed?: boolean; mode?: string; invitation_id?: UUID; expires_at?: string; matchup?: boolean; player_ids?: UUID[]; created?: boolean; id: UUID; group_id: UUID; name?: string; display_name?: string; role?: string; ownership_state?: string; label?: string; validation_version?: number; breaker_policy?: string }
export interface Standing { player_id: UUID; display_name: string; nights: number; wins: number; losses: number; draws: number; frames_won: number; frames_lost: number | null; frames_played: number | null; two_player_nights: number; multiplayer_nights: number; unknown_loss_nights: number }
type ReadTable<Row> = { Row: { [Key in keyof Row]: Row[Key] }; Insert: never; Update: never; Relationships: [] }
type Command<Extra> = { p_operation: UUID; p_session: UUID; p_expected_revision: number } & Extra
export interface Database {
  app: {
    Tables: {
      frame_replays: ReadTable<FrameReplay>
      match_sessions: ReadTable<SessionRow>
      groups: ReadTable<{ id: UUID; name: string; timezone: string; status: 'active' | 'archived'; created_at: string }>
      group_players: ReadTable<{ group_id: UUID; player_id: UUID; display_name: string; status: 'active' | 'archived' }>
      venues: ReadTable<{ id: UUID; group_id: UUID; display_name: string }>
      seasons: ReadTable<{ id: UUID; group_id: UUID; name: string; starts_on: string | null; ends_before: string | null; assignment_mode: 'date_range' | 'manual_legacy' }>
      rule_versions: ReadTable<{ id: UUID; group_id: UUID; label: string; rules_status: 'verified' | 'legacy_unknown'; breaker_policy: 'explicit_per_frame'; validation_version: number }>
    }
    Views: Record<string, never>
    Functions: {
      get_replay_table_calibration: { Args: { p_frame: UUID; p_path: string }; Returns: { corners: number[][]; width: number; height: number } | null }
      get_frame_replay_shot_workspace: { Args: { p_frame: UUID }; Returns: { shots: ReplayShot[]; rejected_count: number } | null }
      set_frame_replay_shot_favourite: {
        Args: { p_frame: UUID; p_path: string; p_candidate: string; p_favourite: boolean }; Returns: boolean
      }
      list_rejected_replay_shots: { Args: { p_frame: UUID; p_path: string }; Returns: RejectedReplayShot[] }
      reset_replay_shot_review: { Args: { p_frame: UUID; p_path: string }; Returns: number }
      list_frame_replay_shots: { Args: { p_frame: UUID }; Returns: ReplayShot[] }
      review_frame_replay_shot: {
        Args: { p_frame: UUID; p_path: string; p_candidate: string; p_revision: number; p_action: ReplayShotAction; p_start_ms?: number; p_end_ms?: number }
        Returns: number
      }
      get_my_golden_breaks: { Args: Record<never, never>; Returns: MyShot[] }
      get_my_shots: { Args: Record<never, never>; Returns: MyShot[] }
      get_my_replays: { Args: Record<never, never>; Returns: MyReplay[] }
      get_session_frame_recordings: { Args: {p_session:UUID};Returns:FrameRecordingState[] }
      get_my_frame_recording: { Args: {p_frame:UUID};Returns:ReplayUploadStatus | null }
      remove_frame_replay: { Args: {p_frame:UUID;p_upload?:UUID;p_operation?:UUID;p_path?:string};Returns:undefined }
      reserve_frame_replay_upload: { Args: {p_operation:UUID;p_frame:UUID;p_bytes:number;p_content_type?:string};Returns:ReplayUploadStatus }
      finalize_frame_replay_upload: { Args: {p_upload:UUID};Returns:ReplayUploadStatus }
      get_my_frame_replay_upload: { Args: {p_upload:UUID};Returns:ReplayUploadStatus }
      queue_frame_replay_processing: { Args: {p_upload:UUID;p_corners:Json;p_width:number;p_height:number};Returns:ReplayUploadStatus }
      create_player_invitation: { Args: {p_operation:UUID;p_group:UUID;p_player:UUID;p_email:string;p_token_hash:string};Returns:SetupResult }
      accept_player_invitation: { Args: {p_operation:UUID;p_token:string;p_token_hash:string};Returns:SetupResult }
      revoke_player_invitation: { Args: {p_operation:UUID;p_invitation:UUID};Returns:SetupResult }
      preview_player_invitation: { Args: {p_token:string};Returns:Json }
      get_my_player_invitations: { Args: Record<never,never>;Returns:Json }
      get_my_player_stats: { Args: Record<never,never>;Returns:Json }
      get_my_matchups: { Args: Record<never, never>; Returns: Json }
      resolve_matchup: { Args: { p_operation: UUID; p_players: UUID[]; p_timezone: string }; Returns: SetupResult }
      lookup_operation_receipt: { Args: { p_operation: UUID }; Returns: Json }
      create_group: { Args: { p_operation: UUID; p_name: string; p_timezone: string }; Returns: SetupResult }
      remove_match: {Args:{p_operation:UUID;p_session:UUID;p_expected_revision:number;p_mode:'abandon'|'delete'};Returns:Omit<SetupResult,'group_id'> & {group_id:UUID|null}}
      get_match_removal: {Args:{p_session:UUID};Returns:Omit<SetupResult,'group_id'> & {group_id:UUID|null}}
      get_my_player_initialization: {Args:Record<never,never>;Returns:Json}
      initialize_my_player: {Args:{p_operation:UUID;p_name?:string|null};Returns:Omit<SetupResult,'group_id'> & {group_id:UUID|null}}
      get_my_frame_summary: {Args:{p_opponent?:UUID|null};Returns:Json}
      get_my_performance: {Args:Record<never,never>;Returns:Json}
      get_guest_email_claim: {Args:Record<never,never>;Returns:Json}
      claim_guest_email: {Args:{p_operation:UUID;p_player:UUID};Returns:SetupResult}
      find_guest_by_email: {Args:{p_email:string};Returns:Json}
      create_guest_with_email: {Args:{p_operation:UUID;p_group:UUID;p_name:string;p_email:string};Returns:SetupResult}
      create_guest: { Args: { p_operation: UUID; p_group: UUID; p_name: string }; Returns: SetupResult }
      create_venue: { Args: { p_operation: UUID; p_group: UUID; p_name: string }; Returns: SetupResult }
      adopt_rule_version: { Args: { p_operation: UUID; p_group: UUID; p_label: string; p_confirm_review: boolean }; Returns: SetupResult }
      get_my_memberships: { Args: Record<never, never>; Returns: { group_id: UUID; role: 'viewer' | 'scorer' | 'admin' | 'owner' }[] }
      get_match_join_link: { Args: { p_session: UUID }; Returns: string }
      preview_match_invite: { Args: { p_token: string }; Returns: Json }
      accept_match_invite: { Args: { p_token: string }; Returns: Json }
      get_my_independent_history: { Args: Record<never, never>; Returns: Json }
      get_join_lobby_overview: { Args: { p_session: UUID }; Returns: Json }
      get_match_camera: { Args: { p_session: UUID }; Returns: MatchCameraStatus }
      match_camera_heartbeat: { Args: { p_session: UUID; p_device: UUID; p_state: MatchCameraState; p_frame: UUID | null }; Returns: MatchCameraHeartbeat }
      request_match_camera_frame: { Args: { p_session: UUID; p_device: UUID; p_frame: UUID }; Returns: boolean }
      get_my_match_overview: { Args: { p_include_latest: boolean }; Returns: Json }
      get_my_play_nights: { Args: Record<never,never>; Returns: Json }
      get_match_lobby_options: { Args: { p_session: UUID }; Returns: Json }
      update_match_lobby: { Args: Command<{ p_action: 'venue' | 'breaker' | 'remove' | 'previous_guest' | 'established_opponent' | 'cancel'; p_player?: UUID | null; p_venue?: string | null }>; Returns: { session_id: UUID; revision: number } }
      create_match_night: { Args: { p_operation: UUID; p_venue: string | null; p_timezone: string }; Returns: { session_id: UUID } }
      add_match_guest: { Args: Command<{ p_name: string; p_email: string }>; Returns: { session_id: UUID; player_id: UUID; revision: number } }
      delegate_match_scoring: { Args: Command<{ p_player: UUID }>; Returns: SessionState }
      start_match_night: { Args: Command<{ p_breaker: UUID }>; Returns: SessionState }
      start_session: { Args: { p_operation: UUID; p_group: UUID; p_venue: UUID; p_rule_version: UUID; p_players: SessionRoster; p_breaker: UUID; p_season?: UUID | null }; Returns: SessionState }
      start_frame: { Args: Command<{ p_players: FramePair; p_breaker: UUID }>; Returns: SessionState }
      complete_frame: { Args: Command<{ p_frame: UUID; p_winner: UUID; p_p1_fouls: number; p_p2_fouls: number; p_potted_on_break: boolean; p_special: SpecialEvent; p_pocket?: Pocket | null; p_offender?: UUID | null }>; Returns: SessionState }
      correct_frame: { Args: Command<{ p_frame: UUID; p_winner: UUID; p_p1_fouls: number; p_p2_fouls: number; p_reason: string; p_details?: { special_event: SpecialEvent; potted_on_break: boolean; offender_id: UUID | null } | null }>; Returns: SessionState }
      finalize_session: { Args: Command<Record<never, never>>; Returns: SessionState }
      set_frame_paused: { Args: Command<{ p_frame: UUID; p_paused: boolean }>; Returns: SessionState }
      get_session_state: { Args: { p_session: UUID }; Returns: SessionState }
      get_standings: { Args: { p_group: UUID; p_season?: UUID | null }; Returns: Standing[] }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
