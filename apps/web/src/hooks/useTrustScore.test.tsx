import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TrustScoreResult } from '@/nostr/contextvm'
import type * as ContextVM from '@/nostr/contextvm'

const service = vi.hoisted(() => ({
  calculate: vi.fn(),
  cache: new Map<string, TrustScoreResult>(),
  instance: false,
  snapshot: [] as TrustScoreResult[],
  connect: vi.fn(),
}))

vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ user: undefined }) }))
vi.mock('@nostube/core/instance-config', () => ({
  getInstanceConfig: () => (service.instance ? {} : null),
}))
vi.mock('@/data/trust-scores.json', async () => {
  const { packTrustSnapshot } = await import('@/lib/trust-snapshot')
  return {
    get default() {
      return packTrustSnapshot('', '', service.snapshot)
    },
  }
})
vi.mock('@/nostr/contextvm', async importOriginal => ({
  ...(await importOriginal<typeof ContextVM>()),
  connectContextVM: service.connect,
  disconnectContextVM: vi.fn(),
  calculateTrustScores: service.calculate,
}))
vi.mock('@/lib/trust-score-db', () => ({
  getCachedResults: vi.fn(async (pubkeys: string[]) => ({
    results: new Map(pubkeys.map(pubkey => [pubkey, service.cache.get(pubkey) ?? null])),
    stale: new Set<string>(),
  })),
  setCachedResults: vi.fn(async (results: TrustScoreResult[]) => {
    for (const result of results) service.cache.set(result.targetPubkey, result)
  }),
  clearAllCached: vi.fn(),
  pruneExpired: vi.fn(),
}))

const pubkey = 'a'.repeat(64)
const score = (value: number): TrustScoreResult => ({
  sourcePubkey: 'b'.repeat(64),
  targetPubkey: pubkey,
  score: value,
  components: {
    distanceWeight: 1,
    socialDistance: 2,
    normalizedDistance: 0.5,
    validators: { video_creator_activity: { score: value } },
  },
  computedAt: '2026-10-19T12:00:00Z',
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
  service.cache.clear()
  service.cache.set(pubkey, score(0.2))
  service.calculate.mockReset()
  service.instance = false
  service.snapshot.length = 0
  service.connect.mockReset().mockResolvedValue({})
})

afterEach(() => {
  cleanup()
  vi.clearAllTimers()
  vi.useRealTimers()
})

