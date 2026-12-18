import { act, renderHook } from '@testing-library/react'
import type { RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePlayerState } from './usePlayerState'

const makeVideo = (overrides: Record<string, unknown> = {}) => {
  const video = document.createElement('video')
  for (const [key, value] of Object.entries({
    paused: false,
    currentTime: 0,
    duration: 100,
    muted: false,
    playbackRate: 1,
    volume: 1,
    ...overrides,
  })) {
    Object.defineProperty(video, key, { configurable: true, writable: true, value })
  }
  Object.defineProperty(video, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
  Object.defineProperty(video, 'pause', { configurable: true, value: vi.fn() })
  return video
}

const stableRef = (video: HTMLMediaElement) =>
  ({ current: video }) as RefObject<HTMLMediaElement | null>

const renderState = (video: HTMLMediaElement, onTimeUpdate?: (time: number) => void) => {
  const videoRef = stableRef(video)
  return renderHook(() => usePlayerState({ videoRef, onTimeUpdate }))
}

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
    callback(0)
    return 1
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('usePlayerState', () => {
  it('initializes from the video element and a saved volume', () => {
    localStorage.setItem('nostube:player-volume', '0.35')
    const video = makeVideo({
      paused: false,
      currentTime: 12,
      duration: 100,
      muted: true,
      playbackRate: 1.5,
      volume: 0.8,
    })

    const { result } = renderState(video)

    expect(result.current).toMatchObject({
      isPlaying: true,
      currentTime: 12,
      duration: 100,
      isMuted: true,
      playbackRate: 1.5,
      volume: 0.35,
      bufferedPercentage: 0,
      isBuffering: false,
    })
    expect(video.volume).toBe(0.35)
  })

  it('ignores invalid saved volumes', () => {
    for (const saved of ['not-a-number', '1.5', '-0.1']) {
      localStorage.setItem('nostube:player-volume', saved)
      const video = makeVideo()
      const { result, unmount } = renderState(video)
      expect(result.current.volume).toBe(1)
      expect(video.volume).toBe(1)
      unmount()
    }
  })

  it('syncs playback, time, buffering, volume and rate events from the video element', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
    const onTimeUpdate = vi.fn()
    const video = makeVideo({ paused: true, currentTime: 0, duration: 100 })
    const { result } = renderState(video, onTimeUpdate)

    act(() => {
      video.dispatchEvent(new Event('play'))
    })
    expect(result.current.isPlaying).toBe(true)

    act(() => {
      video.dispatchEvent(new Event('pause'))
    })
    expect(result.current.isPlaying).toBe(false)

    act(() => {
      video.dispatchEvent(new Event('play'))
      video.dispatchEvent(new Event('ended'))
    })
    expect(result.current.isPlaying).toBe(false)

    video.currentTime = 15
    act(() => {
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(result.current.currentTime).toBe(15)
    expect(onTimeUpdate).toHaveBeenCalledTimes(1)
    expect(onTimeUpdate).toHaveBeenLastCalledWith(15)

    vi.setSystemTime(Date.now() + 500)
    video.currentTime = 16
    act(() => {
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(result.current.currentTime).toBe(16)
    expect(onTimeUpdate).toHaveBeenCalledTimes(1)

    vi.setSystemTime(Date.now() + 500)
    video.currentTime = 17
    act(() => {
      video.dispatchEvent(new Event('timeupdate'))
    })
    expect(onTimeUpdate).toHaveBeenCalledTimes(2)
    expect(onTimeUpdate).toHaveBeenLastCalledWith(17)

    Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
    act(() => {
      video.dispatchEvent(new Event('durationchange'))
    })
    expect(result.current.duration).toBe(120)

    Object.defineProperty(video, 'duration', { configurable: true, value: Infinity })
    act(() => {
      video.dispatchEvent(new Event('durationchange'))
    })
    expect(result.current.duration).toBe(120)

    Object.defineProperty(video, 'duration', { configurable: true, value: 120 })
    Object.defineProperty(video, 'buffered', {
      configurable: true,
      value: { length: 1, start: () => 0, end: () => 60 },
    })
    act(() => {
      video.dispatchEvent(new Event('progress'))
    })
    expect(result.current.bufferedPercentage).toBe(50)

    act(() => {
      video.dispatchEvent(new Event('waiting'))
    })
    expect(result.current.isBuffering).toBe(true)
    act(() => {
      video.dispatchEvent(new Event('canplay'))
    })
    expect(result.current.isBuffering).toBe(false)
    act(() => {
      video.dispatchEvent(new Event('waiting'))
      video.dispatchEvent(new Event('playing'))
    })
    expect(result.current.isBuffering).toBe(false)

    video.volume = 0.6
    video.muted = true
    act(() => {
      video.dispatchEvent(new Event('volumechange'))
    })
    expect(result.current.volume).toBe(0.6)
    expect(result.current.isMuted).toBe(true)

    video.playbackRate = 2
    act(() => {
      video.dispatchEvent(new Event('ratechange'))
    })
    expect(result.current.playbackRate).toBe(2)
  })

  it('plays, pauses, seeks with clamping and changes playback rate', async () => {
    const video = makeVideo({ duration: 100 })
    const { result } = renderState(video)

    await act(async () => {
      await result.current.play()
    })
    expect(video.play).toHaveBeenCalledOnce()

    Object.defineProperty(video, 'play', {
      configurable: true,
      value: vi.fn().mockRejectedValue(new Error('autoplay blocked')),
    })
    await act(async () => {
      await result.current.play()
    })

    act(() => {
      result.current.pause()
    })
    expect(video.pause).toHaveBeenCalledOnce()

    act(() => {
      result.current.seek(-10)
    })
    expect(video.currentTime).toBe(0)
    act(() => {
      result.current.seek(150)
    })
    expect(video.currentTime).toBe(100)
    act(() => {
      result.current.seek(25)
    })
    expect(video.currentTime).toBe(25)

    Object.defineProperty(video, 'duration', { configurable: true, value: 0 })
    act(() => {
      result.current.seek(25)
    })
    expect(video.currentTime).toBe(0)

    act(() => {
      result.current.setPlaybackRate(1.75)
    })
    expect(video.playbackRate).toBe(1.75)
  })

  it('clamps and persists volume and restores the previous volume when unmuting', () => {
    const video = makeVideo({ muted: true, volume: 1 })
    const { result } = renderState(video)

    act(() => {
      result.current.setVolume(1.5)
    })
    expect(video.volume).toBe(1)
    expect(video.muted).toBe(false)
    expect(localStorage.getItem('nostube:player-volume')).toBe('1')

    act(() => {
      result.current.setVolume(-0.5)
    })
    expect(video.volume).toBe(0)
    expect(localStorage.getItem('nostube:player-volume')).toBe('1')

    video.volume = 0.7
    video.muted = false
    act(() => {
      result.current.toggleMute()
    })
    expect(video.muted).toBe(true)

    act(() => {
      result.current.toggleMute()
    })
    expect(video.muted).toBe(false)
    expect(video.volume).toBe(0.7)
  })

  it('falls back to half volume when unmuting from zero with no previous volume', () => {
    localStorage.setItem('nostube:player-volume', '0')
    const video = makeVideo({ volume: 0, muted: false })
    const { result } = renderState(video)

    expect(result.current.volume).toBe(0)
    act(() => {
      result.current.toggleMute()
    })
    expect(video.muted).toBe(false)
    expect(video.volume).toBe(0.5)
  })
})
