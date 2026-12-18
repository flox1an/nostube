import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VideoPlayer } from './VideoPlayer'

const nativeWindow = vi.hoisted(() => ({
  isFullscreen: vi.fn(),
  setFullscreen: vi.fn(),
}))
const platform = vi.hoisted(() => ({ browser: false }))

// The desktop shell: the player gets the native window from the platform context.
vi.mock('../platform', () => ({
  usePlatform: () => ({ nativeWindow: platform.browser ? undefined : nativeWindow }),
  useDesktopPlayerControls: () => undefined,
}))

vi.mock('../host', () => ({
  useNostubeHost: () => ({ config: {} }),
  useNostubeHostSafe: () => undefined,
}))

const ladder = vi.hoisted(() => ({ hasMore: false, tryNext: vi.fn() }))

const player = vi.hoisted(() => ({
  state: {
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    isMuted: false,
    bufferedPercentage: 0,
    isBuffering: false,
    playbackRate: 1,
  },
  play: vi.fn(),
  pause: vi.fn(),
  seek: vi.fn(),
  setVolume: vi.fn(),
  toggleMute: vi.fn(),
  setPlaybackRate: vi.fn(),
  addSeek: vi.fn(),
  showControls: vi.fn(),
}))

beforeEach(() => {
  Object.assign(player.state, {
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    isMuted: false,
    bufferedPercentage: 0,
    isBuffering: false,
    playbackRate: 1,
  })
  player.play.mockClear()
  player.pause.mockClear()
  player.seek.mockClear()
  player.setVolume.mockClear()
  player.toggleMute.mockClear()
  player.setPlaybackRate.mockClear()
  player.addSeek.mockClear()
  player.showControls.mockClear()
})

vi.mock('../hooks/useMediaUrls', () => ({
  useMediaUrls: ({ urls }: { urls: string[] }) => ({
    ladder: {
      currentUrl: urls[0] ?? null,
      urls,
      isFailed: () => false,
      hasMore: ladder.hasMore,
      failedUrls: ['https://mirror.example/failed.mp4'],
      tryNext: ladder.tryNext,
    },
    isLoading: false,
    error: null,
  }),
}))

vi.mock('@nostube/core/blurhashDataURL', () => ({
  blurHashToDataURL: () => null,
}))

vi.mock('../components/PlayPauseOverlay', () => ({
  PlayPauseOverlay: () => null,
}))

vi.mock('./ControlBar', () => ({
  ControlBar: ({
    onToggleFullscreen,
    captionsEnabled,
  }: {
    onToggleFullscreen: () => void
    captionsEnabled?: boolean
  }) => (
    <>
      <button onClick={onToggleFullscreen}>Fullscreen</button>
      {captionsEnabled !== undefined && (
        <span data-testid="captions-enabled">{String(captionsEnabled)}</span>
      )}
    </>
  ),
}))

vi.mock('./LoadingSpinner', () => ({
  LoadingSpinner: () => null,
}))

vi.mock('./TouchOverlay', () => ({
  TouchOverlay: () => null,
}))

vi.mock('./engines', () => ({
  usePlaybackEngine: ({ videoUrl }: { videoUrl: string | null }) => ({
    mode: 'native',
    elementSrc: videoUrl ?? undefined,
    managedSource: false,
    loading: false,
    error: null,
    qualityOptions: [],
    selectedQuality: 0,
    activeQualityLabel: null,
    selectQuality: () => {},
  }),
}))
vi.mock('./hooks', () => ({
  usePlayerState: () => ({
    ...player.state,
    play: player.play,
    pause: player.pause,
    seek: player.seek,
    setVolume: player.setVolume,
    toggleMute: player.toggleMute,
    setPlaybackRate: player.setPlaybackRate,
  }),
  useControlsVisibility: () => ({
    isVisible: true,
    showControls: player.showControls,
  }),
  useSeekAccumulator: () => ({
    addSeek: player.addSeek,
    accumulatedTime: 0,
    isAccumulating: false,
  }),
  useAdaptiveQuality: () => undefined,
  useValidatedTextTracks: (tracks: unknown[]) => ({
    validatedTracks: tracks,
  }),
  useVideoVariantSelector: ({ urls, sha256 }: { urls: string[]; sha256?: string }) => ({
    selectedVariantIndex: 0,
    effectiveUrls: urls,
    effectiveSha256: sha256,
    handleVariantChange: vi.fn(),
  }),
  useMediaSession: () => undefined,
}))

