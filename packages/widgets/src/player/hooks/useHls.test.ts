import { act, renderHook } from '@testing-library/react'
import type { RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHls } from './useHls'

type HlsHandler = (event: string, data: unknown) => void

interface MockLevel {
  height: number
  width: number
  bitrate: number
}

const hlsEnv = vi.hoisted(() => {
  const events = {
    MEDIA_ATTACHING: 'mediaAttaching',
    MANIFEST_PARSED: 'manifestParsed',
    LEVEL_SWITCHING: 'levelSwitching',
    LEVEL_SWITCHED: 'levelSwitched',
    LEVEL_LOADED: 'levelLoaded',
    FRAG_LOADED: 'fragLoaded',
    FRAG_BUFFERED: 'fragBuffered',
    ERROR: 'error',
  }
  const errorTypes = {
    NETWORK_ERROR: 'networkError',
    MEDIA_ERROR: 'mediaError',
  }
  const instances: MockHls[] = []

  class MockHls {
    static isSupported = vi.fn(() => true)
    static Events = events
    static ErrorTypes = errorTypes
    options: unknown
    config = { minAutoBitrate: 0 }
    levels: MockLevel[] = []
    currentLevel = -1
    loadLevel = -1
    nextAutoLevel = -1
    startLevel = -1
    firstLevel = -1
    bandwidthEstimate = 1_000_000
    autoLevelEnabled = true
    abrEwmaDefaultEstimate = 1_000_000
    autoLevelCapping = -1
    minAutoLevel = 0
    maxAutoLevel = 0
    handlers: Array<[string, HlsHandler]> = []
    loadSource = vi.fn()
    attachMedia = vi.fn()
    destroy = vi.fn()
    startLoad = vi.fn()
    recoverMediaError = vi.fn()

    constructor(options: unknown) {
      this.options = options
      instances.push(this)
    }

    on(event: string, handler: HlsHandler) {
      this.handlers.push([event, handler])
    }

    emit(event: string, data: unknown) {
      for (const [name, handler] of this.handlers) {
        if (name === event) handler(event, data)
      }
    }
  }

  return { MockHls, instances, events, errorTypes }
})

vi.mock('hls.js', () => ({ default: hlsEnv.MockHls }))

const core = vi.hoisted(() => ({
  createLoader: vi.fn(() => ({ kind: 'loader' })),
  debugEnabled: vi.fn(() => false),
  remotelyPlayable: vi.fn(() => true),
}))

vi.mock('@nostube/core/hls-blossom-loader', () => ({
  createBlossomHlsLoader: core.createLoader,
}))
vi.mock('@nostube/core/hls-failover-debug', () => ({
  isHlsDebugEnabled: core.debugEnabled,
}))
vi.mock('@nostube/core/cast-source', () => ({
  isRemotelyPlayableUrl: core.remotelyPlayable,
}))
const host = vi.hoisted(() => ({
  config: {
    blossomServers: [{ url: 'https://blossom.example' }],
    cachingServers: [],
  },
}))

vi.mock('../../host', () => ({
  useNostubeHostSafe: () => ({ config: host.config }),
}))

const SRC = 'https://cdn.example/master.m3u8'
const ladder = { currentUrl: SRC, urls: [SRC] } as never

