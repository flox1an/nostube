import { act, renderHook, waitFor } from '@testing-library/react'
import type { RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDash } from './useDash'

const dash = vi.hoisted(() => {
  const events = {
    STREAM_INITIALIZED: 'streamInitialized',
    PLAYBACK_STARTED: 'playbackStarted',
    ERROR: 'error',
  }
  const player = {
    updateSettings: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    initialize: vi.fn(),
    reset: vi.fn(),
  }
  return {
    events,
    player,
    create: vi.fn(() => player),
  }
})

vi.mock('dashjs', () => ({
  MediaPlayer: Object.assign(() => ({ create: dash.create }), { events: dash.events }),
  Debug: { LOG_LEVEL_NONE: 0 },
}))

const emit = (event: string, payload: unknown) => {
  for (const [name, handler] of dash.player.on.mock.calls) {
    if (name === event) handler(payload)
  }
}

const makeVideo = () => document.createElement('video')
const ref = (video: HTMLMediaElement | null) =>
  ({ current: video }) as RefObject<HTMLMediaElement | null>

beforeEach(() => {
  dash.create.mockClear()
  for (const fn of Object.values(dash.player)) fn.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useDash', () => {
  it('initializes the player, updates settings and registers lifecycle handlers', async () => {
    const video = makeVideo()
    const videoRef = ref(video)
    const onError = vi.fn()

    const { result } = renderHook(() =>
      useDash(videoRef, 'https://cdn.example/manifest.mpd', true, true, onError)
    )

    await waitFor(() => expect(result.current.isLoading).toBe(true))
    expect(dash.create).toHaveBeenCalledOnce()
    expect(dash.player.initialize).toHaveBeenCalledWith(
      video,
      'https://cdn.example/manifest.mpd',
      true
    )
    expect(dash.player.updateSettings).toHaveBeenCalledWith({
      debug: { logLevel: 0 },
      streaming: {
        scheduling: { scheduleWhilePaused: false },
        buffer: { fastSwitchEnabled: true },
      },
    })
    expect(dash.player.on.mock.calls.map(([name]) => name)).toEqual([
      'streamInitialized',
      'playbackStarted',
      'error',
    ])

    act(() => emit('streamInitialized', undefined))
    expect(result.current).toEqual({ isLoading: false, error: null })

    act(() => emit('playbackStarted', undefined))
    expect(result.current.isLoading).toBe(false)
  })

  it('extracts error messages from dashjs payloads and reports them', async () => {
    const video = makeVideo()
    const videoRef = ref(video)
    const onError = vi.fn()
    const { result } = renderHook(() =>
      useDash(videoRef, 'https://cdn.example/manifest.mpd', true, false, onError)
    )
    await waitFor(() => expect(result.current.isLoading).toBe(true))

    act(() => emit('error', { error: { message: 'network error' } }))
    expect(result.current).toEqual({ isLoading: false, error: 'network error' })
    expect(onError).toHaveBeenLastCalledWith('network error')

    act(() => emit('error', { event: { message: 'decode error' } }))
    expect(result.current.error).toBe('decode error')
    expect(onError).toHaveBeenLastCalledWith('decode error')

    act(() => emit('error', { message: 'generic error' }))
    expect(result.current.error).toBe('generic error')

    act(() => emit('error', {}))
    expect(result.current.error).toBe('DASH playback failed')
  })

  it('cleans up handlers and resets the player on unmount or source change', async () => {
    const video = makeVideo()
    const videoRef = ref(video)
    const { result, unmount } = renderHook(() =>
      useDash(videoRef, 'https://cdn.example/manifest.mpd', true, true)
    )
    await waitFor(() => expect(result.current.isLoading).toBe(true))

    unmount()
    expect(dash.player.off.mock.calls.map(([name]) => name)).toEqual([
      'streamInitialized',
      'playbackStarted',
      'error',
    ])
    expect(dash.player.reset).toHaveBeenCalledOnce()
  })

  it('returns the empty state and does not create a player when inactive', async () => {
    const video = makeVideo()
    const videoRef = ref(video)
    const { result, rerender } = renderHook(
      ({ src, isDashSource, videoRef }) => useDash(videoRef, src, isDashSource, true),
      {
        initialProps: {
          src: 'https://cdn.example/manifest.mpd',
          isDashSource: false,
          videoRef,
        },
      }
    )

    expect(result.current).toEqual({ isLoading: false, error: null })
    expect(dash.create).not.toHaveBeenCalled()

    rerender({
      src: 'https://cdn.example/manifest.mpd',
      isDashSource: true,
      videoRef: ref(null),
    })
    await Promise.resolve()
    expect(result.current).toEqual({ isLoading: false, error: null })
    expect(dash.create).not.toHaveBeenCalled()
  })
})