describe('VideoPlayer initial play position', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('does not seek after metadata has already loaded with no initial position', async () => {
    const props = {
      urls: ['https://example.com/video.mp4'],
      textTracks: [],
      mime: 'video/mp4',
    }

    const { container, rerender } = render(<VideoPlayer {...props} initialPlayPos={0} />)
    const video = container.querySelector('video')
    expect(video).not.toBeNull()

    video!.dispatchEvent(new Event('loadedmetadata'))

    Object.defineProperty(video, 'readyState', {
      configurable: true,
      value: 1,
    })

    rerender(<VideoPlayer {...props} initialPlayPos={12} />)

    await waitFor(() => {
      expect(video!.currentTime).toBe(0)
    })
  })

  it('still applies an initial position before metadata has loaded', async () => {
    const props = {
      urls: ['https://example.com/video.mp4'],
      textTracks: [],
      mime: 'video/mp4',
    }

    const { container } = render(<VideoPlayer {...props} initialPlayPos={12} />)
    const video = container.querySelector('video')
    expect(video).not.toBeNull()

    video!.dispatchEvent(new Event('loadedmetadata'))

    await waitFor(() => {
      expect(video!.currentTime).toBe(12)
    })
  })
})

describe('VideoPlayer source failures', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('keeps the native source through StrictMode replay, replaces it, and releases it on unmount', () => {
    const props = { textTracks: [], mime: 'video/mp4' }
    const { container, rerender, unmount } = render(
      <StrictMode>
        <VideoPlayer {...props} urls={['https://example.com/first.mp4']} />
      </StrictMode>
    )
    const video = container.querySelector('video')!
    expect(video).toHaveAttribute('src', 'https://example.com/first.mp4')

    rerender(
      <StrictMode>
        <VideoPlayer {...props} urls={['https://example.com/second.mp4']} />
      </StrictMode>
    )
    expect(video).toHaveAttribute('src', 'https://example.com/second.mp4')

    unmount()
    expect(video).not.toHaveAttribute('src')
    expect(video.pause).toHaveBeenCalled()
  })

  it('does not start playback when autoplay is disabled, but starts when enabled', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const props = { urls: ['https://example.com/video.mp4'], textTracks: [], mime: 'video/mp4' }
    const { container, rerender } = render(<VideoPlayer {...props} autoPlay={false} />)
    const video = container.querySelector('video')!
    fireEvent.loadedData(video)
    fireEvent.canPlay(video)
    expect(play).not.toHaveBeenCalled()

    rerender(<VideoPlayer {...props} autoPlay />)
    fireEvent.canPlay(video)
    expect(play).toHaveBeenCalledTimes(1)
  })
  it('does not require CORS for native video playback', () => {
    const { container } = render(
      <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
    )

    expect(container.querySelector('video')).not.toHaveAttribute('crossorigin')
  })

  it('reports a final source failure only when no fallback remains', () => {
    const onAllSourcesFailed = vi.fn()
    const urls = ['https://example.com/video.mp4']
    const { container } = render(
      <VideoPlayer
        urls={urls}
        textTracks={[]}
        mime="video/mp4"
        onAllSourcesFailed={onAllSourcesFailed}
      />
    )

    fireEvent.error(container.querySelector('video')!)

    expect(onAllSourcesFailed).toHaveBeenCalledWith(urls, [
      'https://mirror.example/failed.mp4',
      'https://example.com/video.mp4',
    ])
  })

  describe('slow startup', () => {
    const renderSlowSource = (probe: (signal: AbortSignal) => Promise<Response>) => {
      vi.useFakeTimers()
      ladder.hasMore = true
      ladder.tryNext.mockClear()
      vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => probe(init!.signal!))
      render(
        <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
      )
    }

    afterEach(() => {
      ladder.hasMore = false
      vi.useRealTimers()
    })

    it('keeps a source whose server answers while the first frame takes long', async () => {
      renderSlowSource(() => Promise.resolve(new Response(null)))

      // A big MP4 that needs ~20s before the first frame.
      await act(() => vi.advanceTimersByTimeAsync(20000))
      expect(ladder.tryNext).not.toHaveBeenCalled()

      await act(() => vi.advanceTimersByTimeAsync(30000))
      expect(ladder.tryNext).toHaveBeenCalledTimes(1)
    })

    it('fails over when the source server does not answer', async () => {
      renderSlowSource(
        signal =>
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
      )

      await act(() => vi.advanceTimersByTimeAsync(7100))
      expect(ladder.tryNext).toHaveBeenCalledTimes(1)
    })
  })
})
describe('VideoPlayer preset thumbnails', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })
  it('uses the direct preset URL for a hash-addressed poster, with the source server as an xs hint', () => {
    const hash = 'a'.repeat(64)
    const { container } = render(
      <VideoPlayer
        urls={['https://example.com/video.mp4']}
        textTracks={[]}
        mime="video/mp4"
        poster={`https://blossom.example/${hash}.mp4`}
      />
    )

    expect(container.querySelector('video')).toHaveAttribute(
      'poster',
      `https://imgproxy.nostu.be/v1/preset/feed-preview-v1/${hash}.mp4?xs=blossom.example`
    )
  })

  it('includes the author pubkey as an as hint when provided', () => {
    const hash = 'a'.repeat(64)
    const { container } = render(
      <VideoPlayer
        urls={['https://example.com/video.mp4']}
        textTracks={[]}
        mime="video/mp4"
        poster={`https://blossom.example/${hash}.mp4`}
        authorPubkey="deadbeef"
      />
    )

    const posterUrl = new URL(container.querySelector('video')!.getAttribute('poster')!)
    expect(posterUrl.searchParams.get('as')).toBe('deadbeef')
  })
})

