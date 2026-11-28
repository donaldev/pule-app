import { getReplayShotWorkspace, signFrameReplay } from '../../data/remote/replayService'
import type { ReplayShot } from '../../data/remote/database.types'

export async function downloadSavedShot(userId: string, frameId: string, shot: ReplayShot, filename: string, signal: AbortSignal) {
  const workspace = await getReplayShotWorkspace(userId, frameId, shot.storage_path, signal)
  const saved = workspace.shots.find(row => row.candidate_key === shot.candidate_key && (row.confidence === 'high' || row.accepted))
  if (!saved) throw Error('This shot is no longer available.')
  const { extractShot } = await import('./shotMedia')
  const clip = await extractShot(await signFrameReplay(userId, saved), {
    start: saved.effective_replay_start_ms, end: saved.effective_replay_end_ms,
  }, signal)
  signal.throwIfAborted()
  const url = URL.createObjectURL(clip)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
