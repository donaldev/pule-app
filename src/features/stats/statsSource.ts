import { getPersonalPerformance } from '../../data/remote/performanceService'
import { getFrameSummary } from '../../data/remote/framePerformanceService'
import { actorAuthorization } from '../../data/remote/supabase'

/** Shared only for the lifetime of the signed-in Stats screen. */
export function createStatsSource(userId: string) {
  let personal: ReturnType<typeof getPersonalPerformance> | undefined
  const summaries = new Map<string, ReturnType<typeof getFrameSummary>>()

  async function scoped<T>(load: (authorization: string) => Promise<T>) {
    const authorization = await actorAuthorization(userId)
    const value = await load(authorization)
    await actorAuthorization(userId)
    return value
  }

  return {
    async personal() {
      await actorAuthorization(userId)
      return personal ??= scoped(getPersonalPerformance).catch(error => {
        personal = undefined
        throw error
      })
    },
    async frames(playerId: string) {
      await actorAuthorization(userId)
      const cached = summaries.get(playerId)
      if (cached) return cached
      const request = scoped(authorization => getFrameSummary(playerId, null, authorization)).catch(error => {
        summaries.delete(playerId)
        throw error
      })
      summaries.set(playerId, request)
      return request
    },
  }
}

export type StatsSource = ReturnType<typeof createStatsSource>
