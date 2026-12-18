import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useValidatedTextTracks } from './useValidatedTextTracks'

const mocks = vi.hoisted(() => ({
  findValidUrl: vi.fn(),
}))

vi.mock('@nostube/core/url-validator', () => ({
  findValidUrl: mocks.findValidUrl,
}))

vi.mock('../../host', () => ({
  useNostubeHostSafe: () => ({
    config: { blossomServers: [{ url: 'https://blossom.example' }] },
  }),
}))

const createObjectURL = vi.fn().mockReturnValue('blob:valid')
const revokeObjectURL = vi.fn()

beforeEach(() => {
  mocks.findValidUrl.mockReset()
  createObjectURL.mockClear()
  revokeObjectURL.mockClear()
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['WEBVTT']),
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useValidatedTextTracks', () => {
  it('skips validation when there are no tracks', () => {
    const { result } = renderHook(() => useValidatedTextTracks([]))

    expect(result.current).toEqual({ validatedTracks: [], isValidating: false })
    expect(mocks.findValidUrl).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('validates a track, fetches it and exposes the blob URL', async () => {
    mocks.findValidUrl.mockResolvedValue('https://cdn.example/en.vtt')

    const { result } = renderHook(() =>
      useValidatedTextTracks([{ lang: 'en', url: 'https://origin.example/en.vtt' }])
    )

    await waitFor(() =>
      expect(result.current.validatedTracks).toEqual([
        {
          lang: 'en',
          url: 'https://origin.example/en.vtt',
          validatedUrl: 'blob:valid',
        },
      ])
    )
    expect(result.current.isValidating).toBe(false)
    expect(mocks.findValidUrl).toHaveBeenCalledWith({
      urls: ['https://origin.example/en.vtt'],
      blossomServers: ['https://blossom.example'],
      timeout: 5000,
      cache: true,
      resourceType: 'vtt',
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://cdn.example/en.vtt',
      expect.objectContaining({ signal: expect.anything() })
    )
  })

  it('drops tracks whose fetch fails or returns a non-ok response', async () => {
    mocks.findValidUrl
      .mockResolvedValueOnce('https://cdn.example/not-found.vtt')
      .mockResolvedValueOnce('https://cdn.example/error.vtt')
      .mockResolvedValueOnce(null)
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: false, blob: async () => new Blob([]) } as Response)
      .mockRejectedValueOnce(new Error('network failed'))

    const { result } = renderHook(() =>
      useValidatedTextTracks([
        { lang: 'en', url: 'https://origin.example/one.vtt' },
        { lang: 'de', url: 'https://origin.example/two.vtt' },
        { lang: 'fr', url: 'https://origin.example/three.vtt' },
      ])
    )

    await waitFor(() => expect(result.current.isValidating).toBe(false))
    expect(result.current.validatedTracks).toEqual([])
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('revokes created blob URLs on unmount', async () => {
    mocks.findValidUrl.mockResolvedValue('https://cdn.example/en.vtt')

    const { result, unmount } = renderHook(() =>
      useValidatedTextTracks([{ lang: 'en', url: 'https://origin.example/en.vtt' }])
    )
    await waitFor(() => expect(result.current.validatedTracks).toHaveLength(1))

    unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:valid')
  })
})
