/**
 * Shorts Video Page
 *
 * Main page for viewing short-form videos with controlled vertical navigation.
 * Playback is handled by one persistent <video> element whose src changes as the
 * active short changes, preserving browser media state across videos.
 *
 * Gestures: swipe or wheel to change shorts, tap to pause (or unmute after a forced-muted
 * autoplay), double tap to upvote, hold for 2× speed. While a finger drags, the deck moves
 * through the `--drag` CSS variable only; React renders again when the swipe settles.
 */

import { useParams, useNavigate } from 'react-router-dom'
import { useEventStore, use$ } from 'applesauce-react/hooks'
import { of } from 'rxjs'
import { switchMap, catchError, map } from 'rxjs/operators'
import { useEffect, useMemo, useRef, useCallback, startTransition, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, Heart, Play, Volume2, VolumeX } from 'lucide-react'
import { processEvent } from '@nostube/core/video-event'
import { getVideoPlayback } from '@nostube/core/content-safety'
import { ContentSafetyGate } from '@/components/ContentSafetyGate'
import { getAppHeight } from '@/lib/app-height'
import { buildVideoPath, formatVideoTitle } from '@/utils/video-utils'
import { decodeVideoEventIdentifier } from '@nostube/core/nip19'
import { Skeleton } from '@nostube/widgets/components/skeleton'
import {
  useAppContext,
  useReadRelays,
  useVideoHistory,
  useVideoViewTracking,
  useIsPortrait,
} from '@/hooks'
import { useTrustFilter } from '@/hooks/useTrustFilter'
import { useSelectedPreset } from '@/hooks/useSelectedPreset'
import { useVideoPageRelays } from '@/hooks/useContextRelays'
import { createEventLoader, createAddressLoader } from 'applesauce-loaders/loaders'
import { getKindsForType } from '@nostube/core/video-types'
import { Header } from '@/components/Header'
import { PlayPauseOverlay } from '@nostube/widgets/components/PlayPauseOverlay'
import { LoadingSpinner } from '@nostube/widgets/player'
import { useMediaUrls } from '@nostube/widgets/hooks/useMediaUrls'
import { useTimeline } from '@nostube/widgets/hooks/useTimeline'
import { useVideoPrefetch, getPrefetchedVideoBlob } from '@/hooks/useVideoPrefetch'
import { useShortsFeedStore } from '@/stores/shortsFeedStore'
import { appTitle, pageTitle } from '@nostube/core/instance-config'
import { ShortVideoItem } from './ShortVideoItem'
import { ShortVideoOverlay } from './ShortVideoOverlay'
import { ShortProgressBar } from './ShortProgressBar'
import { dimensionsToAspectRatio, maxWidthForAspectRatio } from './short-layout'

type DeckPhase = 'idle' | 'settling'

interface DragState {
  pointerId: number
  startY: number
  currentY: number
  startedAt: number
  longPressTimer: number
  /** Held long enough: playing at 2×, the gesture neither swipes nor taps. */
  longPress: boolean
}

interface HeartBurst {
  id: number
  x: number
  y: number
}

const SWIPE_DISTANCE_THRESHOLD_PX = 80
const SWIPE_VELOCITY_THRESHOLD_PX_PER_MS = 0.45
const TAP_SLOP_PX = 10
const DOUBLE_TAP_MS = 260
const LONG_PRESS_MS = 450
const HEART_MS = 900
const SETTLE_TRANSITION_MS = 260
const SETTLE_EASING = 'cubic-bezier(0.25, 0.8, 0.5, 1)'
const WHEEL_NAVIGATION_COOLDOWN_MS = 420
const KEYBOARD_SEEK_SECONDS = 5
/** Load the next feed page when the viewer is this close to the end of the deck. */
const LOAD_MORE_THRESHOLD = 5
/** Full screen down to the bottom edge, also in the iOS PWA (see lib/app-height.ts). */
const FULL_SCREEN_STYLE: React.CSSProperties = { height: 'var(--app-height, 100dvh)' }
const INTERACTIVE = 'button,a,[role="button"],input,textarea,[data-no-drag]'
/** Below the transparent header (h-14). */
const BELOW_HEADER = 'calc(3.5rem + env(safe-area-inset-top, 0px) + 0.5rem)'

