import * as React from 'react'
import { useRef, useEffect, useCallback, useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Play } from 'lucide-react'
import { type TextTrack, type VideoVariant } from '@nostube/core/video-event'
import audioFallback from '../assets/audio-fallback.webp'
import { useMediaUrls } from '../hooks/useMediaUrls'
import { useIsMobile } from '../hooks/useIsMobile'
import { useImageCascadeChain } from '../hooks/useImageCascade'
import type { PresetThumbnailPreset } from '@nostube/core/preset-thumbnail-url'
import {
  usePlayerState,
  useControlsVisibility,
  useSeekAccumulator,
  useAdaptiveQuality,
  useValidatedTextTracks,
  useVideoVariantSelector,
  useMediaSession,
} from './hooks'
import { usePlaybackEngine } from './engines'
import { ControlBar } from './ControlBar'
import { LoadingSpinner } from './LoadingSpinner'
import { TouchOverlay } from './TouchOverlay'
import { PlayerDebugOverlay } from './PlayerDebugOverlay'
import { PLAYBACK_SPEEDS } from './SettingsMenu'
import { PlayPauseOverlay } from '../components/PlayPauseOverlay'
import { blurHashToDataURL } from '@nostube/core/blurhashDataURL'
import { useDesktopPlayerControls, usePlatform } from '../platform'
import type { VideoChapter } from '@nostube/core/video-chapters'
import { HLS_CAST_CONTENT_TYPE, resolveCastSource } from '@nostube/core/cast-source'
import { useCasting } from './casting/useCasting'
import { CastButtons, CastErrorNotice, CastingOverlay } from './casting/CastControls'
// import { BulletComments } from './BulletComments' // disabled for now

interface VideoPlayerProps {
  urls: string[]
  loop?: boolean
  autoPlay?: boolean
  muted?: boolean
  controls?: boolean
  preferredQuality?: string
  textTracks: TextTrack[]
  mime: string
  mediaType?: 'video' | 'audio'
  isLive?: boolean
  poster?: string
  /** Tried in order once `poster` (and its proxy) failed. */
  posterFallbacks?: string[]
  posterHash?: string
  posterPreset?: PresetThumbnailPreset
  onTimeUpdate?: (time: number) => void
  className?: string
  style?: React.CSSProperties
  contentWarning?: string
  sha256?: string
  authorPubkey?: string
  eventId?: string
  initialPlayPos?: number
  onAllSourcesFailed?: (urls: string[], failedUrls: string[]) => void
  cinemaMode?: boolean
  onToggleCinemaMode?: () => void
  onVideoDimensionsLoaded?: (width: number, height: number) => void
  onEnded?: () => void
  onVideoElementReady?: (element: HTMLMediaElement | null) => void
  videoVariants?: VideoVariant[]
  title?: string
  authorName?: string
  onPreviousTrack?: () => void
  onNextTrack?: () => void
  chapters?: VideoChapter[]
  showTimelineMarkers?: boolean
}

const LOOP_STORAGE_KEY = 'nostube:video-loop'
const PLAYBACK_RATES = PLAYBACK_SPEEDS.map(speed => speed.value)
// After this long without a playable frame, check whether the source server answers at all.
const STARTUP_FAILOVER_TIMEOUT_MS = 3500
// A server that answers stays the source until this cap: large files can need ~20s before the
// first frame (moov atom at the end). A real 404/network failure still fails over at once via `error`.
const STARTUP_ALIVE_SOURCE_CAP_MS = 45000