describe('VideoPlayer Tauri fullscreen', () => {
  beforeEach(() => {
    nativeWindow.isFullscreen.mockResolvedValue(false)
    nativeWindow.setFullscreen.mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    nativeWindow.isFullscreen.mockReset()
    nativeWindow.setFullscreen.mockReset()
  })

  it('uses native window fullscreen for the F shortcut', async () => {
    render(
      <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
    )

    fireEvent.keyDown(window, { key: 'f' })

    await waitFor(() => {
      expect(nativeWindow.setFullscreen).toHaveBeenCalledWith(true)
    })
  })

  it('uses native window fullscreen for the fullscreen control', async () => {
    render(
      <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }))

    await waitFor(() => {
      expect(nativeWindow.setFullscreen).toHaveBeenCalledWith(true)
    })
  })
})

describe('VideoPlayer debug overlay', () => {
  it('toggles the debug information with D and closes it with Escape', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)

    render(
      <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
    )
    expect(screen.queryByRole('dialog', { name: 'Player debug information' })).toBeNull()

    fireEvent.keyDown(window, { key: 'd' })
    expect(screen.getByRole('dialog', { name: 'Player debug information' })).toBeInTheDocument()
    expect(screen.getByText('Engine')).toBeInTheDocument()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Player debug information' })).toBeNull()
  })
})

