import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMediaSession } from './useMediaSession'

class FakeMediaMetadata {
  title?: string
  artist?: string
  artwork?: unknown
  constructor(init: FakeMediaMetadata) {
    Object.assign(this, init)
  }
}

const mediaSession = {
  metadata: null as unknown,
  playbackState: '',
  setActionHandler: vi.fn(),
  setPositionState: vi.fn(),
}

const baseProps = {
  title: 'Video title',
  artist: 'Creator',
  artwork: 'https://cdn.example/cover.jpg',
  isPlaying: false,
  currentTime: 50,
  duration: 120,
  playbackRate: 1.5,
  play: vi.fn().mockResolvedValue(undefined),
  pause: vi.fn(),
  seek: vi.fn(),
}

type SessionOverrides = {
  [K in keyof typeof baseProps]?: (typeof baseProps)[K] | undefined
} & {
  onPreviousTrack?: (() => void) | undefined
  onNextTrack?: (() => void) | undefined
}

const renderSession = (overrides: SessionOverrides = {}) =>
  renderHook(props => useMediaSession(props), {
    initialProps: { ...baseProps, ...overrides },
  })

const handlers = () => {
  const map = new Map<MediaSessionAction, MediaSessionActionHandler | null>()
  for (const [action, handler] of mediaSession.setActionHandler.mock.calls) {
    map.set(action, handler)
  }
  return map
}

beforeEach(() => {
  mediaSession.metadata = null
  mediaSession.playbackState = ''
  mediaSession.setActionHandler.mockReset()
  mediaSession.setPositionState.mockReset()
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: mediaSession,
  })
  vi.stubGlobal('MediaMetadata', FakeMediaMetadata)
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'mediaSession')
  vi.restoreAllMocks()
})

describe('useMediaSession', () => {
  it('sets metadata with title, artist and artwork entries', () => {
    renderSession()

    expect(mediaSession.metadata).toBeInstanceOf(FakeMediaMetadata)
    expect(mediaSession.metadata).toMatchObject({
      title: 'Video title',
      artist: 'Creator',
      artwork: [
        { src: 'https://cdn.example/cover.jpg', sizes: '512x512', type: 'image/jpeg' },
        { src: 'https://cdn.example/cover.jpg', sizes: '256x256', type: 'image/jpeg' },
      ],
    })
  })

  it('does not set metadata without a title and omits artwork when absent', () => {
    renderSession({ title: undefined })
    expect(mediaSession.metadata).toBeNull()

    renderSession({ artwork: undefined })
    expect(mediaSession.metadata).toMatchObject({ artwork: [] })
  })

  it('registers playback handlers and delegates seek actions with bounds', () => {
    const seek = vi.fn()
    const play = vi.fn().mockResolvedValue(undefined)
    const pause = vi.fn()
    renderSession({ seek, play, pause })

    const sessionHandlers = handlers()
    sessionHandlers.get('play')!({ action: 'play' })
    expect(play).toHaveBeenCalledOnce()
    sessionHandlers.get('pause')!({ action: 'pause' })
    expect(pause).toHaveBeenCalledOnce()

    sessionHandlers.get('seekbackward')!({ action: 'seekbackward', seekOffset: 15 })
    expect(seek).toHaveBeenLastCalledWith(35)
    sessionHandlers.get('seekbackward')!({ action: 'seekbackward' })
    expect(seek).toHaveBeenLastCalledWith(40)

    sessionHandlers.get('seekforward')!({ action: 'seekforward', seekOffset: 25 })
    expect(seek).toHaveBeenLastCalledWith(75)
    sessionHandlers.get('seekforward')!({ action: 'seekforward' })
    expect(seek).toHaveBeenLastCalledWith(60)

    sessionHandlers.get('seekto')!({ action: 'seekto', seekTime: 80 })
    expect(seek).toHaveBeenLastCalledWith(80)
    seek.mockClear()
    sessionHandlers.get('seekto')!({ action: 'seekto' })
    expect(seek).not.toHaveBeenCalled()
  })

  it('sets or clears previous and next track handlers based on callbacks', () => {
    const onPreviousTrack = vi.fn()
    const onNextTrack = vi.fn()
    renderSession({ onPreviousTrack, onNextTrack })

    const sessionHandlers = handlers()
    sessionHandlers.get('previoustrack')!({ action: 'previoustrack' })
    sessionHandlers.get('nexttrack')!({ action: 'nexttrack' })
    expect(onPreviousTrack).toHaveBeenCalledOnce()
    expect(onNextTrack).toHaveBeenCalledOnce()

    mediaSession.setActionHandler.mockClear()
    const { unmount } = renderSession()
    unmount()
    const cleared = mediaSession.setActionHandler.mock.calls.filter(
      ([, handler]) => handler === null
    )
    expect(cleared.map(([action]) => action)).toEqual(
      expect.arrayContaining(['play', 'pause', 'seekbackward', 'seekforward', 'seekto'])
    )
  })

  it('updates playback state and position state', () => {
    renderSession({ isPlaying: true, currentTime: 150 })
    expect(mediaSession.playbackState).toBe('playing')
    expect(mediaSession.setPositionState).toHaveBeenLastCalledWith({
      duration: 120,
      playbackRate: 1.5,
      position: 120,
    })
  })
})