const makeVideo = () => {
  const video = document.createElement('video')
  Object.defineProperty(video, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
  Object.defineProperty(video, 'load', { configurable: true, value: vi.fn() })
  return video
}

const stableRef = (video: HTMLMediaElement) =>
  ({ current: video }) as RefObject<HTMLMediaElement | null>

const setup = (options: { autoPlay?: boolean; video?: HTMLVideoElement } = {}) => {
  const video = options.video ?? makeVideo()
  const videoRef = stableRef(video)
  const hook = renderHook(() =>
    useHls(
      videoRef,
      SRC,
      true,
      ladder,
      'author-pubkey',
      'video-id',
      'master-gated',
      options.autoPlay ?? true
    )
  )
  act(() => {
    vi.advanceTimersByTime(0)
  })
  return { video, hook, instance: hlsEnv.instances[hlsEnv.instances.length - 1] }
}

beforeEach(() => {
  vi.useFakeTimers()
  hlsEnv.instances.length = 0
  hlsEnv.MockHls.isSupported.mockReset().mockReturnValue(true)
  core.createLoader.mockClear()
  core.debugEnabled.mockReturnValue(false)
  core.remotelyPlayable.mockReturnValue(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useHls', () => {
  it('creates hls.js with the blossom loader and attaches the media', () => {
    const { hook, video } = setup()
    expect(hlsEnv.instances).toHaveLength(1)
    const instance = hlsEnv.instances[0]

    expect(core.createLoader).toHaveBeenCalledWith({
      blossomServers: [{ url: 'https://blossom.example' }],
      cachingServers: [],
      authorPubkey: 'author-pubkey',
      videoId: 'video-id',
      masterUrl: SRC,
      localhostProxyMode: 'master-gated',
      ladder,
    })
    expect(instance.options).toMatchObject({
      autoStartLoad: false,
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 90,
      abrMaxWithRealBitrate: true,
      loader: { kind: 'loader' },
    })
    expect(instance.loadSource).toHaveBeenCalledWith(SRC)
    expect(instance.attachMedia).toHaveBeenCalledWith(video)
    expect(hook.result.current.isLoading).toBe(true)
  })

  it('sorts manifest levels, selects the highest start level and releases the startup floor', () => {
    const { video, hook, instance } = setup()
    const levels: MockLevel[] = [
      { height: 720, width: 1280, bitrate: 2_500_000 },
      { height: 1080, width: 1920, bitrate: 4_000_000 },
      { height: 0, width: 0, bitrate: 500_000 },
    ]
    instance.levels = levels

    act(() => {
      instance.emit(hlsEnv.events.MANIFEST_PARSED, {
        levels,
        firstLevel: 0,
        audioTracks: [],
      })
    })

    expect(hook.result.current.levels).toEqual([
      { index: 1, height: 1080, width: 1920, bitrate: 4_000_000, label: '1080p' },
      { index: 0, height: 720, width: 1280, bitrate: 2_500_000, label: '720p' },
      { index: 2, height: 0, width: 0, bitrate: 500_000, label: '500kbps' },
    ])
    expect(instance.startLevel).toBe(1)
    expect(instance.nextAutoLevel).toBe(1)
    expect(instance.bandwidthEstimate).toBe(Math.ceil(4_000_000 / 0.95))
    expect(instance.config.minAutoBitrate).toBe(500_001)
    expect(instance.startLoad).toHaveBeenCalledWith(-1)
    expect(video.play).toHaveBeenCalledOnce()
    expect(hook.result.current.isLoading).toBe(false)

    act(() => {
      instance.emit(hlsEnv.events.LEVEL_SWITCHED, { level: 1 })
    })
    expect(hook.result.current.activeLevel).toBe(1)

    act(() => {
      vi.advanceTimersByTime(8000)
    })
    expect(instance.config.minAutoBitrate).toBe(0)
  })

  it('releases the startup floor on buffer pressure and main fragment buffering', () => {
    const { video, instance } = setup()
    const levels: MockLevel[] = [
      { height: 1080, width: 1920, bitrate: 4_000_000 },
      { height: 360, width: 640, bitrate: 500_000 },
    ]
    act(() => {
      instance.emit(hlsEnv.events.MANIFEST_PARSED, { levels, audioTracks: [] })
    })
    expect(instance.config.minAutoBitrate).toBe(500_001)

    act(() => {
      video.dispatchEvent(new Event('waiting'))
    })
    expect(instance.config.minAutoBitrate).toBe(0)

    act(() => {
      instance.emit(hlsEnv.events.MANIFEST_PARSED, { levels, audioTracks: [] })
    })
    expect(instance.config.minAutoBitrate).toBe(500_001)
    act(() => {
      instance.emit(hlsEnv.events.FRAG_BUFFERED, {
        frag: { type: 'main', level: 0, sn: 1, bitrate: 1_000_000 },
        stats: { loaded: 1, bwEstimate: 1, loading: 1, parsing: 1 },
      })
    })
    expect(instance.config.minAutoBitrate).toBe(0)
  })

  it('recovers fatal network and media errors and surfaces other fatal errors', () => {
    const { hook, instance } = setup()

    act(() => {
      instance.emit(hlsEnv.events.ERROR, { fatal: true, type: 'networkError', details: 'net' })
    })
    expect(instance.startLoad).toHaveBeenCalled()

    act(() => {
      instance.emit(hlsEnv.events.ERROR, { fatal: true, type: 'mediaError', details: 'media' })
    })
    expect(instance.recoverMediaError).toHaveBeenCalledOnce()

    act(() => {
      instance.emit(hlsEnv.events.ERROR, { fatal: true, type: 'unknown', details: 'bad manifest' })
    })
    expect(hook.result.current.error).toBe('HLS Error: bad manifest')
    expect(instance.destroy).toHaveBeenCalled()
  })

  it('sets explicit levels and resets auto selection to the highest level', () => {
    const { hook, instance } = setup()
    instance.levels = [
      { height: 1080, width: 1920, bitrate: 4_000_000 },
      { height: 720, width: 1280, bitrate: 2_500_000 },
      { height: 360, width: 640, bitrate: 500_000 },
    ]

    act(() => {
      hook.result.current.setLevel(1)
    })
    expect(instance.currentLevel).toBe(1)
    expect(hook.result.current.currentLevel).toBe(1)

    act(() => {
      hook.result.current.setLevel(-1)
    })
    expect(hook.result.current.currentLevel).toBe(-1)
    expect(instance.nextAutoLevel).toBe(0)
    expect(instance.bandwidthEstimate).toBe(Math.ceil(4_000_000 / 0.95))
  })

  it('falls back to native HLS support and ignores unsupported browsers', () => {
    hlsEnv.MockHls.isSupported.mockReturnValue(false)
    const nativeVideo = makeVideo()
    Object.defineProperty(nativeVideo, 'canPlayType', {
      configurable: true,
      value: vi.fn(() => 'maybe'),
    })
    const native = setup({ video: nativeVideo })
    expect(native.video.src).toBe(SRC)
    expect(hlsEnv.instances).toHaveLength(0)
    expect(native.hook.result.current).toEqual({
      levels: [],
      currentLevel: -1,
      activeLevel: null,
      isLoading: false,
      error: null,
      setLevel: expect.any(Function),
    })

    const unsupportedVideo = makeVideo()
    Object.defineProperty(unsupportedVideo, 'canPlayType', {
      configurable: true,
      value: vi.fn(() => ''),
    })
    const unsupported = setup({ video: unsupportedVideo })
    expect(unsupported.hook.result.current.error).toBeNull()
    expect(hlsEnv.instances).toHaveLength(0)
  })

  it('adds an AirPlay source on media attaching and removes it on cleanup', () => {
    const video = makeVideo()
    const existing = document.createElement('source')
    video.appendChild(existing)

    const { instance, hook } = setup({ video })
    act(() => {
      instance.emit(hlsEnv.events.MEDIA_ATTACHING, {})
    })
    const source = video.querySelector<HTMLSourceElement>('source[data-airplay-source]')
    expect(source).not.toBeNull()
    expect(source!.type).toBe('application/vnd.apple.mpegurl')
    expect(source!.getAttribute('src')).toBe(SRC)
    expect(video.disableRemotePlayback).toBe(false)

    Object.defineProperty(video, 'currentSrc', { configurable: true, value: source!.src })
    hook.unmount()
    expect(video.querySelectorAll('source')).toHaveLength(0)
    expect(video.load).toHaveBeenCalled()
  })

  it('destroys the instance and returns the empty state when the source stops being HLS', () => {
    const video = makeVideo()
    const videoRef = stableRef(video)
    const { result, rerender } = renderHook(
      ({ isHlsSource }) => useHls(videoRef, SRC, isHlsSource, ladder),
      { initialProps: { isHlsSource: true } }
    )
    const instance = hlsEnv.instances[0]

    rerender({ isHlsSource: false })
    expect(instance.destroy).toHaveBeenCalled()
    expect(result.current).toEqual({
      levels: [],
      currentLevel: -1,
      activeLevel: null,
      isLoading: false,
      error: null,
      setLevel: expect.any(Function),
    })
  })
})