export const VideoPlayer = React.memo(function VideoPlayer({
  urls,
  mime,
  mediaType,
  isLive = false,
  poster,
  posterFallbacks,
  posterHash,
  posterPreset = 'feed-preview-v1',
  textTracks,
  loop: loopProp = false,
  autoPlay = true,
  muted = false,
  controls = true,
  preferredQuality,
  onTimeUpdate,
  className,
  style,
  contentWarning,
  sha256,
  authorPubkey,
  eventId,
  initialPlayPos = 0,
  onAllSourcesFailed,
  cinemaMode = false,
  onToggleCinemaMode,
  onVideoDimensionsLoaded,
  onEnded,
  onVideoElementReady,
  videoVariants,
  title,
  authorName,
  onPreviousTrack,
  onNextTrack,
  chapters,
  showTimelineMarkers = true,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLMediaElement | null>(null)
  const setMediaElementRef = useCallback((element: HTMLMediaElement | null) => {
    videoRef.current = element
  }, [])
  const [showBufferingSpinner, setShowBufferingSpinner] = useState(false)
  const [nativeFullscreen, setIsFullscreen] = useState(false)
  const [rotationFullscreen, setRotationFullscreen] = useState(false)
  const isFullscreen = nativeFullscreen || rotationFullscreen
  const [captionsEnabled, setCaptionsEnabled] = useState(false)
  const [selectedSubtitleLang, setSelectedSubtitleLang] = useState('')
  const [isSeeking, setIsSeeking] = useState(false)
  const [showDebug, setShowDebug] = useState(false)

  // Loop state - use prop if provided, otherwise use localStorage
  const [loopEnabled, setLoopEnabled] = useState(() => {
    if (loopProp) return true
    try {
      return localStorage.getItem(LOOP_STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  })

  const toggleLoop = useCallback(() => {
    setLoopEnabled(prev => {
      const newValue = !prev
      try {
        localStorage.setItem(LOOP_STORAGE_KEY, String(newValue))
      } catch {
        // ignore storage errors
      }
      return newValue
    })
  }, [])
  const userInitiatedRef = useRef(false)
  const isMobile = useIsMobile()
  const desktopPlayerControls = useDesktopPlayerControls()
  const { nativeWindow } = usePlatform()
  const baseMime = mime.split(';')[0]?.trim().toLowerCase() ?? ''
  const isAudioOnly = mediaType === 'audio' || baseMime.startsWith('audio/')
  const effectiveCinemaMode = isAudioOnly ? false : cinemaMode

  // Video quality variant selector with position preservation
  const { selectedVariantIndex, effectiveUrls, effectiveSha256, handleVariantChange } =
    useVideoVariantSelector({
      videoRef,
      videoVariants,
      urls,
      sha256,
    })

  // Pause old video when URLs change (playlist mode: component doesn't remount)
  const prevUrlsRef = useRef<string[]>([])
  useEffect(() => {
    const prevUrls = prevUrlsRef.current
    prevUrlsRef.current = urls

    // Skip on first render or if urls are the same
    if (prevUrls.length === 0 || prevUrls === urls) return
    // Check if URLs actually changed (not just same reference)
    if (prevUrls.length === urls.length && prevUrls.every((url, i) => url === urls[i])) return

    const el = videoRef.current
    if (el) {
      el.pause()
    }
  }, [urls])

  // Store callbacks in refs to avoid dependency issues
  const onAllSourcesFailedRef = useRef(onAllSourcesFailed)
  const urlsRef = useRef(urls)
  useEffect(() => {
    onAllSourcesFailedRef.current = onAllSourcesFailed
    urlsRef.current = urls
  }, [onAllSourcesFailed, urls])

  const hasHlsSource = useMemo(
    () =>
      baseMime === 'application/vnd.apple.mpegurl' ||
      effectiveUrls.some(url => url.endsWith('.m3u8')),
    [baseMime, effectiveUrls]
  )

  const hasDashSource = useMemo(
    () => baseMime === 'application/dash+xml' || effectiveUrls.some(url => url.endsWith('.mpd')),
    [baseMime, effectiveUrls]
  )

  // HLS and DASH manifests contain their own variants and segment URLs. Feeding the
  // manifest through video proxy candidates can add failed requests before ABR has useful data.
  const hasManifestSource = hasHlsSource || hasDashSource
  const proxyConfig = useMemo(() => ({ enabled: !hasManifestSource }), [hasManifestSource])

  const { ladder: videoUrlLadder, isLoading: isLoadingVideoUrls } = useMediaUrls({
    urls: effectiveUrls,
    variants: videoVariants,
    mediaType: isAudioOnly ? 'audio' : 'video',
    sha256: effectiveSha256,
    kind: 34235,
    authorPubkey,
    proxyConfig,
  })
  const videoUrl = videoUrlLadder.currentUrl
  const hasMoreVideoUrls = videoUrlLadder.hasMore
  const moveToNextVideo = videoUrlLadder.tryNext.bind(videoUrlLadder)

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const manifestByInput = hasManifestSource
    const manifestByUrl = videoUrl?.endsWith('.m3u8') || videoUrl?.endsWith('.mpd') || false
    if (!manifestByInput && !manifestByUrl) return

    console.info('[Streaming:VideoPlayer]', 'source selection', {
      mime,
      eventId,
      authorPubkey,
      effectiveUrls,
      effectiveSha256,
      selectedVideoUrl: videoUrl,
      hasMoreVideoUrls,
      isLoadingVideoUrls,
      proxyConfig,
      hasHlsSource,
      hasDashSource,
    })
  }, [
    authorPubkey,
    effectiveSha256,
    effectiveUrls,
    eventId,
    hasDashSource,
    hasHlsSource,
    hasManifestSource,
    hasMoreVideoUrls,
    isLoadingVideoUrls,
    mime,
    proxyConfig,
    videoUrl,
  ])

  // Notify parent when all sources fail
  useEffect(() => {
    if (!hasMoreVideoUrls && !isLoadingVideoUrls && videoUrl === null) {
      onAllSourcesFailedRef.current?.(urlsRef.current, videoUrlLadder.failedUrls)
    }
  }, [hasMoreVideoUrls, isLoadingVideoUrls, videoUrl, videoUrlLadder])

  const handleDashError = useCallback(
    (message: string) => {
      console.error('DASH playback failed:', message)
      if (hasMoreVideoUrls) {
        moveToNextVideo()
      } else {
        onAllSourcesFailedRef.current?.(urlsRef.current, [
          ...new Set([...videoUrlLadder.failedUrls, ...(videoUrl ? [videoUrl] : [])]),
        ])
      }
    },
    [hasMoreVideoUrls, moveToNextVideo, videoUrl, videoUrlLadder]
  )

  // Protocol-neutral playback engine: native / HLS / DASH behind one interface.
  const engine = usePlaybackEngine({
    videoRef,
    videoUrl,
    ladder: videoUrlLadder,
    mime,
    effectiveUrls,
    videoVariants,
    selectedVariantIndex,
    handleVariantChange,
    authorPubkey,
    eventId,
    autoPlay: autoPlay && !contentWarning,
    onError: handleDashError,
  })

  const { qualityOptions, selectQuality } = engine
  const appliedQualityRef = useRef<string | null>(null)
  const qualitySourceKey = `${urls.join('\0')}\0${preferredQuality ?? ''}`
  useEffect(() => {
    if (!preferredQuality || preferredQuality === 'auto') {
      appliedQualityRef.current = null
      return
    }
    if (appliedQualityRef.current === qualitySourceKey) return
    const option = qualityOptions.find(option => option.label === preferredQuality)
    if (!option) return
    appliedQualityRef.current = qualitySourceKey
    selectQuality(option.id)
  }, [qualityOptions, selectQuality, preferredQuality, qualitySourceKey])

  // Own native sources in one effect: StrictMode replays cleanup before setup.
  // Managed sources are attached and released by their HLS/DASH adapters.
  useEffect(() => {
    const el = videoRef.current
    if (!el || engine.managedSource) return
    if (engine.elementSrc) el.setAttribute('src', engine.elementSrc)
    return () => {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [engine.elementSrc, engine.managedSource, isAudioOnly])

  const isHls = engine.mode === 'hls'
  const isDash = engine.mode === 'dash'

  useEffect(() => {
    if (!import.meta.env.DEV || (!isHls && !isDash)) return
    console.info('[Streaming:VideoPlayer]', 'streaming mode resolved', {
      mode: engine.mode,
      isHls,
      isDash,
      mime,
      videoUrl,
      byHlsMime: baseMime === 'application/vnd.apple.mpegurl',
      byDashMime: baseMime === 'application/dash+xml',
      byHlsUrl: videoUrl?.endsWith('.m3u8') ?? false,
      byDashUrl: videoUrl?.endsWith('.mpd') ?? false,
    })
  }, [baseMime, engine.mode, isDash, isHls, mime, videoUrl])

  // Validate text tracks (check availability, use blossom fallback)
  const { validatedTracks } = useValidatedTextTracks(textTracks)

  // Player state
  const playerState = usePlayerState({
    videoRef,
    onTimeUpdate,
  })

  // Casting hands the receiver the URL playing here (or a known-good mirror of the same
  // blob), never the element's blob: URL. DASH has no cast path.
  const castSource = useMemo(
    () =>
      isAudioOnly || isDash
        ? undefined
        : resolveCastSource({
            urls: [videoUrl, ...videoUrlLadder.urls.filter(url => !videoUrlLadder.isFailed(url))],
            mime: isHls ? HLS_CAST_CONTENT_TYPE : mime,
            title,
            thumbnailUrl: poster,
            live: isLive,
          }),
    [isAudioOnly, isDash, isHls, isLive, mime, poster, title, videoUrl, videoUrlLadder]
  )
  const casting = useCasting({
    videoRef,
    source: castSource,
    // The desktop shell's webview has no Cast support.
    googleCastEnabled: !nativeWindow,
  })
  // During a Google Cast session the receiver is the player; the controls drive it.
  const { remote } = casting
  const playback = useMemo(
    () => (remote ? { ...playerState, ...remote, bufferedPercentage: 0 } : playerState),
    [playerState, remote]
  )

  // Controls visibility
  const { isVisible: controlsVisible, showControls } = useControlsVisibility({
    isPlaying: playback.isPlaying,
    isSeeking,
    hideDelay: 1337,
  })

  // Handle seeking state change from progress bar
  const handleSeekingChange = useCallback((seeking: boolean) => {
    setIsSeeking(seeking)
  }, [])

  // Arrow keys and double tap seek immediately; the progress bar shows the running total.
  // Read the video's currentTime so quick repeated presses stack before React state catches up.
  const handleSeekDelta = useCallback(
    (deltaSeconds: number) => {
      const video = videoRef.current
      if (!video) return
      playback.seek(video.currentTime + deltaSeconds)
    },
    [playback, videoRef]
  )

  const { addSeek, accumulatedTime, isAccumulating } = useSeekAccumulator({
    onSeek: handleSeekDelta,
    stepSize: 5,
  })

  // Adaptive quality - auto-downgrade on buffering/slow network (only for non-HLS)
  useAdaptiveQuality({
    videoRef,
    videoVariants,
    selectedVariantIndex,
    onVariantChange: handleVariantChange,
    enabled: !isHls && (videoVariants?.length ?? 0) > 1,
  })

  // Set initial play position - must wait for video to be ready before seeking
  const hasSetInitialPos = useRef(false)
  const initialPlayPosRef = useRef(initialPlayPos)

  // Keep ref in sync with prop (update in effect to satisfy React compiler)
  useEffect(() => {
    initialPlayPosRef.current = initialPlayPos
  }, [initialPlayPos])

  useEffect(() => {
    const el = videoRef.current
    if (!el || hasSetInitialPos.current) return

    const setInitialPosition = () => {
      hasSetInitialPos.current = true
      // Use ref to get latest value, avoiding stale closure issues
      const pos = initialPlayPosRef.current
      if (pos > 0 && Math.abs(el.currentTime - pos) > 1) {
        el.currentTime = pos
      }
    }

    // If video is already ready (readyState >= 1 means HAVE_METADATA)
    if (el.readyState >= 1) {
      setInitialPosition()
    } else {
      // Wait for video metadata to load before seeking
      el.addEventListener('loadedmetadata', setInitialPosition, { once: true })
      return () => el.removeEventListener('loadedmetadata', setInitialPosition)
    }
    return undefined
    // Include videoUrl so effect re-runs when video element becomes available after loading
  }, [initialPlayPos, videoUrl])

  useEffect(() => {
    hasSetInitialPos.current = false
  }, [urls])

  // Explicit autoplay - browsers may block the autoPlay attribute, so we call play() explicitly
  useEffect(() => {
    const el = videoRef.current
    if (!el || !autoPlay || contentWarning || !videoUrl) return

    let hasPlayed = false

    const attemptAutoplay = async () => {
      if (hasPlayed || el.paused === false) return
      hasPlayed = true

      try {
        await el.play()
      } catch (err) {
        // Autoplay was blocked by the browser - this is expected behavior
        if (import.meta.env.DEV) {
          console.log('[VideoPlayer] Autoplay blocked:', err)
        }
      }
    }

    // If video is ready to play, attempt autoplay immediately
    if (el.readyState >= 3) {
      void attemptAutoplay()
    } else {
      // Listen for multiple events to catch all cases
      const onReady = () => void attemptAutoplay()
      el.addEventListener('canplay', onReady)
      el.addEventListener('loadeddata', onReady)

      return () => {
        el.removeEventListener('canplay', onReady)
        el.removeEventListener('loadeddata', onReady)
      }
    }
    return undefined
  }, [videoUrl, contentWarning, autoPlay])

  // Notify parent when video element is ready
  useEffect(() => {
    onVideoElementReady?.(videoRef.current)
  }, [onVideoElementReady, isAudioOnly])

  // Detect video dimensions
  useEffect(() => {
    const el = videoRef.current
    if (!el) return

    const handleLoadedMetadata = () => {
      if (
        onVideoDimensionsLoaded &&
        el instanceof HTMLVideoElement &&
        el.videoWidth > 0 &&
        el.videoHeight > 0
      ) {
        onVideoDimensionsLoaded(el.videoWidth, el.videoHeight)
      }
    }

    el.addEventListener('loadedmetadata', handleLoadedMetadata)
    if (
      el instanceof HTMLVideoElement &&
      el.readyState >= 1 &&
      el.videoWidth > 0 &&
      el.videoHeight > 0
    ) {
      handleLoadedMetadata()
    }

    return () => el.removeEventListener('loadedmetadata', handleLoadedMetadata)
  }, [onVideoDimensionsLoaded])

  // Show spinner 500ms after videoUrl changes if the media hasn't started playing yet.
  // Always schedule on URL change — canplay/playing cancel it if the server is fast.
  useEffect(() => {
    if (!videoUrl) {
      setShowBufferingSpinner(false)
      return
    }

    let timer: number | null = window.setTimeout(() => {
      setShowBufferingSpinner(true)
    }, 500)

    const hide = () => {
      setShowBufferingSpinner(false)
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const el = videoRef.current
    if (el) {
      el.addEventListener('canplay', hide)
      el.addEventListener('playing', hide)
    }

    return () => {
      if (timer !== null) clearTimeout(timer)
      if (el) {
        el.removeEventListener('canplay', hide)
        el.removeEventListener('playing', hide)
      }
    }
  }, [videoUrl])

  // Handle video ended
  useEffect(() => {
    if (!onEnded) return
    const el = videoRef.current
    if (!el) return

    el.addEventListener('ended', onEnded)
    return () => el.removeEventListener('ended', onEnded)
  }, [onEnded])

  // Handle video error
  const handleVideoError = useCallback(() => {
    if (hasMoreVideoUrls) {
      if (import.meta.env.DEV) {
        console.log('Video error, trying next URL...')
      }
      moveToNextVideo()
    } else {
      console.error('All video URLs failed')
      onAllSourcesFailed?.(urls, [
        ...new Set([...videoUrlLadder.failedUrls, ...(videoUrl ? [videoUrl] : [])]),
      ])
    }
  }, [hasMoreVideoUrls, moveToNextVideo, onAllSourcesFailed, urls, videoUrl, videoUrlLadder])

  // Startup failover - move to next URL if the source cannot become playable quickly.
  // Store moveToNextVideo in a ref so the effect only re-runs when videoUrl changes,
  // not when URL discovery updates the callback reference or hasMore flag.
  const moveToNextVideoRef = useRef(moveToNextVideo)
  const hasMoreVideoUrlsRef = useRef(hasMoreVideoUrls)
  const pendingUrlFailoverSeekTimeRef = useRef<number | null>(null)
  useEffect(() => {
    moveToNextVideoRef.current = moveToNextVideo
    hasMoreVideoUrlsRef.current = hasMoreVideoUrls
  }, [moveToNextVideo, hasMoreVideoUrls])

  const preserveCurrentPlaybackTimeForFailover = useCallback(() => {
    const el = videoRef.current
    if (!el || !Number.isFinite(el.currentTime) || el.currentTime <= 0) return
    pendingUrlFailoverSeekTimeRef.current = el.currentTime
  }, [videoRef])

  useEffect(() => {
    if (!videoUrl) return

    const el = videoRef.current
    if (!el) return

    const restoreFailoverPosition = () => {
      const pendingTime = pendingUrlFailoverSeekTimeRef.current
      if (pendingTime === null) return

      if (Number.isFinite(el.duration)) {
        el.currentTime = Math.min(pendingTime, Math.max(0, el.duration - 0.1))
      } else {
        el.currentTime = pendingTime
      }
      pendingUrlFailoverSeekTimeRef.current = null
    }

    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) {
      restoreFailoverPosition()
    }

    el.addEventListener('loadedmetadata', restoreFailoverPosition)
    return () => el.removeEventListener('loadedmetadata', restoreFailoverPosition)
  }, [videoRef, videoUrl])

  useEffect(() => {
    if (!videoUrl || isHls) return

    const el = videoRef.current
    if (!el) return

    // If video is already playable, skip startup failover.
    // This prevents false triggers when the effect re-runs due to videoUrl
    // being set to the same value after URL regeneration.
    if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return

    let startupTimeout: ReturnType<typeof setTimeout> | null = null
    const probe = new AbortController()

    const clearStartupTimeout = () => {
      if (startupTimeout) {
        clearTimeout(startupTimeout)
        startupTimeout = null
      }
    }

    const failOver = (reason: string) => {
      // Re-check: if the browser has a frame to render now, don't switch.
      if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return
      if (!hasMoreVideoUrlsRef.current) return
      if (import.meta.env.DEV) {
        console.log(`Video startup ${reason}, trying next URL...`)
      }
      preserveCurrentPlaybackTimeForFailover()
      moveToNextVideoRef.current()
    }

    const handlePlayable = () => {
      clearStartupTimeout()
      probe.abort()
    }

    startupTimeout = setTimeout(() => {
      if (el.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return
      // Slow first frame: is the server there at all? An opaque no-cors response resolves on
      // headers, so this needs no CORS and transfers at most one byte.
      let probeTimedOut = false
      const probeTimeout = setTimeout(() => {
        probeTimedOut = true
        probe.abort()
      }, STARTUP_FAILOVER_TIMEOUT_MS)
      fetch(videoUrl, { mode: 'no-cors', headers: { Range: 'bytes=0-0' }, signal: probe.signal })
        .then(res => {
          clearTimeout(probeTimeout)
          res.body?.cancel().catch(() => {})
          if (probe.signal.aborted) return
          startupTimeout = setTimeout(
            () => failOver(`still not playable after ${STARTUP_ALIVE_SOURCE_CAP_MS}ms`),
            STARTUP_ALIVE_SOURCE_CAP_MS - STARTUP_FAILOVER_TIMEOUT_MS
          )
        })
        .catch(() => {
          clearTimeout(probeTimeout)
          // Aborted because the video became playable or the source changed: nothing to do.
          if (probeTimedOut || !probe.signal.aborted) failOver('source server not responding')
        })
    }, STARTUP_FAILOVER_TIMEOUT_MS)

    el.addEventListener('loadeddata', handlePlayable)
    el.addEventListener('canplay', handlePlayable)
    el.addEventListener('playing', handlePlayable)

    return () => {
      clearStartupTimeout()
      probe.abort()
      el.removeEventListener('loadeddata', handlePlayable)
      el.removeEventListener('canplay', handlePlayable)
      el.removeEventListener('playing', handlePlayable)
    }
  }, [isHls, preserveCurrentPlaybackTimeForFailover, videoUrl])

  useEffect(() => {
    if (!videoUrl || isHls) return

    const el = videoRef.current
    if (!el) return

    let recoveryTimeout: ReturnType<typeof setTimeout> | null = null
    let recoveryReason = 'media'

    const clearRecoveryTimeout = () => {
      if (recoveryTimeout) {
        clearTimeout(recoveryTimeout)
        recoveryTimeout = null
      }
    }

    const isRecovered = () => {
      const requiredReadyState = el.paused
        ? HTMLMediaElement.HAVE_CURRENT_DATA
        : HTMLMediaElement.HAVE_FUTURE_DATA
      return !el.seeking && el.readyState >= requiredReadyState
    }

    const clearIfRecovered = () => {
      if (isRecovered()) {
        clearRecoveryTimeout()
      }
    }

    const startRecoveryTimer = (reason: string) => {
      clearRecoveryTimeout()
      recoveryReason = reason

      recoveryTimeout = setTimeout(() => {
        if (isRecovered()) return

        if (hasMoreVideoUrlsRef.current) {
          if (import.meta.env.DEV) {
            console.log(
              `Video ${recoveryReason} recovery stalled (${STARTUP_FAILOVER_TIMEOUT_MS}ms without progress), trying next URL...`
            )
          }
          preserveCurrentPlaybackTimeForFailover()
          moveToNextVideoRef.current()
        }
      }, STARTUP_FAILOVER_TIMEOUT_MS)
    }

    const handleSeeking = () => startRecoveryTimer('seek')
    const handleWaiting = () => startRecoveryTimer('buffer')
    // Bytes still arriving: the source is alive, give it another window.
    const handleProgress = () => {
      if (recoveryTimeout) startRecoveryTimer(recoveryReason)
    }

    el.addEventListener('seeking', handleSeeking)
    el.addEventListener('progress', handleProgress)
    el.addEventListener('waiting', handleWaiting)
    el.addEventListener('seeked', clearIfRecovered)
    el.addEventListener('loadeddata', clearIfRecovered)
    el.addEventListener('canplay', clearIfRecovered)
    el.addEventListener('playing', clearRecoveryTimeout)

    return () => {
      clearRecoveryTimeout()
      el.removeEventListener('seeking', handleSeeking)
      el.removeEventListener('waiting', handleWaiting)
      el.removeEventListener('progress', handleProgress)
      el.removeEventListener('seeked', clearIfRecovered)
      el.removeEventListener('loadeddata', clearIfRecovered)
      el.removeEventListener('canplay', clearIfRecovered)
      el.removeEventListener('playing', clearRecoveryTimeout)
    }
  }, [isHls, preserveCurrentPlaybackTimeForFailover, videoRef, videoUrl])

  // Fullscreen handling
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
    }
    // webkitbeginfullscreen / webkitendfullscreen fire on the video element when
    // webkitEnterFullscreen() is used (iPhone, older iPad) — standard fullscreenchange
    // does NOT fire in that path, so we need these to keep isFullscreen in sync.
    const handleWebkitBeginFullscreen = () => setIsFullscreen(true)
    const handleWebkitEndFullscreen = () => setIsFullscreen(false)

    const video = videoRef.current
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    video?.addEventListener('webkitbeginfullscreen', handleWebkitBeginFullscreen)
    video?.addEventListener('webkitendfullscreen', handleWebkitEndFullscreen)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      video?.removeEventListener('webkitbeginfullscreen', handleWebkitBeginFullscreen)
      video?.removeEventListener('webkitendfullscreen', handleWebkitEndFullscreen)
    }
  }, [])

  const enterFullscreen = useCallback(async () => {
    if (nativeWindow) {
      try {
        await nativeWindow.setFullscreen(true)
        setIsFullscreen(true)
      } catch (err) {
        if (import.meta.env.DEV) {
          console.log('Native fullscreen error:', err)
        }
      }
      return
    }

    const container = containerRef.current
    const video = videoRef.current
    if (!container || document.fullscreenElement) return

    try {
      // Prefer standard Fullscreen API — supported on desktop, iPad (iPadOS 16+), and modern browsers.
      // webkitEnterFullscreen exists on iPad too but silently fails when triggered from a button
      // click (requires gesture on the video element itself), so we only use it as a last resort
      // for older iPhone/iPad where requestFullscreen is unavailable.
      if (container.requestFullscreen) {
        await container.requestFullscreen()
        return
      }

      // Fallback: iPhone and older iPad where the standard API is not available
      if (!(video instanceof HTMLVideoElement)) return
      const videoEl = video as HTMLVideoElement & {
        webkitEnterFullscreen?: () => void
      }
      if (videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen()
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.log('Fullscreen error:', err)
      }
    }
  }, [nativeWindow])

  const exitFullscreen = useCallback(async () => {
    if (nativeWindow) {
      try {
        await nativeWindow.setFullscreen(false)
        setIsFullscreen(false)
      } catch (err) {
        if (import.meta.env.DEV) {
          console.log('Native fullscreen exit error:', err)
        }
      }
      return
    }

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
        return
      }
      // Handle exit for webkit fullscreen path (iPhone, older iPad)
      const video = videoRef.current
      if (!(video instanceof HTMLVideoElement)) return
      const videoEl = video as HTMLVideoElement & {
        webkitExitFullscreen?: () => void
      }
      videoEl?.webkitExitFullscreen?.()
    } catch (err) {
      if (import.meta.env.DEV) {
        console.log('Exit fullscreen error:', err)
      }
    }
  }, [nativeWindow])

  const toggleFullscreen = useCallback(async () => {
    if (rotationFullscreen) {
      setRotationFullscreen(false)
      return
    }
    if (nativeWindow) {
      if (await nativeWindow.isFullscreen()) {
        await exitFullscreen()
      } else {
        await enterFullscreen()
      }
      return
    }

    const videoEl = videoRef.current as HTMLMediaElement & {
      webkitDisplayingFullscreen?: boolean
    }
    if (document.fullscreenElement || videoEl?.webkitDisplayingFullscreen) {
      await exitFullscreen()
    } else {
      await enterFullscreen()
    }
  }, [enterFullscreen, exitFullscreen, nativeWindow, rotationFullscreen])

  // Rotation is not a user gesture, so browsers can reject requestFullscreen().
  useEffect(() => {
    if (!isMobile || isAudioOnly) return

    const orientation = window.matchMedia('(orientation: landscape)')
    const handleOrientationChange = () => {
      const video = videoRef.current
      if (orientation.matches && video && !video.paused) {
        if (nativeWindow || !containerRef.current?.requestFullscreen) {
          void enterFullscreen()
        } else if (!document.fullscreenElement) {
          setRotationFullscreen(true)
        }
      } else if (!orientation.matches) {
        setRotationFullscreen(false)
        if (document.fullscreenElement) void exitFullscreen()
      }
    }
    orientation.addEventListener('change', handleOrientationChange)
    return () => orientation.removeEventListener('change', handleOrientationChange)
  }, [isMobile, isAudioOnly, nativeWindow, enterFullscreen, exitFullscreen])

  useEffect(() => {
    if (!rotationFullscreen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRotationFullscreen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [rotationFullscreen])

  // PiP handling
  const isPipSupported = 'pictureInPictureEnabled' in document
  const togglePip = useCallback(async () => {
    const el = videoRef.current
    if (!(el instanceof HTMLVideoElement)) return

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else {
        await el.requestPictureInPicture()
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.log('PiP error:', err)
      }
    }
  }, [])

  // Helper to apply subtitle language to video element tracks
  const applySubtitleLanguage = useCallback((lang: string) => {
    const el = videoRef.current
    if (!el) return

    const tracks = el.textTracks
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i]
      // Show only the track matching the selected language
      track.mode = lang && track.language === lang ? 'showing' : 'hidden'
    }
  }, [])

  // Captions toggle button - toggle between showing selected language and off
  const toggleCaptions = useCallback(() => {
    const el = videoRef.current
    if (!el || validatedTracks.length === 0) return

    if (captionsEnabled) {
      // Turn off all captions
      applySubtitleLanguage('')
      setCaptionsEnabled(false)
    } else {
      // Turn on captions - use selected language or first available
      const langToShow = selectedSubtitleLang || validatedTracks[0]?.lang || ''
      if (langToShow) {
        setSelectedSubtitleLang(langToShow)
        applySubtitleLanguage(langToShow)
        setCaptionsEnabled(true)
      }
    }
  }, [captionsEnabled, selectedSubtitleLang, validatedTracks, applySubtitleLanguage])

  // Settings menu subtitle language change
  const handleSubtitleChange = useCallback(
    (lang: string) => {
      setSelectedSubtitleLang(lang)
      applySubtitleLanguage(lang)
      setCaptionsEnabled(lang !== '')
    },
    [applySubtitleLanguage]
  )

  // Touch overlay handlers - use accumulator for seek
  const handleSeekBackward = useCallback(() => {
    showControls()
    addSeek('backward')
  }, [showControls, addSeek])

  const handleSeekForward = useCallback(() => {
    showControls()
    addSeek('forward')
  }, [showControls, addSeek])

  // Keyboard shortcuts for player controls
  const sortedChapters = useMemo(
    () =>
      (chapters ?? [])
        .filter(chapter => chapter.startTime >= 0)
        .sort((a, b) => a.startTime - b.startTime),
    [chapters]
  )
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is typing in an input
      const target = e.target as HTMLElement
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return
      }

      // YouTube's Shift+N / Shift+P: next / previous video in a playlist.
      if (e.shiftKey && (e.key === 'N' || e.key === 'n')) {
        if (onNextTrack) {
          e.preventDefault()
          showControls()
          onNextTrack()
        }
        return
      }
      if (e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        if (onPreviousTrack) {
          e.preventDefault()
          showControls()
          onPreviousTrack()
        }
        return
      }

      // YouTube's Ctrl+Arrow (Windows) / Option+Arrow (Mac): previous / next chapter.
      if ((e.ctrlKey || e.altKey) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (sortedChapters.length === 0) return
        e.preventDefault()
        showControls()
        const forward = e.key === 'ArrowRight'
        const targetChapter = forward
          ? sortedChapters.find(chapter => chapter.startTime > playback.currentTime + 0.5)
          : [...sortedChapters]
              .reverse()
              .find(chapter => chapter.startTime < playback.currentTime - 1)
        playback.seek(targetChapter?.startTime ?? 0)
        return
      }

      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault()
          userInitiatedRef.current = true
          if (playback.isPlaying) {
            playback.pause()
          } else {
            void playback.play()
          }
          break
        case 'm':
        case 'M':
          e.preventDefault()
          playback.toggleMute()
          break
        case 'ArrowUp':
        case 'ArrowDown':
          e.preventDefault()
          showControls()
          playback.setVolume(
            Math.max(0, Math.min(1, playback.volume + (e.key === 'ArrowUp' ? 0.05 : -0.05)))
          )
          break
        case 'ArrowLeft':
          e.preventDefault()
          showControls()
          addSeek('backward')
          break
        case 'ArrowRight':
          e.preventDefault()
          showControls()
          addSeek('forward')
          break
        case 'j':
        case 'J':
          e.preventDefault()
          showControls()
          addSeek('backward', 10)
          break
        case 'l':
        case 'L':
          e.preventDefault()
          showControls()
          addSeek('forward', 10)
          break
        case 'Home':
          e.preventDefault()
          showControls()
          playback.seek(0)
          break
        case 'End':
          e.preventDefault()
          showControls()
          playback.seek(playback.duration || 0)
          break
        case '<':
        case '>': {
          e.preventDefault()
          showControls()
          const currentIndex = PLAYBACK_RATES.indexOf(playback.playbackRate)
          if (e.key === '<') {
            playback.setPlaybackRate(
              currentIndex > 0
                ? PLAYBACK_RATES[currentIndex - 1]
                : currentIndex === -1
                  ? ([...PLAYBACK_RATES].reverse().find(rate => rate < playback.playbackRate) ?? 1)
                  : PLAYBACK_RATES[0]
            )
          } else {
            playback.setPlaybackRate(
              currentIndex >= 0 && currentIndex < PLAYBACK_RATES.length - 1
                ? PLAYBACK_RATES[currentIndex + 1]
                : currentIndex === -1
                  ? (PLAYBACK_RATES.find(rate => rate > playback.playbackRate) ?? 1)
                  : PLAYBACK_RATES[PLAYBACK_RATES.length - 1]
            )
          }
          break
        }
        case ',':
        case '.': {
          // Frame step only while paused, like YouTube.
          const el = videoRef.current
          if (!el || !el.paused) break
          e.preventDefault()
          showControls()
          const step = 1 / 30
          playback.seek(Math.max(0, el.currentTime + (e.key === '.' ? step : -step)))
          break
        }
        case 'c':
        case 'C':
          if (validatedTracks.length === 0) break
          e.preventDefault()
          toggleCaptions()
          break
        case 'f':
        case 'F':
          e.preventDefault()
          void toggleFullscreen()
          break
        case 'p':
        case 'P':
          e.preventDefault()
          void togglePip()
          break
        case 't':
        case 'T':
          e.preventDefault()
          if (desktopPlayerControls) {
            desktopPlayerControls.toggleInspector()
          } else {
            onToggleCinemaMode?.()
          }
          break
        case 'd':
        case 'D':
          e.preventDefault()
          setShowDebug(visible => !visible)
          break
        case 'Escape':
          if (showDebug) {
            e.preventDefault()
            setShowDebug(false)
          }
          break
        default: {
          const digit = parseInt(e.key, 10)
          if (!isNaN(digit) && e.key >= '0' && e.key <= '9' && playback.duration > 0) {
            e.preventDefault()
            showControls()
            playback.seek((digit / 10) * playback.duration)
          }
          break
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    playback,
    addSeek,
    showControls,
    toggleFullscreen,
    togglePip,
    toggleCaptions,
    desktopPlayerControls,
    onToggleCinemaMode,
    onPreviousTrack,
    onNextTrack,
    sortedChapters,
    validatedTracks.length,
    showDebug,
    videoRef,
  ])

  const handleTogglePlay = useCallback(() => {
    userInitiatedRef.current = true
    if (playback.isPlaying) {
      playback.pause()
    } else {
      void playback.play()
    }
  }, [playback])

  // Memoized play/pause handlers for ControlBar
  const handlePlay = useCallback(() => {
    userInitiatedRef.current = true
    void playback.play()
  }, [playback])

  const handlePause = useCallback(() => {
    userInitiatedRef.current = true
    playback.pause()
  }, [playback])

  // Mouse move handler for showing controls
  // Skip on mobile - touch interactions are handled by TouchOverlay
  // This prevents iOS from keeping the home indicator visible during fullscreen
  const handleMouseMove = useCallback(() => {
    if (isMobile) return
    showControls()
  }, [showControls, isMobile])

  // Resolve Blossom mirrors first, then let the cascade proxy the selected poster
  // (preset route for Blossom-hash media, legacy insecure route otherwise), with an
  // automatic fallback to the raw URL if the proxied poster fails to load.
  const posterUrls = useMemo(() => (poster ? [poster] : []), [poster])
  const { ladder: posterUrlLadder } = useMediaUrls({
    urls: posterUrls,
    mediaType: 'image',
    sha256: posterHash,
    enabled: !!poster,
  })
  const posterSource = posterUrlLadder.currentUrl
  const posterCascade = useImageCascadeChain([posterSource, ...(posterFallbacks ?? [])], {
    preset: posterPreset,
    authorPubkey,
  })
  const posterUrl = posterCascade.src
  const posterExhausted = posterCascade.exhausted
  const handlePosterLoad = posterCascade.onLoad
  const handlePosterError = posterCascade.onError

  // Media Session API - lock screen / Control Center controls + background audio
  useMediaSession({
    title,
    artist: authorName,
    artwork: posterUrl ?? undefined,
    isPlaying: playback.isPlaying,
    currentTime: playback.currentTime,
    duration: playback.duration,
    playbackRate: playback.playbackRate,
    play: playback.play,
    pause: playback.pause,
    seek: playback.seek,
    onPreviousTrack,
    onNextTrack,
  })

  // Generate blurhash placeholder for poster LQIP (Low Quality Image Placeholder)
  const blurhashPlaceholder = useMemo(() => blurHashToDataURL(posterHash), [posterHash])

  // Content warning: blur the poster until the user starts this video. Keyed by
  // eventId because playlist mode reuses one player across videos.
  const { t } = useTranslation()
  const [revealedEventId, setRevealedEventId] = useState<string>()
  const showContentWarning = !!contentWarning && revealedEventId !== (eventId ?? '')
  useEffect(() => {
    // Playback started another way (keyboard, media keys): drop the overlay.
    if (playback.isPlaying) setRevealedEventId(eventId ?? '')
  }, [playback.isPlaying, eventId])
  const handleRevealAndPlay = useCallback(() => {
    setRevealedEventId(eventId ?? '')
    handlePlay()
  }, [eventId, handlePlay])

  // Track poster loading state
  const [posterLoaded, setPosterLoaded] = useState(false)

  // Preload poster image and track when it's loaded
  useEffect(() => {
    if (!posterUrl) {
      // Use microtask to avoid synchronous setState in effect
      queueMicrotask(() => setPosterLoaded(false))
      return
    }

    // Reset state when URL changes (use microtask to avoid synchronous setState)
    queueMicrotask(() => setPosterLoaded(false))

    const img = new Image()
    img.onload = () => {
      setPosterLoaded(true)
      handlePosterLoad()
    }
    img.onerror = () => {
      // Keep the blurhash visible while a fallback attempt is still pending; only hide
      // it once the cascade has truly run out of candidates.
      if (posterExhausted) setPosterLoaded(true)
      handlePosterError()
    }
    img.src = posterUrl

    // Cleanup when poster URL changes
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [posterUrl, posterExhausted, handlePosterLoad, handlePosterError])

  const hasCaptions = validatedTracks.length > 0
  const showPipButton = isPipSupported && !isAudioOnly
  const controlsVisibleForRender = isAudioOnly ? true : controlsVisible

  return (
    <div
      ref={containerRef}
      style={
        rotationFullscreen
          ? {
              ...style,
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100dvh',
              maxWidth: 'none',
              maxHeight: 'none',
              zIndex: 2147483647,
            }
          : style
      }
      className={`relative bg-black overflow-hidden ${className || ''} ${
        !controlsVisibleForRender && playback.isPlaying ? 'cursor-none' : ''
      } ${effectiveCinemaMode && !isFullscreen ? 'flex items-center justify-center' : ''}`}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => {}}
    >
      {/* Blurhash placeholder shown while poster loads */}
      {blurhashPlaceholder && !posterLoaded && (
        <img
          src={blurhashPlaceholder}
          alt=""
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover ${effectiveCinemaMode && !isFullscreen ? 'max-h-[80dvh]' : ''}`}
        />
      )}

      {isAudioOnly ? (
        <>
          {posterUrl && (
            <button
              type="button"
              className="absolute inset-0 h-full w-full cursor-pointer border-0 bg-black p-0"
              onClick={handleTogglePlay}
              aria-label={playback.isPlaying ? t('player.pauseAudio') : t('player.playAudio')}
            >
              <img src={posterUrl} alt="" className="h-full w-full object-contain" />
            </button>
          )}
          {!posterUrl && (
            <button
              type="button"
              className="absolute inset-0 h-full w-full cursor-pointer border-0 bg-black p-0"
              onClick={handleTogglePlay}
              aria-label={playback.isPlaying ? t('player.pauseAudio') : t('player.playAudio')}
            >
              <img src={audioFallback} alt="" className="h-full w-full object-contain" />
            </button>
          )}
          <audio
            ref={setMediaElementRef}
            loop={loopEnabled}
            autoPlay={autoPlay && !contentWarning}
            muted={muted}
            playsInline
            className="absolute h-px w-px opacity-0 pointer-events-none"
            onError={handleVideoError}
          >
            {validatedTracks.map(track => (
              <track
                key={track.lang}
                kind="captions"
                srcLang={track.lang}
                src={track.validatedUrl}
              />
            ))}
          </audio>
        </>
      ) : (
        <video
          ref={setMediaElementRef}
          poster={posterUrl ?? undefined}
          loop={loopEnabled}
          autoPlay={autoPlay && !contentWarning}
          muted={muted}
          playsInline
          className={`w-full object-contain ${effectiveCinemaMode && !isFullscreen ? 'max-h-[80dvh]' : 'h-full'}`}
          onError={handleVideoError}
          onClick={handleTogglePlay}
        >
          {validatedTracks.map(track => (
            <track key={track.lang} kind="captions" srcLang={track.lang} src={track.validatedUrl} />
          ))}
        </video>
      )}

      {/* Loading spinner */}
      <LoadingSpinner isVisible={showBufferingSpinner && !casting.castingThis} />

      {casting.castingThis && (
        <CastingOverlay
          deviceName={casting.googleCast.state.deviceName}
          buffering={casting.googleCast.state.playback === 'buffering'}
          poster={posterUrl}
        />
      )}
      {casting.error && <CastErrorNotice error={casting.error} />}

      {/* Bullet comments (danmaku) - disabled for now
      <BulletComments
        isPlaying={playerState.isPlaying}
        currentTime={playerState.currentTime}
        videoDuration={playerState.duration}
      />
      */}

      {/* Play/Pause overlay */}
      <PlayPauseOverlay videoRef={videoRef} userInitiatedRef={userInitiatedRef} />

      {showDebug && (
        <PlayerDebugOverlay
          video={videoRef.current}
          engine={engine}
          bufferedPercentage={playback.bufferedPercentage}
          sourceUrl={videoUrl}
          sourceCount={urls.length}
          eventId={eventId}
          onClose={() => setShowDebug(false)}
        />
      )}

      {/* Touch overlay for mobile */}
      {isMobile && (
        <TouchOverlay
          onSeekBackward={handleSeekBackward}
          onSeekForward={handleSeekForward}
          onTogglePlay={handleTogglePlay}
          onShowControls={showControls}
        />
      )}

      {/* Control bar */}
      {controls && (
        <ControlBar
          isVisible={controlsVisibleForRender}
          isPlaying={playback.isPlaying}
          currentTime={playback.currentTime}
          isLive={isLive}
          duration={playback.duration}
          bufferedPercentage={playback.bufferedPercentage}
          onPlay={handlePlay}
          onPause={handlePause}
          onSeek={playback.seek}
          onSeekingChange={handleSeekingChange}
          seekIndicator={{ delta: accumulatedTime, active: isAccumulating }}
          volume={playback.volume}
          isMuted={playback.isMuted}
          onVolumeChange={playback.setVolume}
          onToggleMute={playback.toggleMute}
          playbackRate={playback.playbackRate}
          onPlaybackRateChange={playback.setPlaybackRate}
          qualityOptions={engine.qualityOptions}
          selectedQuality={engine.selectedQuality}
          activeQualityLabel={engine.activeQualityLabel}
          onSelectQuality={engine.selectQuality}
          hasCaptions={hasCaptions}
          captionsEnabled={captionsEnabled}
          onToggleCaptions={toggleCaptions}
          textTracks={validatedTracks}
          selectedSubtitleLang={selectedSubtitleLang}
          onSubtitleChange={handleSubtitleChange}
          isPipSupported={showPipButton}
          onTogglePip={togglePip}
          cinemaMode={desktopPlayerControls ? false : effectiveCinemaMode}
          onToggleCinemaMode={desktopPlayerControls || isAudioOnly ? undefined : onToggleCinemaMode}
          isSidebarOpen={desktopPlayerControls?.isInspectorOpen}
          onToggleSidebar={desktopPlayerControls?.toggleInspector}
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggleFullscreen}
          eventId={eventId}
          authorPubkey={authorPubkey}
          chapters={chapters}
          showTimelineMarkers={showTimelineMarkers}
          loopEnabled={loopEnabled}
          onToggleLoop={toggleLoop}
        >
          <CastButtons airPlay={casting.airPlay} googleCast={casting.googleCast} />
        </ControlBar>
      )}

      {showContentWarning && (
        <button
          type="button"
          onClick={handleRevealAndPlay}
          className="absolute inset-0 z-20 flex cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden border-0 bg-black p-4 text-center text-white"
        >
          {(posterUrl || blurhashPlaceholder) && (
            <img
              src={posterUrl || blurhashPlaceholder}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
            />
          )}
          <span className="relative text-2xl font-bold drop-shadow-lg">
            {t('contentSafety.warning.title')}
          </span>
          <span className="relative text-base font-semibold drop-shadow-lg">{contentWarning}</span>
          <span className="relative mt-2 inline-flex items-center gap-2 rounded-full bg-white/20 px-4 py-2 text-sm font-semibold backdrop-blur">
            <Play className="h-4 w-4" aria-hidden="true" />
            {t('contentSafety.warning.play')}
          </span>
        </button>
      )}
    </div>
  )
})
