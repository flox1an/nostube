import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const loadCache = async () => {
  vi.resetModules()
  return import('./video-prefetch-cache')
}

const headerMap = (values: Record<string, string> = {}) => ({
  get: (name: string) => values[name.toLowerCase()] ?? null,
})

const responseWithBlob = (blob: Blob, headers: Record<string, string> = {}) =>
  ({
    ok: true,
    status: 200,
    headers: headerMap(headers),
    body: null,
    blob: vi.fn().mockResolvedValue(blob),
  }) as unknown as Response

const responseWithStream = (
  chunks: Uint8Array[],
  headers: Record<string, string> = {}
): { response: Response; cancel: ReturnType<typeof vi.fn> } => {
  let index = 0
  const cancel = vi.fn()
  const reader = {
    read: vi.fn(async () => {
      if (index < chunks.length) return { done: false, value: chunks[index++] }
      return { done: true }
    }),
    cancel,
  }
  return {
    response: {
      ok: true,
      status: 200,
      headers: headerMap(headers),
      body: { getReader: () => reader },
    } as unknown as Response,
    cancel,
  }
}

const fakeBlob = (size: number) => ({ size }) as Blob

const settle = async () => {
  for (let index = 0; index < 10; index++) await Promise.resolve()
}

const setConnection = (connection?: Record<string, unknown>) => {
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: connection,
  })
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'connection')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('video-prefetch-cache', () => {
  it('downloads and retrieves by content hash first', async () => {
    const cache = await loadCache()
    const blob = new Blob([Uint8Array.from([1, 2, 3])])
    vi.mocked(fetch).mockResolvedValue(responseWithBlob(blob))

    cache.requestPrefetch({
      sha256: 'abc',
      url: 'https://cdn.example/video.mp4',
      priority: 0,
    })
    await vi.waitFor(() =>
      expect(
        cache.getPrefetchedVideoBlob({
          sha256: 'abc',
          url: 'https://mirror.example/other.mp4',
        })
      ).toBe(blob)
    )

    cache.requestPrefetch({
      sha256: 'abc',
      url: 'https://cdn.example/video.mp4',
      priority: 0,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/video.mp4' })).toBeUndefined()
  })

  it('limits concurrent downloads, selects queued work by priority and cancels only queued work', async () => {
    const cache = await loadCache()
    const pending = new Map<string, (response: Response) => void>()
    const started: string[] = []
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      started.push(url)
      const { promise, resolve } = Promise.withResolvers<Response>()
      pending.set(url, resolve)
      return promise
    })

    const target = (url: string, priority: number) => ({
      url,
      priority,
    })
    cache.requestPrefetch(target('https://cdn.example/a.mp4', 10))
    cache.requestPrefetch(target('https://cdn.example/b.mp4', 5))
    cache.requestPrefetch(target('https://cdn.example/c.mp4', 0))
    cache.requestPrefetch(target('https://cdn.example/d.mp4', 1))

    expect(started).toEqual(['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4'])

    cache.cancelPrefetch(target('https://cdn.example/c.mp4', 0))
    cache.cancelPrefetch(target('https://cdn.example/a.mp4', 10))

    pending.get('https://cdn.example/b.mp4')!(responseWithBlob(new Blob(['b'])))
    await vi.waitFor(() =>
      expect(started).toEqual([
        'https://cdn.example/a.mp4',
        'https://cdn.example/b.mp4',
        'https://cdn.example/d.mp4',
      ])
    )

    pending.get('https://cdn.example/a.mp4')!(responseWithBlob(new Blob(['a'])))
    pending.get('https://cdn.example/d.mp4')!(responseWithBlob(new Blob(['d'])))
    await vi.waitFor(() =>
      expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/a.mp4' })).toBeDefined()
    )
    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/c.mp4' })).toBeUndefined()
    expect(started).not.toContain('https://cdn.example/c.mp4')
  })

  it('updates the priority of a queued target without starting a duplicate', async () => {
    const cache = await loadCache()
    const pending = new Map<string, (response: Response) => void>()
    const started: string[] = []
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      started.push(url)
      const { promise, resolve } = Promise.withResolvers<Response>()
      pending.set(url, resolve)
      return promise
    })

    cache.requestPrefetch({ url: 'https://cdn.example/a.mp4', priority: 0 })
    cache.requestPrefetch({ url: 'https://cdn.example/b.mp4', priority: 0 })
    cache.requestPrefetch({ url: 'https://cdn.example/c.mp4', priority: 9 })
    cache.requestPrefetch({ url: 'https://cdn.example/c.mp4', priority: 0 })
    cache.requestPrefetch({ url: 'https://cdn.example/d.mp4', priority: 5 })

    pending.get('https://cdn.example/b.mp4')!(responseWithBlob(new Blob(['b'])))
    await vi.waitFor(() => expect(started).toHaveLength(3))
    expect(started[2]).toBe('https://cdn.example/c.mp4')

    pending.get('https://cdn.example/a.mp4')!(responseWithBlob(new Blob(['a'])))
    pending.get('https://cdn.example/c.mp4')!(responseWithBlob(new Blob(['c'])))
    await vi.waitFor(() => expect(started).toHaveLength(4))
    pending.get('https://cdn.example/d.mp4')!(responseWithBlob(new Blob(['d'])))
    await vi.waitFor(() =>
      expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/d.mp4' })).toBeDefined()
    )
  })

  it('streams responses and rejects files over the size cap', async () => {
    const cache = await loadCache()
    const { response } = responseWithStream([Uint8Array.from([1, 2]), Uint8Array.from([3, 4])], {
      'content-type': 'video/webm',
    })
    vi.mocked(fetch).mockResolvedValueOnce(response)

    cache.requestPrefetch({ url: 'https://cdn.example/stream.mp4', priority: 0 })
    await vi.waitFor(() => {
      const blob = cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/stream.mp4' })
      expect(blob?.size).toBe(4)
      expect(blob?.type).toBe('video/webm')
    })

    const largeBlob = vi.fn().mockResolvedValue(new Blob(['x']))
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: headerMap({ 'content-length': String(100 * 1024 * 1024) }),
      body: null,
      blob: largeBlob,
    } as unknown as Response)
    cache.requestPrefetch({ url: 'https://cdn.example/huge.mp4', priority: 0 })
    await settle()
    expect(largeBlob).not.toHaveBeenCalled()
    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/huge.mp4' })).toBeUndefined()

    const streamCancel = vi.fn()
    const oversizedChunk = { byteLength: 96 * 1024 * 1024 + 1 } as Uint8Array
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: headerMap(),
      body: {
        getReader: () => ({
          read: vi.fn().mockResolvedValue({ done: false, value: oversizedChunk }),
          cancel: streamCancel,
        }),
      },
    } as unknown as Response)
    cache.requestPrefetch({ url: 'https://cdn.example/oversized-stream.mp4', priority: 0 })
    await vi.waitFor(() => expect(streamCancel).toHaveBeenCalled())
    expect(
      cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/oversized-stream.mp4' })
    ).toBeUndefined()
  })

  it('respects metered connections and constrained file caps', async () => {
    const cache = await loadCache()
    vi.mocked(fetch).mockResolvedValue(responseWithBlob(fakeBlob(10)))

    setConnection({ saveData: true })
    cache.requestPrefetch({ url: 'https://cdn.example/save.mp4', priority: 0 })
    expect(fetch).not.toHaveBeenCalled()

    setConnection({ effectiveType: '2g' })
    cache.requestPrefetch({ url: 'https://cdn.example/2g.mp4', priority: 0 })
    expect(fetch).not.toHaveBeenCalled()

    setConnection({ type: 'cellular' })
    cache.requestPrefetch({ url: 'https://cdn.example/cellular-2.mp4', priority: 2 })
    expect(fetch).not.toHaveBeenCalled()
    cache.requestPrefetch({ url: 'https://cdn.example/cellular-1.mp4', priority: 1 })
    await vi.waitFor(() =>
      expect(
        cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/cellular-1.mp4' })
      ).toBeDefined()
    )

    setConnection({ type: 'cellular' })
    vi.mocked(fetch).mockResolvedValueOnce(
      responseWithBlob(fakeBlob(30 * 1024 * 1024), {
        'content-length': String(30 * 1024 * 1024),
      })
    )
    cache.requestPrefetch({ url: 'https://cdn.example/cellular-large.mp4', priority: 0 })
    await settle()
    expect(
      cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/cellular-large.mp4' })
    ).toBeUndefined()

    setConnection({ effectiveType: '4g' })
    vi.mocked(fetch).mockResolvedValueOnce(
      responseWithBlob(fakeBlob(30 * 1024 * 1024), {
        'content-length': String(30 * 1024 * 1024),
      })
    )
    cache.requestPrefetch({ url: 'https://cdn.example/wifi-large.mp4', priority: 0 })
    await vi.waitFor(() =>
      expect(
        cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/wifi-large.mp4' })
      ).toBeDefined()
    )
  })

  it('stops prefetching an origin after a CORS TypeError but not other failures', async () => {
    const cache = await loadCache()
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(responseWithBlob(new Blob(['ok'])))

    cache.requestPrefetch({ url: 'https://cors.example/a.mp4', priority: 0 })
    await settle()
    cache.requestPrefetch({ url: 'https://cors.example/b.mp4', priority: 0 })
    expect(fetch).toHaveBeenCalledTimes(1)

    cache.requestPrefetch({ url: 'https://other.example/a.mp4', priority: 0 })
    await vi.waitFor(() =>
      expect(cache.getPrefetchedVideoBlob({ url: 'https://other.example/a.mp4' })).toBeDefined()
    )

    vi.mocked(fetch).mockRejectedValueOnce(new DOMException('aborted', 'AbortError'))
    cache.requestPrefetch({ url: 'https://abort.example/a.mp4', priority: 0 })
    await settle()
    vi.mocked(fetch).mockResolvedValueOnce(responseWithBlob(new Blob(['ok'])))
    cache.requestPrefetch({ url: 'https://abort.example/b.mp4', priority: 0 })
    await vi.waitFor(() =>
      expect(cache.getPrefetchedVideoBlob({ url: 'https://abort.example/b.mp4' })).toBeDefined()
    )
  })

  it('evicts the least recently used entry past the entry limit and byte budget', async () => {
    let now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now++)
    const cache = await loadCache()
    vi.mocked(fetch).mockImplementation(async () => responseWithBlob(fakeBlob(10)))

    for (let index = 0; index < 6; index++) {
      cache.requestPrefetch({ url: `https://cdn.example/${index}.mp4`, priority: 0 })
      await vi.waitFor(() =>
        expect(
          cache.getPrefetchedVideoBlob({ url: `https://cdn.example/${index}.mp4` })
        ).toBeDefined()
      )
    }

    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/0.mp4' })).toBeDefined()
    cache.requestPrefetch({ url: 'https://cdn.example/6.mp4', priority: 0 })
    await vi.waitFor(() =>
      expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/6.mp4' })).toBeDefined()
    )
    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/0.mp4' })).toBeDefined()
    expect(cache.getPrefetchedVideoBlob({ url: 'https://cdn.example/1.mp4' })).toBeUndefined()

    const freshCache = await loadCache()
    vi.mocked(fetch).mockImplementation(async () => responseWithBlob(fakeBlob(90 * 1024 * 1024)))
    for (let index = 0; index < 3; index++) {
      freshCache.requestPrefetch({ url: `https://bytes.example/${index}.mp4`, priority: 0 })
      await vi.waitFor(() =>
        expect(
          freshCache.getPrefetchedVideoBlob({ url: `https://bytes.example/${index}.mp4` })
        ).toBeDefined()
      )
    }
    expect(
      freshCache.getPrefetchedVideoBlob({ url: 'https://bytes.example/0.mp4' })
    ).toBeUndefined()
    expect(freshCache.getPrefetchedVideoBlob({ url: 'https://bytes.example/2.mp4' })).toBeDefined()
  })
})
