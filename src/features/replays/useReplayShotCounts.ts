import { useEffect, useState } from 'react'
import { getReplayShotWorkspace } from '../../data/remote/replayService'

type PublishedReplay = { frame_id: string; storage_path: string | null }
export type ReplayShotCounts = { watchable: number; awaiting: number }

export function useReplayShotCounts(userId: string, replays: PublishedReplay[], revision: number) {
  const paths = JSON.stringify(replays.flatMap(r => r.storage_path ? [[r.frame_id, r.storage_path]] : []).sort())
  const [result, setResult] = useState<{ userId: string; counts: Map<string, ReplayShotCounts> }>()

  useEffect(() => {
    const controller = new AbortController()
    const entries = JSON.parse(paths) as [string, string][]
    async function load() {
      const counts = new Map<string, ReplayShotCounts>()
      // Use the existing caller-scoped workspace and limit concurrent requests.
      for (let offset = 0; offset < entries.length && !controller.signal.aborted; offset += 4) {
        const batch = await Promise.allSettled(entries.slice(offset, offset + 4).map(async ([frameId, path]) => {
          const { shots, rejectedCount } = await getReplayShotWorkspace(userId, frameId, path, controller.signal)
          if (shots.length || rejectedCount) {
            const watchable = shots.filter(shot => shot.confidence === 'high' || shot.accepted).length
            counts.set(path, { watchable, awaiting: shots.length - watchable })
          }
        }))
        // Successful rows are still useful if one workspace was unavailable.
        if (controller.signal.aborted) return
        if (batch.some(row => row.status === 'fulfilled')) setResult({ userId, counts: new Map(counts) })
      }
    }
    void load()
    return () => controller.abort()
  }, [userId, paths, revision])

  return result?.userId === userId ? result.counts : undefined
}