describe('VideoPlayer keyboard shortcuts', () => {
  const baseProps = { urls: ['https://example.com/video.mp4'], textTracks: [], mime: 'video/mp4' }

  const pressKey = (key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init })
    act(() => {
      window.dispatchEvent(event)
    })
    return event
  }

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('calls the playlist handlers for Shift+N and Shift+P', () => {
    const onNextTrack = vi.fn()
    const onPreviousTrack = vi.fn()
    render(
      <VideoPlayer {...baseProps} onNextTrack={onNextTrack} onPreviousTrack={onPreviousTrack} />
    )

    expect(pressKey('N', { shiftKey: true }).defaultPrevented).toBe(true)
    expect(onNextTrack).toHaveBeenCalledOnce()
    expect(pressKey('P', { shiftKey: true }).defaultPrevented).toBe(true)
    expect(onPreviousTrack).toHaveBeenCalledOnce()
  })

  it('leaves Shift+N and Shift+P alone without playlist handlers', () => {
    render(<VideoPlayer {...baseProps} />)

    expect(pressKey('N', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(pressKey('P', { shiftKey: true }).defaultPrevented).toBe(false)
  })

  it('seeks to the next and previous chapter with Ctrl or Alt and Arrow keys', () => {
    player.state.currentTime = 15
    render(
      <VideoPlayer
        {...baseProps}
        chapters={[
          { startTime: 20, title: 'Second' },
          { startTime: 10, title: 'First' },
          { startTime: 60, title: 'Third' },
        ]}
      />
    )

    pressKey('ArrowRight', { ctrlKey: true })
    expect(player.seek).toHaveBeenLastCalledWith(20)

    pressKey('ArrowLeft', { altKey: true })
    expect(player.seek).toHaveBeenLastCalledWith(10)
  })

  it('falls back to the start when there is no matching previous chapter', () => {
    player.state.currentTime = 5
    render(<VideoPlayer {...baseProps} chapters={[{ startTime: 10, title: 'First' }]} />)

    expect(pressKey('ArrowLeft', { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(player.seek).toHaveBeenLastCalledWith(0)
  })

  it('ignores chapters with a negative start time and empty chapter lists', () => {
    render(<VideoPlayer {...baseProps} chapters={[{ startTime: -5, title: 'Invalid' }]} />)
    const withInvalid = pressKey('ArrowRight', { ctrlKey: true })
    expect(withInvalid.defaultPrevented).toBe(false)
    expect(player.seek).not.toHaveBeenCalled()

    cleanup()
    render(<VideoPlayer {...baseProps} />)
    const withoutChapters = pressKey('ArrowRight', { ctrlKey: true })
    expect(withoutChapters.defaultPrevented).toBe(false)
    expect(player.seek).not.toHaveBeenCalled()
  })

  it('adjusts volume with ArrowUp and ArrowDown and clamps it to 0..1', () => {
    player.state.volume = 0.5
    const { rerender } = render(<VideoPlayer {...baseProps} className="first" />)

    pressKey('ArrowUp')
    expect(player.setVolume.mock.lastCall?.[0]).toBeCloseTo(0.55)
    pressKey('ArrowDown')
    expect(player.setVolume.mock.lastCall?.[0]).toBeCloseTo(0.45)

    player.state.volume = 0.98
    rerender(<VideoPlayer {...baseProps} className="second" />)
    pressKey('ArrowUp')
    expect(player.setVolume).toHaveBeenLastCalledWith(1)

    player.state.volume = 0.02
    rerender(<VideoPlayer {...baseProps} className="third" />)
    pressKey('ArrowDown')
    expect(player.setVolume).toHaveBeenLastCalledWith(0)
  })

  it('seeks to the start and end with Home and End', () => {
    player.state.duration = 120
    render(<VideoPlayer {...baseProps} />)

    pressKey('Home')
    expect(player.seek).toHaveBeenLastCalledWith(0)
    pressKey('End')
    expect(player.seek).toHaveBeenLastCalledWith(120)
  })

  it('steps playback speed with < and > from a preset or unmatched rate', () => {
    player.state.playbackRate = 1
    const { rerender } = render(<VideoPlayer {...baseProps} className="preset" />)

    pressKey('>')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1.25)
    pressKey('<')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(0.75)

    player.state.playbackRate = 1.1
    rerender(<VideoPlayer {...baseProps} className="unmatched" />)
    pressKey('>')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1.25)
    pressKey('<')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1)
  })

  it('clamps playback speed at the ends of the preset list', () => {
    player.state.playbackRate = 0.25
    const { rerender } = render(<VideoPlayer {...baseProps} className="min" />)

    pressKey('<')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(0.25)

    player.state.playbackRate = 2
    rerender(<VideoPlayer {...baseProps} className="max" />)
    pressKey('>')
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(2)
  })

  it('steps a frame with period and comma only while paused', () => {
    const { container } = render(<VideoPlayer {...baseProps} />)
    const video = container.querySelector('video')!
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      writable: true,
      value: 10,
    })
    Object.defineProperty(video, 'paused', { configurable: true, value: true })

    pressKey('.')
    expect(player.seek).toHaveBeenLastCalledWith(10 + 1 / 30)
    pressKey(',')
    expect(player.seek).toHaveBeenLastCalledWith(10 - 1 / 30)

    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      writable: true,
      value: 0,
    })
    pressKey(',')
    expect(player.seek).toHaveBeenLastCalledWith(0)

    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    player.seek.mockClear()
    expect(pressKey('.').defaultPrevented).toBe(false)
    expect(player.seek).not.toHaveBeenCalled()
  })

  it('toggles captions with C only when text tracks exist', () => {
    const { unmount } = render(
      <VideoPlayer
        {...baseProps}
        textTracks={[{ lang: 'en', url: 'https://example.com/en.vtt' }]}
      />
    )
    expect(screen.getByTestId('captions-enabled')).toHaveTextContent('false')

    expect(pressKey('C').defaultPrevented).toBe(true)
    expect(screen.getByTestId('captions-enabled')).toHaveTextContent('true')
    pressKey('c')
    expect(screen.getByTestId('captions-enabled')).toHaveTextContent('false')
    unmount()

    render(<VideoPlayer {...baseProps} />)
    expect(pressKey('c').defaultPrevented).toBe(false)
    expect(screen.getByTestId('captions-enabled')).toHaveTextContent('false')
  })

  it('toggles cinema mode once with T', () => {
    const onToggleCinemaMode = vi.fn()
    render(<VideoPlayer {...baseProps} onToggleCinemaMode={onToggleCinemaMode} />)

    pressKey('t')
    expect(onToggleCinemaMode).toHaveBeenCalledOnce()
  })
})