export function ShortsVideoPage() {
  const { config, pool } = useAppContext()
  const { t } = useTranslation()
  const { presetContent } = useSelectedPreset()
  const { nevent } = useParams<{ nevent: string }>()
  const navigate = useNavigate()
  const eventStore = useEventStore()
  const { addToHistory } = useVideoHistory()

  const {
    videos: allVideos,
    currentIndex: currentVideoIndex,
    extend,
    setVideos,
    setCurrentIndex,
    appendVideos,
  } = useShortsFeedStore()

  const deckRef = useRef<HTMLDivElement>(null)
  const singletonVideoRef = useRef<HTMLVideoElement | null>(null)
  const [activeVideoElement, setActiveVideoElement] = useState<HTMLVideoElement | null>(null)
  const userInitiatedPlayPauseRef = useRef(false)
  const userMutedPreferenceRef = useRef<boolean | null>(null)
  const userPausedRef = useRef(false)
  const initializedVideoElementRef = useRef(false)
  const sourceSwitchIdRef = useRef(0)
  const objectUrlRef = useRef<string | null>(null)
  const dragStateRef = useRef<DragState | null>(null)
  const lastTapAtRef = useRef(0)
  const tapTimerRef = useRef<number | undefined>(undefined)
  const heartIdRef = useRef(0)
  const wheelCooldownTimeoutRef = useRef<number | undefined>(undefined)
  const [deckPhase, setDeckPhase] = useState<DeckPhase>('idle')
  const [settleOffset, setSettleOffset] = useState(0)
  const [settlingTargetIndex, setSettlingTargetIndex] = useState<number | null>(null)
  const [naturalAspectRatio, setNaturalAspectRatio] = useState<number | null>(null)
  const [isVideoReady, setIsVideoReady] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [showBufferingSpinner, setShowBufferingSpinner] = useState(false)
  const [isMuted, setIsMuted] = useState(true)
  /** The browser refused audible autoplay, so the short plays muted until the viewer taps. */
  const [autoMuted, setAutoMuted] = useState(false)
  const [speedBoost, setSpeedBoost] = useState(false)
  const [hearts, setHearts] = useState<HeartBurst[]>([])
  /** Per video id: how many double taps asked to upvote it. */
  const [likeRequests, setLikeRequests] = useState<Record<string, number>>({})
  // A warning-mode short only plays after the viewer revealed it (see getVideoPlayback).
  const [revealedVideoId, setRevealedVideoId] = useState<string | null>(null)

  const readRelays = useReadRelays()

  // Decode video identifier (supports both nevent and naddr)
  const videoIdentifier = useMemo(() => {
    if (!nevent) return null
    return decodeVideoEventIdentifier(nevent)
  }, [nevent])

  // Same relay set as VideoPage: naddr/nevent hints + author outbox + user read + presets.
  const loadRelays = useVideoPageRelays({
    neventRelays: videoIdentifier?.data?.relays,
    authorPubkey:
      videoIdentifier?.type === 'address'
        ? videoIdentifier.data?.pubkey
        : (videoIdentifier?.data as { author?: string } | undefined)?.author,
  })
  const eventLoader = useMemo(
    () => createEventLoader(pool, { eventStore, extraRelays: loadRelays }),
    [pool, eventStore, loadRelays]
  )
  const addressLoader = useMemo(
    () => createAddressLoader(pool, { eventStore, extraRelays: loadRelays }),
    [pool, eventStore, loadRelays]
  )

  // Use EventStore to get the initial video event
  const videoObservable = useMemo(() => {
    if (!videoIdentifier) return of(undefined)

    if (videoIdentifier.type === 'event') {
      const eventPointer = videoIdentifier.data
      return eventStore.event(eventPointer.id).pipe(
        switchMap(event => (event ? of(event) : eventLoader(eventPointer))),
        catchError(() => eventLoader(eventPointer)),
        map(event => event ?? undefined) // Normalize null to undefined
      )
    } else if (videoIdentifier.type === 'address') {
      const addressPointer = videoIdentifier.data
      if (!addressPointer) return of(undefined)

      return eventStore
        .replaceable(addressPointer.kind, addressPointer.pubkey, addressPointer.identifier)
        .pipe(
          switchMap(event => (event ? of(event) : addressLoader(addressPointer))),
          catchError(() => addressLoader(addressPointer)),
          map(event => event ?? undefined) // Normalize null to undefined
        )
    }

    return of(undefined)
  }, [eventStore, eventLoader, addressLoader, videoIdentifier])

  const initialVideoEvent = use$(() => videoObservable, [videoObservable])

  const initialVideo = useMemo(() => {
    if (!nevent || !initialVideoEvent) return null
    const hintRelays = videoIdentifier?.data?.relays ?? []
    return processEvent(
      initialVideoEvent,
      hintRelays,
      config.blossomServers,
      presetContent.nsfwPubkeys
    )
  }, [nevent, initialVideoEvent, videoIdentifier, config.blossomServers, presetContent.nsfwPubkeys])

  /** The short the page last put into the URL itself (swipes); that URL change selects nothing. */
  const selfNavigatedRef = useRef<string | null>(null)

  // Select the short in the URL: in the deck if it is there (back navigation, a card click),
  // otherwise (a link, a stale deck from an earlier visit) this short first, then the feed.
  useEffect(() => {
    if (!initialVideo || nevent === selfNavigatedRef.current) return
    const { videos, currentIndex } = useShortsFeedStore.getState()
    const index = videos.findIndex(v => v.id === initialVideo.id)
    if (index === -1) setVideos([initialVideo], 0, {})
    else if (index !== currentIndex) setCurrentIndex(index)
  }, [initialVideo, nevent, setVideos, setCurrentIndex])

  // Continue the deck with the shorts feed (all of it, or what is older than the list the deck
  // came from). Swiping honours the same trust filter as the grid.
  const feedFilter = useMemo(
    () => ({
      kinds: getKindsForType('shorts'),
      limit: 50,
      ...(extend?.until !== undefined ? { until: extend.until } : {}),
    }),
    [extend?.until]
  )
  const feed = useTimeline(feedFilter, { relays: readRelays, enabled: extend !== null })
  const feedShorts = useMemo(
    () =>
      extend === null
        ? null
        : feed.videos.filter(
            v =>
              v.type === 'shorts' &&
              getVideoPlayback(v.contentWarning, config.nsfwFilter) !== 'hidden'
          ),
    [extend, feed.videos, config.nsfwFilter]
  )
  const { filteredVideos: trustedFeedShorts } = useTrustFilter(feedShorts)
  useEffect(() => {
    if (trustedFeedShorts?.length) appendVideos(trustedFeedShorts)
  }, [trustedFeedShorts, appendVideos])

  const { loadMore, exhausted: feedExhausted, subscriptionActive: feedLoading } = feed
  useEffect(() => {
    if (extend === null || feedExhausted || feedLoading) return
    if (currentVideoIndex >= allVideos.length - LOAD_MORE_THRESHOLD) loadMore()
  }, [extend, feedExhausted, feedLoading, currentVideoIndex, allVideos.length, loadMore])

  // Reset timers when the component unmounts
  useEffect(() => {
    return () => {
      window.clearTimeout(wheelCooldownTimeoutRef.current)
      window.clearTimeout(tapTimerRef.current)
    }
  }, [])

  // Track video in history when loaded (using ref to avoid dependency on addToHistory)
  const addToHistoryRef = useRef(addToHistory)
  useEffect(() => {
    addToHistoryRef.current = addToHistory
  })
  useEffect(() => {
    if (initialVideoEvent) {
      addToHistoryRef.current(initialVideoEvent, videoIdentifier?.data?.relays)
    }
  }, [initialVideoEvent, videoIdentifier])

  const currentVideo = allVideos[currentVideoIndex]
  const isPlaybackBlocked = (video: (typeof allVideos)[number] | null | undefined) => {
    if (!video) return false
    const playback = getVideoPlayback(video.contentWarning, config.nsfwFilter)
    return playback === 'hidden' || (playback === 'warn' && revealedVideoId !== video.id)
  }
  const currentPlayback = currentVideo
    ? getVideoPlayback(currentVideo.contentWarning, config.nsfwFilter)
    : 'play'
  const currentBlocked = isPlaybackBlocked(currentVideo)
  const playbackVideo = allVideos[settlingTargetIndex ?? currentVideoIndex]
  const playbackBlocked = isPlaybackBlocked(playbackVideo)
  const preparingNextVideo =
    settlingTargetIndex !== null && settlingTargetIndex !== currentVideoIndex
  const isLoadingInitialEvent = !initialVideo && initialVideoEvent === undefined

  // Memoize proxyConfig to prevent infinite loops
  const proxyConfig = useMemo(() => ({ enabled: true }), [])

  const { ladder: videoUrlLadder } = useMediaUrls({
    urls: playbackVideo?.urls ?? [],
    mediaType: 'video',
    sha256: playbackVideo?.x,
    kind: playbackVideo?.kind,
    authorPubkey: playbackVideo?.pubkey,
    proxyConfig,
    enabled: !!playbackVideo && !playbackBlocked,
  })
  const videoUrl = videoUrlLadder.currentUrl
  const hasMoreVideoUrls = videoUrlLadder.hasMore
  const moveToNextVideo = videoUrlLadder.tryNext.bind(videoUrlLadder)

  // Prefetch neighbor videos into the content-addressed Blob cache so the
  // singleton can play them instantly on swipe. Forward is the dominant swipe
  // direction, so the immediate next video gets top priority, then the one
  // after it, then the previous video (for swipe-backs). The shared manager
  // limits concurrency, memory and metered connections.
  const nextVideo = allVideos[currentVideoIndex + 1] ?? null
  const nextNextVideo = allVideos[currentVideoIndex + 2] ?? null
  const previousVideo = allVideos[currentVideoIndex - 1] ?? null
  useVideoPrefetch({
    video: nextVideo,
    enabled: !!nextVideo && !isPlaybackBlocked(nextVideo),
    priority: 1,
  })
  useVideoPrefetch({
    video: nextNextVideo,
    enabled: !!nextNextVideo && !isPlaybackBlocked(nextNextVideo),
    priority: 2,
  })
  useVideoPrefetch({
    video: previousVideo,
    enabled: !!previousVideo && !isPlaybackBlocked(previousVideo),
    priority: 3,
  })

  useVideoViewTracking({
    video: currentVideo,
    mediaElement: activeVideoElement,
    active: !!currentVideo && !!activeVideoElement,
    source: 'shorts',
  })

  const currentAspectRatio = dimensionsToAspectRatio(currentVideo?.dimensions) ?? naturalAspectRatio
  const videoMaxWidth = maxWidthForAspectRatio(currentAspectRatio)

  // Overscan (object-cover, no maxWidth) only when the video is portrait AND the device
  // viewport is also portrait — phones held upright. Desktop and landscape phones letterbox.
  const isPortraitViewport = useIsPortrait()
  const isPortraitVideo = currentAspectRatio !== null && currentAspectRatio < 1.0
  const useOverscan = isPortraitVideo && isPortraitViewport

  const handleVideoRef = useCallback((node: HTMLVideoElement | null) => {
    singletonVideoRef.current = node
    setActiveVideoElement(node)

    if (!node || initializedVideoElementRef.current) return

    // Start with sound; playCurrentSource falls back to muted where the browser's autoplay
    // policy blocks audible playback (no user interaction yet, iOS/Safari). No explicit
    // mute preference until the user toggles it.
    node.muted = false
    userMutedPreferenceRef.current = null
    initializedVideoElementRef.current = true
    setIsMuted(false)
  }, [])

  // Revoke any outstanding prefetch object URL when the component unmounts.
  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [])
  useEffect(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement) return

    const syncMutedState = () => {
      setIsMuted(videoElement.muted)
      if (!videoElement.muted) setAutoMuted(false)
    }
    videoElement.addEventListener('volumechange', syncMutedState)
    syncMutedState()

    return () => videoElement.removeEventListener('volumechange', syncMutedState)
  }, [activeVideoElement])

  useEffect(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement || !playbackVideo) return

    // Flagged short not (yet) allowed: keep the singleton empty so nothing loads or plays.
    if (playbackBlocked) {
      videoElement.pause()
      videoElement.removeAttribute('src')
      videoElement.dataset.videoId = ''
      videoElement.dataset.sourceUrl = ''
      videoElement.load()
      setIsVideoReady(false)
      setIsBuffering(false)
      return
    }
    if (!videoUrl) return

    const playCurrentSource = () => {
      if (userPausedRef.current || preparingNextVideo) return

      const playPromise = videoElement.play()
      if (playPromise !== undefined) {
        playPromise.catch(error => {
          if (videoElement.dataset.videoId !== playbackVideo.id) return
          // Sound not allowed yet: keep playing, muted, instead of not playing at all.
          if (error?.name === 'NotAllowedError' && !videoElement.muted) {
            videoElement.muted = true
            setAutoMuted(true)
            videoElement.play().catch(mutedError => {
              console.error(
                'Error playing muted short video:',
                playbackVideo.id.substring(0, 8),
                mutedError
              )
            })
            return
          }
          console.error(
            'Error playing singleton short video:',
            playbackVideo.id.substring(0, 8),
            error
          )
        })
      }
    }

    // Compare against the canonical remote URL we recorded for this element,
    // not videoElement.src directly — the assigned src may be a local object
    // URL (from a prefetched Blob) rather than videoUrl itself.
    const sourceChanged =
      videoElement.dataset.videoId !== playbackVideo.id ||
      videoElement.dataset.sourceUrl !== videoUrl
    if (!sourceChanged) {
      playCurrentSource()
      return
    }

    const switchId = sourceSwitchIdRef.current + 1
    sourceSwitchIdRef.current = switchId
    setIsVideoReady(false)
    setIsBuffering(true)

    // Try sound on every new short unless the user explicitly muted (or the browser already
    // refused sound once); a browser that still blocks it falls back to muted in playCurrentSource.
    const mutedPreference = userMutedPreferenceRef.current ?? videoElement.muted
    // Stop and hide the outgoing video immediately so a slow-loading next
    // video never appears to keep looping the previous one.
    videoElement.pause()
    videoElement.removeAttribute('src')
    videoElement.dataset.videoId = ''
    videoElement.dataset.sourceUrl = ''
    videoElement.load()

    const rafId = window.requestAnimationFrame(() => {
      if (sourceSwitchIdRef.current !== switchId) return

      // Prefer a fully prefetched Blob (see useVideoPrefetch): playing it via
      // an object URL is a real local source, so playback starts instantly
      // with no buffering. Looked up by content hash first so a Blob
      // prefetched from a different mirror still matches.
      const prefetchedBlob = getPrefetchedVideoBlob({ sha256: playbackVideo.x, url: videoUrl })
      const previousObjectUrl = objectUrlRef.current
      objectUrlRef.current = null

      videoElement.dataset.videoId = playbackVideo.id
      videoElement.dataset.sourceUrl = videoUrl
      if (prefetchedBlob) {
        const objectUrl = URL.createObjectURL(prefetchedBlob)
        objectUrlRef.current = objectUrl
        videoElement.src = objectUrl
      } else {
        videoElement.src = videoUrl
      }
      videoElement.currentTime = 0
      videoElement.muted = mutedPreference
      videoElement.load()
      userPausedRef.current = false
      playCurrentSource()

      if (previousObjectUrl) {
        URL.revokeObjectURL(previousObjectUrl)
      }
    })

    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [playbackVideo, videoUrl, playbackBlocked, preparingNextVideo])

  const handleVideoError = useCallback(() => {
    if (hasMoreVideoUrls) {
      moveToNextVideo()
    } else if (playbackVideo) {
      console.error('All video URLs failed for:', playbackVideo.id)
    }
  }, [playbackVideo, hasMoreVideoUrls, moveToNextVideo])

  const handleVideoLoadedMetadata = useCallback(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement || !videoElement.videoWidth || !videoElement.videoHeight) return

    setNaturalAspectRatio(videoElement.videoWidth / videoElement.videoHeight)
  }, [])

  const handleVideoLoadedData = useCallback(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement || !currentVideo || videoElement.dataset.videoId !== currentVideo.id) return

    const switchId = sourceSwitchIdRef.current
    const revealVideo = () => {
      if (sourceSwitchIdRef.current !== switchId) return
      if (videoElement.dataset.videoId !== currentVideo.id) return
      setIsVideoReady(true)
      setIsBuffering(false)
    }

    if (typeof videoElement.requestVideoFrameCallback === 'function') {
      const fallbackTimeout = window.setTimeout(revealVideo, 120)
      videoElement.requestVideoFrameCallback(() => {
        window.clearTimeout(fallbackTimeout)
        revealVideo()
      })
    } else {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(revealVideo)
      })
    }
  }, [currentVideo])

  useEffect(() => {
    const videoElement = singletonVideoRef.current
    if (!preparingNextVideo && videoElement && videoElement.readyState >= 2) {
      handleVideoLoadedData()
    }
  }, [preparingNextVideo, handleVideoLoadedData])

  // Mid-playback rebuffering (e.g. the current video stalls on a slow
  // connection): show the same loading feedback as an initial swap.
  const handleVideoWaiting = useCallback(() => {
    setIsBuffering(true)
  }, [])

  // Debounce the spinner so brief/instant loads never flash it.
  useEffect(() => {
    if (!isBuffering) {
      setShowBufferingSpinner(false)
      return
    }

    const timeoutId = window.setTimeout(() => setShowBufferingSpinner(true), 500)
    return () => window.clearTimeout(timeoutId)
  }, [isBuffering])

  const playVideo = useCallback((videoElement: HTMLVideoElement) => {
    userPausedRef.current = false
    videoElement.play()?.catch(error => {
      console.error('Error playing singleton short video:', error)
    })
  }, [])

  /** Tap on the video: unmute a short the browser forced to mute, otherwise play/pause. */
  const handleVideoClick = useCallback(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement) return

    userInitiatedPlayPauseRef.current = true

    if (videoElement.muted && userMutedPreferenceRef.current !== true) {
      videoElement.muted = false
      userMutedPreferenceRef.current = false
      playVideo(videoElement)
      return
    }

    if (videoElement.paused) {
      playVideo(videoElement)
    } else {
      userPausedRef.current = true
      videoElement.pause()
    }
  }, [playVideo])

  const handleToggleMute = useCallback(() => {
    const videoElement = singletonVideoRef.current
    if (!videoElement) return

    const nextMuted = !videoElement.muted
    videoElement.muted = nextMuted
    userMutedPreferenceRef.current = nextMuted
    setIsMuted(nextMuted)

    if (!nextMuted) playVideo(videoElement)
  }, [playVideo])

  const setDragOffset = (px: number) => {
    deckRef.current?.style.setProperty('--drag', `${px}px`)
  }

  const finishSettling = useCallback(
    (event: React.TransitionEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || event.propertyName !== 'transform') return
      if (settlingTargetIndex !== null) {
        setIsVideoReady(false)
        setCurrentIndex(settlingTargetIndex)
      }

      setSettlingTargetIndex(null)
      setDeckPhase('idle')
    },
    [setCurrentIndex, settlingTargetIndex]
  )

  /** Animate the deck to a neighbouring short, or back into place (`null`). */
  const settleTo = useCallback(
    (targetIndex: number | null) => {
      setSettlingTargetIndex(targetIndex)
      setSettleOffset(
        targetIndex === null
          ? 0
          : targetIndex > currentVideoIndex
            ? -getAppHeight()
            : getAppHeight()
      )
      setDeckPhase('settling')
    },
    [currentVideoIndex]
  )

  const goToIndex = useCallback(
    (nextIndex: number) => {
      if (deckPhase !== 'idle' || nextIndex < 0 || nextIndex >= allVideos.length) return
      settleTo(nextIndex)
    },
    [allVideos.length, deckPhase, settleTo]
  )

  const likeCurrentVideo = (clientX: number, clientY: number) => {
    if (!currentVideo || currentBlocked) return
    const id = currentVideo.id
    setLikeRequests(previous => ({ ...previous, [id]: (previous[id] ?? 0) + 1 }))

    const rect = deckRef.current?.getBoundingClientRect()
    const heart = {
      id: ++heartIdRef.current,
      x: clientX - (rect?.left ?? 0),
      y: clientY - (rect?.top ?? 0),
    }
    setHearts(previous => [...previous, heart])
    window.setTimeout(() => {
      setHearts(previous => previous.filter(h => h.id !== heart.id))
    }, HEART_MS)
  }

  /** A second tap within DOUBLE_TAP_MS upvotes; a single tap waits that long, then toggles. */
  const handleTap = (clientX: number, clientY: number) => {
    const now = performance.now()
    if (now - lastTapAtRef.current < DOUBLE_TAP_MS) {
      window.clearTimeout(tapTimerRef.current)
      lastTapAtRef.current = 0
      likeCurrentVideo(clientX, clientY)
      return
    }
    lastTapAtRef.current = now
    tapTimerRef.current = window.setTimeout(handleVideoClick, DOUBLE_TAP_MS)
  }

  const endLongPress = () => {
    if (singletonVideoRef.current) singletonVideoRef.current.playbackRate = 1
    setSpeedBoost(false)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (deckPhase !== 'idle') return
    if ((event.target as HTMLElement).closest(INTERACTIVE)) return

    const drag: DragState = {
      pointerId: event.pointerId,
      startY: event.clientY,
      currentY: event.clientY,
      startedAt: performance.now(),
      longPress: false,
      longPressTimer: window.setTimeout(() => {
        const videoElement = singletonVideoRef.current
        if (dragStateRef.current !== drag || !videoElement || videoElement.paused) return
        drag.longPress = true
        videoElement.playbackRate = 2
        setSpeedBoost(true)
      }, LONG_PRESS_MS),
    }
    dragStateRef.current = drag
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId || drag.longPress) return

    drag.currentY = event.clientY
    const rawOffset = event.clientY - drag.startY
    if (Math.abs(rawOffset) > TAP_SLOP_PX) window.clearTimeout(drag.longPressTimer)
    const pastEnd =
      (currentVideoIndex === 0 && rawOffset > 0) ||
      (currentVideoIndex === allVideos.length - 1 && rawOffset < 0)
    setDragOffset(rawOffset * (pastEnd ? 0.25 : 1))
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    dragStateRef.current = null
    window.clearTimeout(drag.longPressTimer)
    if (drag.longPress) {
      endLongPress()
      return
    }

    const offset = drag.currentY - drag.startY
    const elapsed = Math.max(performance.now() - drag.startedAt, 1)
    const shouldCommit =
      Math.abs(offset) > SWIPE_DISTANCE_THRESHOLD_PX ||
      Math.abs(offset) / elapsed > SWIPE_VELOCITY_THRESHOLD_PX_PER_MS

    if (shouldCommit && offset < 0 && currentVideoIndex < allVideos.length - 1) {
      settleTo(currentVideoIndex + 1)
    } else if (shouldCommit && offset > 0 && currentVideoIndex > 0) {
      settleTo(currentVideoIndex - 1)
    } else if (Math.abs(offset) > TAP_SLOP_PX) {
      settleTo(null)
    } else {
      setDragOffset(0)
      handleTap(event.clientX, event.clientY)
    }
  }

  const handlePointerCancel = () => {
    const drag = dragStateRef.current
    dragStateRef.current = null
    if (!drag) return
    window.clearTimeout(drag.longPressTimer)
    if (drag.longPress) endLongPress()
    setDragOffset(0)
  }

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (deckPhase !== 'idle' || wheelCooldownTimeoutRef.current !== undefined) return
      if (Math.abs(event.deltaY) < 20) return

      goToIndex(currentVideoIndex + (event.deltaY > 0 ? 1 : -1))

      wheelCooldownTimeoutRef.current = window.setTimeout(() => {
        wheelCooldownTimeoutRef.current = undefined
      }, WHEEL_NAVIGATION_COOLDOWN_MS)
    },
    [currentVideoIndex, deckPhase, goToIndex]
  )

  // Handle keyboard navigation
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]'))
        return
      const target = event.target as HTMLElement
      if (target.closest('input, textarea, button, a, [contenteditable="true"]')) {
        return
      }
      const videoElement = singletonVideoRef.current

      if (event.code === 'Space' || event.key === ' ') {
        event.preventDefault()
        handleVideoClick()
      } else if (event.key === 'ArrowDown' || event.key === 'PageDown') {
        event.preventDefault()
        goToIndex(currentVideoIndex + 1)
      } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault()
        goToIndex(currentVideoIndex - 1)
      } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && videoElement) {
        event.preventDefault()
        const step = event.key === 'ArrowRight' ? KEYBOARD_SEEK_SECONDS : -KEYBOARD_SEEK_SECONDS
        videoElement.currentTime = Math.max(0, videoElement.currentTime + step)
      } else if (event.key === 'm') {
        handleToggleMute()
      } else if (event.key === 'Escape') {
        void navigate('/shorts')
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentVideoIndex, handleVideoClick, handleToggleMute, navigate, goToIndex])

  // Lock document scrolling while the measured media surface fills the screen.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  const shortTitle = useMemo(
    () =>
      currentVideo
        ? formatVideoTitle(currentVideo.title, { description: currentVideo.description, t })
        : '',
    [currentVideo, t]
  )

  useEffect(() => {
    document.title = shortTitle ? pageTitle(shortTitle) : appTitle()
    return () => {
      document.title = appTitle()
    }
  }, [shortTitle])

  // Update URL when video changes (debounced and non-blocking)
  // Uses startTransition to avoid blocking interactions
  useEffect(() => {
    if (!currentVideo || currentVideo.link === nevent) return

    // Debounce URL updates to avoid excessive history API calls during fast navigation
    const timeoutId = window.setTimeout(() => {
      selfNavigatedRef.current = currentVideo.link
      startTransition(() => {
        void navigate(buildVideoPath(currentVideo.link, 'shorts'), { replace: true })
      })
    }, 150)

    return () => window.clearTimeout(timeoutId)
  }, [currentVideo, nevent, navigate])

  const visibleSlideIndexes = useMemo(() => {
    const indexes = [currentVideoIndex - 1, currentVideoIndex, currentVideoIndex + 1]
    return indexes.filter(index => index >= 0 && index < allVideos.length)
  }, [allVideos.length, currentVideoIndex])

  const videoPoster = currentVideo?.images[0]
  const videoTransition =
    deckPhase === 'settling' ? `transform ${SETTLE_TRANSITION_MS}ms ${SETTLE_EASING}` : 'none'
  const slideTransform = (relativeIndex: number) =>
    `translate3d(0, calc(${relativeIndex} * var(--app-height, 100vh) + var(--drag, 0px)), 0)`

  const header = (
    <div className="fixed top-0 left-0 right-0 z-[60]">
      <Header transparent />
    </div>
  )
  // Direct link to a short that the viewer's NSFW setting hides.
  if (
    initialVideo &&
    getVideoPlayback(initialVideo.contentWarning, config.nsfwFilter) === 'hidden'
  ) {
    return (
      <>
        <Header />
        <ContentSafetyGate state="hidden" />
      </>
    )
  }

  // Waiting for the linked short, or for the effect that puts it into the deck.
  if (isLoadingInitialEvent || (initialVideo && allVideos.length === 0)) {
    return (
      <>
        {header}
        <div
          className="absolute inset-x-0 top-0 bg-black flex flex-col items-center justify-center gap-4"
          style={FULL_SCREEN_STYLE}
        >
          <Skeleton className="w-full h-full max-w-md aspect-9/16" />
        </div>
      </>
    )
  }

  if (!currentVideo) {
    return (
      <>
        {header}
        <div
          className="absolute inset-x-0 top-0 bg-black flex items-center justify-center px-6 text-white"
          style={FULL_SCREEN_STYLE}
        >
          <div className="text-center">
            <div className="text-xl mb-2">{t('video.notFound')}</div>
            <div className="text-white/70 text-sm">{t('video.notFoundDescription')}</div>
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      {header}
      {/* WebKit clips fixed layers to the short standalone viewport despite their measured
          height. An absolute media surface paints to --app-height, including the safe areas. */}
      <div
        ref={deckRef}
        className="absolute inset-x-0 top-0 z-50 bg-black overflow-hidden touch-none select-none"
        style={{
          ...FULL_SCREEN_STYLE,
          ...(deckPhase === 'settling'
            ? ({ '--drag': `${settleOffset}px` } as React.CSSProperties)
            : {}),
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onWheel={handleWheel}
        onContextMenu={event => event.preventDefault()}
      >
        {visibleSlideIndexes.map(index => {
          const video = allVideos[index]
          const isCurrentSlide = index === currentVideoIndex

          return (
            <div
              key={video.id}
              className="absolute inset-0"
              style={{
                transform: slideTransform(index - currentVideoIndex),
                transition: videoTransition,
              }}
              onTransitionEnd={isCurrentSlide ? finishSettling : undefined}
            >
              <ShortVideoItem
                video={video}
                isActive={isCurrentSlide}
                blocked={isPlaybackBlocked(video)}
              />
            </div>
          )
        })}

        <div
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          style={{ transform: slideTransform(0), transition: videoTransition }}
        >
          <div
            className="relative w-full h-full pointer-events-auto"
            style={useOverscan ? undefined : { maxWidth: videoMaxWidth }}
          >
            <video
              ref={handleVideoRef}
              className={`w-full h-full cursor-pointer ${useOverscan ? 'object-cover' : 'object-contain'} ${isVideoReady && !preparingNextVideo ? 'opacity-100' : 'opacity-0'}`}
              loop
              playsInline
              poster={currentBlocked ? undefined : videoPoster}
              preload="auto"
              style={{ transition: isVideoReady ? 'opacity 100ms ease-out' : 'none' }}
              onError={handleVideoError}
              onLoadedMetadata={handleVideoLoadedMetadata}
              onLoadedData={handleVideoLoadedData}
              onCanPlay={handleVideoLoadedData}
              onPlaying={handleVideoLoadedData}
              onWaiting={handleVideoWaiting}
            />
            <LoadingSpinner isVisible={showBufferingSpinner} />
            <PlayPauseOverlay
              videoRef={singletonVideoRef}
              userInitiatedRef={userInitiatedPlayPauseRef}
            />
            {!currentBlocked && !preparingNextVideo && (
              <div
                className="absolute inset-x-0"
                style={{ bottom: 'env(safe-area-inset-bottom, 0px)' }}
              >
                <ShortProgressBar videoRef={singletonVideoRef} />
              </div>
            )}
          </div>
        </div>

        {currentBlocked && (
          <div
            className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 px-6 text-center text-white"
            style={{ transform: slideTransform(0), transition: videoTransition }}
          >
            <div className="flex flex-col items-center gap-3">
              <div className="text-2xl font-bold drop-shadow-lg">
                {currentPlayback === 'warn'
                  ? t('contentSafety.warning.title')
                  : t('contentSafety.hidden.title')}
              </div>
              {currentPlayback === 'warn' && (
                <>
                  <div className="text-base font-semibold drop-shadow-lg">
                    {currentVideo.contentWarning}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevealedVideoId(currentVideo.id)}
                    className="mt-2 inline-flex items-center gap-2 rounded-full bg-white/20 px-4 py-2 text-sm font-semibold backdrop-blur"
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    {t('contentSafety.warning.play')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Each slide carries its controls through the swipe, above the singleton video.
            Transparent overlay areas pass taps through. */}
        {visibleSlideIndexes.map(index => {
          const video = allVideos[index]
          if (getVideoPlayback(video.contentWarning, config.nsfwFilter) === 'hidden') return null
          return (
            <div
              key={video.id}
              className="absolute inset-0 z-20"
              style={{
                transform: slideTransform(index - currentVideoIndex),
                transition: videoTransition,
              }}
            >
              <ShortVideoOverlay
                video={video}
                maxWidth={videoMaxWidth}
                likeRequest={likeRequests[video.id] ?? 0}
              />
            </div>
          )
        })}

        {hearts.map(heart => (
          <Heart
            key={heart.id}
            aria-hidden="true"
            className="short-heart pointer-events-none absolute z-30 size-24 fill-white text-white drop-shadow-lg"
            style={{ left: heart.x - 48, top: heart.y - 48 }}
          />
        ))}

        {speedBoost && (
          <div
            className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm font-semibold text-white"
            style={{ top: BELOW_HEADER }}
          >
            2× ▸▸
          </div>
        )}

        {/* Sound: one round button; while the browser forced mute, it says what a tap does. */}
        {!currentBlocked && (
          <button
            type="button"
            className="absolute z-30 flex h-11 min-w-11 items-center justify-center gap-2 rounded-full bg-black/40 px-3 text-sm font-semibold text-white backdrop-blur"
            style={{ top: BELOW_HEADER, left: 'calc(0.75rem + env(safe-area-inset-left, 0px))' }}
            onClick={handleToggleMute}
            aria-label={isMuted ? t('pages.shorts.unmute') : t('pages.shorts.mute')}
          >
            {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            {isMuted && autoMuted && <span>{t('pages.shorts.tapForSound')}</span>}
          </button>
        )}

        {/* Desktop: previous/next, left of the action rail. */}
        <div
          className="short-nav absolute top-1/2 z-30 hidden -translate-y-1/2 flex-col gap-3 md:flex"
          style={{ right: 'calc(5rem + env(safe-area-inset-right, 0px))' }}
        >
          <button
            type="button"
            className="flex size-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30"
            onClick={() => goToIndex(currentVideoIndex - 1)}
            disabled={currentVideoIndex === 0}
            aria-label={t('pages.shorts.previous')}
          >
            <ChevronUp className="h-6 w-6" />
          </button>
          <button
            type="button"
            className="flex size-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30"
            onClick={() => goToIndex(currentVideoIndex + 1)}
            disabled={currentVideoIndex >= allVideos.length - 1}
            aria-label={t('pages.shorts.next')}
          >
            <ChevronDown className="h-6 w-6" />
          </button>
        </div>
      </div>
    </>
  )
}