async function tick(ms = 300) {
  await snapshotLoaded()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

// The bundled snapshot is a lazy chunk; fake timers do not advance module loading.
async function snapshotLoaded() {
  await act(async () => {
    await vi.dynamicImportSettled()
  })
}

describe('trust score refresh on activation', () => {
  it('keeps fresh cached scores visible while refreshing and updates every consumer', async () => {
    // Re-import after resetModules to isolate the singleton cache and pending retry timers.
    const hooks = await import('./useTrustScore')
    let response = Promise.withResolvers<TrustScoreResult[]>()
    service.calculate.mockImplementation(() => response.promise)
    const { result, rerender } = renderHook(
      ({ open }) => {
        hooks.useTrustScoreProvider()
        return {
          badge: hooks.useTrustScore(pubkey),
          detail: hooks.useTrustScoreDetail(open ? pubkey : undefined),
        }
      },
      { initialProps: { open: false } }
    )
    await tick()
    expect(result.current.badge.score).toBe(0.2)
    expect(service.calculate).not.toHaveBeenCalled()

    rerender({ open: true })
    await tick()
    expect(result.current.detail.result?.score).toBe(0.2)
    expect(result.current.detail.isLoading).toBe(false)
    expect(service.calculate).toHaveBeenCalledTimes(1)
    rerender({ open: false })
    rerender({ open: true })
    await tick()
    expect(service.calculate).toHaveBeenCalledTimes(1)
    await act(async () => {
      response.resolve([score(0.9)])
    })
    expect(result.current.detail.result?.score).toBe(0.9)
    expect(result.current.badge.score).toBe(0.9)
    expect(result.current.badge.globalScore).toBe(0.9)

    rerender({ open: false })
    response = Promise.withResolvers<TrustScoreResult[]>()
    await tick()
    expect(service.calculate).toHaveBeenCalledTimes(1)
    rerender({ open: true })
    await tick()
    expect(result.current.detail.result?.score).toBe(0.9)
    expect(service.calculate).toHaveBeenCalledTimes(2)
    await act(async () => {
      response.resolve([score(0.7)])
    })
    expect(result.current.badge.score).toBe(0.7)
  })

  it('retains the cache after failed attempts and retries on the next visit', async () => {
    // Re-import after resetModules to isolate the singleton cache and pending retry timers.
    const hooks = await import('./useTrustScore')
    service.calculate.mockRejectedValue(new Error('trust service unavailable'))
    const { result, rerender } = renderHook(
      ({ active }) => {
        hooks.useTrustScoreProvider()
        return hooks.useTrustScoreDetail(active ? pubkey : undefined)
      },
      { initialProps: { active: true } }
    )
    await tick()
    await tick(20000)
    expect(service.calculate).toHaveBeenCalledTimes(3)
    expect(result.current.result?.score).toBe(0.2)
    expect(result.current.isLoading).toBe(false)

    service.calculate.mockResolvedValue([score(0.8)])
    rerender({ active: false })
    rerender({ active: true })
    await tick()
    expect(service.calculate).toHaveBeenCalledTimes(4)
    expect(result.current.result?.score).toBe(0.8)
  })

  it('does not contact ContextVM for server instances', async () => {
    service.instance = true
    service.snapshot.push(score(0.8))
    // Re-import after resetModules to isolate the singleton cache and pending retry timers.
    const hooks = await import('./useTrustScore')
    const { result } = renderHook(() => hooks.useTrustScoreDetail(pubkey))
    await tick()
    expect(service.calculate).not.toHaveBeenCalled()
    expect(result.current.result).toBeNull()
  })
})

describe('bundled stale trust scores', () => {
  it('shows bundled scores immediately and refreshes after connection failure without losing them', async () => {
    service.cache.clear()
    service.snapshot.push(score(0.8))
    service.connect.mockRejectedValueOnce(new Error('relay unavailable'))
    // Re-import after resetModules: static imports would retain singleton state between tests.
    const hooks = await import('./useTrustScore')
    const { result } = renderHook(() => {
      hooks.useTrustScoreProvider()
      return hooks.useTrustScore(pubkey)
    })
    // The snapshot chunk loads asynchronously; the score appears without waiting for the batch.
    await snapshotLoaded()
    expect(result.current).toEqual({ score: 0.8, globalScore: 0.8, isLoading: false })
    await tick()
    expect(result.current.score).toBe(0.8)
    expect(service.cache.has(pubkey)).toBe(false)
    service.calculate.mockResolvedValue([score(0.1)])
    await tick(10000)
    expect(result.current.score).toBe(0.1)
    expect(service.cache.get(pubkey)?.score).toBe(0.1)
  })

  it('prefers a newer fresh persistent result without refreshing it', async () => {
    service.snapshot.push(score(0.8))
    service.cache.set(pubkey, { ...score(0.1), computedAt: 1793880000 })
    // Re-import after resetModules: static imports would retain singleton state between tests.
    const hooks = await import('./useTrustScore')
    const { result } = renderHook(() => {
      hooks.useTrustScoreProvider()
      return hooks.useTrustScore(pubkey)
    })
    await tick()
    expect(result.current.score).toBe(0.1)
    expect(service.calculate).not.toHaveBeenCalled()
  })

  it('keeps the newer snapshot over an older persistent result and revalidates it', async () => {
    service.snapshot.push(score(0.8))
    service.cache.set(pubkey, { ...score(0.1), computedAt: '2026-10-01T12:00:00Z' })
    service.calculate.mockResolvedValue([score(0.6)])
    // Re-import after resetModules: static imports would retain singleton state between tests.
    const hooks = await import('./useTrustScore')
    const { result } = renderHook(() => {
      hooks.useTrustScoreProvider()
      return hooks.useTrustScore(pubkey)
    })
    await snapshotLoaded()
    expect(result.current.score).toBe(0.8)
    await tick()
    expect(result.current.score).toBe(0.6)
  })

  it('settles unknown authors after repeated connection failures instead of loading forever', async () => {
    service.cache.clear()
    service.connect.mockRejectedValue(new Error('relay unavailable'))
    // Re-import after resetModules: static imports would retain singleton state between tests.
    const hooks = await import('./useTrustScore')
    const { result } = renderHook(() => {
      hooks.useTrustScoreProvider()
      return hooks.useTrustScore(pubkey)
    })
    await tick()
    await tick(20000)
    expect(result.current).toEqual({ score: null, globalScore: null, isLoading: false })
    expect(hooks.hasPendingTrustScores([pubkey])).toBe(false)
  })
})