describe('VideoPlayer mobile rotation', () => {
  it('fills the viewport only while a playing video is rotated to landscape', async () => {
    const orientation = new EventTarget() as MediaQueryList
    Object.defineProperty(orientation, 'matches', { configurable: true, value: false })
    const originalMatchMedia = window.matchMedia
    window.matchMedia = vi.fn(query =>
      query === '(orientation: landscape)' ? orientation : originalMatchMedia(query)
    )
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Android' })
    platform.browser = true
    const { container, unmount } = render(
      <VideoPlayer urls={['https://example.com/video.mp4']} textTracks={[]} mime="video/mp4" />
    )
    const video = container.querySelector('video')!
    const player = video.parentElement!
    Object.defineProperty(player, 'requestFullscreen', { configurable: true, value: vi.fn() })
    Object.defineProperty(video, 'paused', { configurable: true, value: false })
    Object.defineProperty(orientation, 'matches', { configurable: true, value: true })
    act(() => {
      orientation.dispatchEvent(new Event('change'))
    })
    await waitFor(() => expect(player).toHaveStyle({ position: 'fixed' }))
    Object.defineProperty(orientation, 'matches', { configurable: true, value: false })
    act(() => {
      orientation.dispatchEvent(new Event('change'))
    })
    await waitFor(() => expect(player).not.toHaveStyle({ position: 'fixed' }))
    unmount()
    platform.browser = false
    window.matchMedia = originalMatchMedia
    Reflect.deleteProperty(navigator, 'userAgent')
    vi.restoreAllMocks()
  })
})
