import { act, renderHook } from '@testing-library/react'
import type { RefObject } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoVariant } from '@nostube/core/video-event'
import { useVideoVariantSelector } from './useVideoVariantSelector'

const host = vi.hoisted(() => ({ preferredQuality: undefined as string | undefined }))

vi.mock('../../host', () => ({
  useNostubeHost: () => ({ config: { preferredQuality: host.preferredQuality } }),
}))

const variants: VideoVariant[] = [
  {
    url: 'https://cdn.example/1080.mp4',
    fallbackUrls: ['https://mirror.example/1080.mp4'],
    quality: '1080p',
    hash: 'hash-1080',
  },
  { url: 'https://cdn.example/720.mp4', fallbackUrls: [], quality: '720p', hash: 'hash-720' },
  { url: 'https://cdn.example/360.mp4', fallbackUrls: [], quality: '360p' },
]

const makeVideo = (overrides: Record<string, unknown> = {}) => {
  const video = document.createElement('video')
  for (const [key, value] of Object.entries({
    currentTime: 30,
    paused: false,
    ...overrides,
  })) {
    Object.defineProperty(video, key, { configurable: true, writable: true, value })
  }
  Object.defineProperty(video, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
  return video
}

const renderSelector = (
  video: HTMLMediaElement,
  options: { videoVariants?: VideoVariant[]; urls?: string[]; sha256?: string } = {}
) => {
  const videoRef = { current: video } as RefObject<HTMLMediaElement | null>
  return renderHook(() =>
    useVideoVariantSelector({
      videoRef,
      videoVariants: options.videoVariants,
      urls: options.urls ?? ['https://cdn.example/original.mp4'],
      sha256: options.sha256,
    })
  )
}

afterEach(() => {
  host.preferredQuality = undefined
  vi.restoreAllMocks()
})

describe('useVideoVariantSelector', () => {
  it('selects 720p by default, highest when preferred, and falls back to the first variant', () => {
    const video = makeVideo()
    const with720 = renderSelector(video, { videoVariants: variants })
    expect(with720.result.current.selectedVariantIndex).toBe(1)
    with720.unmount()

    host.preferredQuality = 'highest'
    const highest = renderSelector(video, { videoVariants: variants })
    expect(highest.result.current.selectedVariantIndex).toBe(0)
    highest.unmount()

    const without720 = renderSelector(video, {
      videoVariants: [variants[0], variants[2]],
    })
    expect(without720.result.current.selectedVariantIndex).toBe(0)
  })

  it('uses the selected variant URLs and hash, falling back to the original source', () => {
    const video = makeVideo()
    const { result, unmount } = renderSelector(video, {
      videoVariants: variants,
      sha256: 'original-hash',
    })
    expect(result.current.effectiveUrls).toEqual(['https://cdn.example/720.mp4'])
    expect(result.current.effectiveSha256).toBe('hash-720')
    unmount()

    const noVariants = renderSelector(video, {
      urls: ['https://cdn.example/source.mp4'],
      sha256: 'sha',
    })
    expect(noVariants.result.current.effectiveUrls).toEqual(['https://cdn.example/source.mp4'])
    expect(noVariants.result.current.effectiveSha256).toBe('sha')
  })

  it('restores the playback position and playing state after a quality switch', () => {
    const video = makeVideo({ currentTime: 42, paused: false })
    const { result } = renderSelector(video, { videoVariants: variants })

    act(() => {
      result.current.handleVariantChange(result.current.selectedVariantIndex)
    })
    expect(result.current.selectedVariantIndex).toBe(1)

    act(() => {
      result.current.handleVariantChange(0)
    })
    expect(result.current.selectedVariantIndex).toBe(0)
    expect(result.current.effectiveUrls).toContain('https://mirror.example/1080.mp4')

    act(() => {
      video.dispatchEvent(new Event('canplay'))
    })
    expect(video.currentTime).toBe(42)
    expect(video.play).toHaveBeenCalledOnce()

    video.currentTime = 10
    Object.defineProperty(video, 'paused', { configurable: true, value: true })
    act(() => {
      result.current.handleVariantChange(2)
    })
    expect(result.current.selectedVariantIndex).toBe(2)
    vi.mocked(video.play).mockClear()
    act(() => {
      video.dispatchEvent(new Event('canplay'))
    })
    expect(video.currentTime).toBe(10)
    expect(video.play).not.toHaveBeenCalled()
  })

  it('keeps the fallback sha256 when the selected variant has no hash', () => {
    const video = makeVideo()
    const { result } = renderSelector(video, {
      videoVariants: [variants[2]],
      sha256: 'original-hash',
    })
    expect(result.current.effectiveSha256).toBe('original-hash')
  })
})
