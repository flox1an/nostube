import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { EmbedApp, type EmbedPlayback } from './EmbedApp'
import { LiveEmbed } from './LiveEmbed'
import { getLiveStreamPlayback, parseLiveStream, type LiveStream } from '@nostube/core/live-stream'
import { EmbedAppProvider } from './EmbedAppProvider'
import { parseURLParams, validateParams } from './lib/url-params'
import { neutralizeBranding } from './lib/branding'
import { accentFor, EMBED_ON_INSTANCE, loadEmbedInstance } from './lib/instance'
import { instanceRelays } from '@nostube/core/instance-config'
import { decodeVideoIdentifier, buildRelayList } from './lib/nostr-decoder'
import { NostrClient } from './lib/nostr-client'
import { ProfileFetcher } from './lib/profile-fetcher'
import { processEvent, type VideoEvent } from '@nostube/core/video-event'
import type { Profile } from './lib/profile-fetcher'
import { TooltipProvider } from '@nostube/widgets/components/tooltip'
import { APP_CONFIG_STORAGE_KEY, type NsfwFilter } from '@nostube/core'
import {
  getEffectiveNsfwFilter,
  getVideoPlayback,
  NSFW_SAFETY_ENABLED,
} from '@nostube/core/content-safety'
import { parsePresetEvent } from '@/hooks/usePresets'
import { getCachedPreset, LOAD_TIMEOUT } from '@/lib/preset-storage'
import { LIVE_RELAYS, METADATA_RELAYS, presetRelays } from '@/constants/relays'
import {
  DEFAULT_PRESET_PUBKEY,
  PRESET_D_TAG,
  PRESET_EVENT_KIND,
  type NostubePreset,
} from '@nostube/core'
import { getPresetPubkey } from '@nostube/core/preset'
import { i18nReady } from '@/i18n/config'
import './embed.css'

const LIVE_KIND = 30311
interface EmbedState {
  video: VideoEvent | null
  /** Missing means not decided yet; rendered as 'hidden' (fail closed). */
  playback?: EmbedPlayback
  profile: Profile | null
  error: string | null
  isLoading: boolean
  authorBlossomServers: string[]
  /** Set instead of `video` for a NIP-53 live stream (kind 30311). */
  live?: { stream: LiveStream; warning?: string }
}

/**
 * The viewer's own nostube settings. Only readable when the embed runs on the
 * nostube origin itself: browsers partition storage for cross-site iframes, so
 * there this is empty and the effective mode is 'hide'. URL params never
 * loosen this.
 */
function readViewerSettings(): { nsfwFilter: NsfwFilter; presetPubkey: string } {
  let stored: {
    nsfwFilter?: unknown
    nsfwAgeConfirmed?: unknown
    selectedPresetPubkey?: unknown
  } | null = null
  try {
    stored = JSON.parse(localStorage.getItem(APP_CONFIG_STORAGE_KEY) ?? 'null')
  } catch {
    // Storage blocked or corrupt: treat as a viewer without settings
  }
  const selected = stored?.selectedPresetPubkey
  const valid = typeof selected === 'string' && /^[0-9a-f]{64}$/.test(selected)
  const presetPubkey = getPresetPubkey(valid ? selected : null)
  if (valid && presetPubkey !== selected) {
    // Retired default: persist "no selection" so the app agrees, keeping other settings
    try {
      localStorage.setItem(
        APP_CONFIG_STORAGE_KEY,
        JSON.stringify({ ...stored, selectedPresetPubkey: null })
      )
    } catch {
      // Storage blocked: the resolved default still applies for this load
    }
  }
  return { nsfwFilter: getEffectiveNsfwFilter(stored), presetPubkey }
}

/**
 * Moderation preset (NSFW + blocked lists); null when it can't be loaded.
 * A missing/failed selected preset falls back to the admin default once
 * (not persisted, so the saved selection survives a temporary outage).
 */
async function loadPreset(pubkey: string): Promise<NostubePreset | null> {
  let client: NostrClient | undefined
  try {
    // Selected first, then admin once; the Set skips a repeat when they match.
    for (const author of new Set([pubkey, DEFAULT_PRESET_PUBKEY])) {
      const cached = getCachedPreset(author)
      if (cached && !cached.stale) return cached.preset
      client ??= new NostrClient([
        ...new Set([...presetRelays.map(r => r.url), ...METADATA_RELAYS]),
      ])
      try {
        const event = await client.fetchLatest(
          { kinds: [PRESET_EVENT_KIND], authors: [author], '#d': [PRESET_D_TAG] },
          LOAD_TIMEOUT
        )
        const preset = (event && parsePresetEvent(event)) || cached?.preset
        if (preset) return preset
      } catch {
        if (cached) return cached.preset
      }
    }
    return null
  } finally {
    client?.closeAll()
  }
}

async function initEmbed(): Promise<void> {
  const root = document.getElementById('nostube-embed')
  if (!root) {
    console.error('[Embed] Root element not found')
    return
  }

  const reactRoot = createRoot(root)
  await i18nReady

  // On a nostube-server instance the embed follows the instance's config (registered like on its
  // site) and does not look like nostube; an explicit ?color= still wins.
  const instance = await loadEmbedInstance()
  if (EMBED_ON_INSTANCE) neutralizeBranding()
  const parsed = parseURLParams()
  const params = {
    ...parsed,
    accentColor: accentFor(instance, location.search) ?? parsed.accentColor,
    instance,
  }
  const validation = validateParams(params)

  if (!validation.valid) {
    renderApp(reactRoot, params, {
      video: null,
      profile: null,
      error: validation.error!,
      isLoading: false,
      authorBlossomServers: [],
    })
    return
  }

  // Show loading state
  renderApp(reactRoot, params, {
    video: null,
    profile: null,
    error: null,
    isLoading: true,
    authorBlossomServers: [],
  })

  try {
    // Decode video identifier
    const identifier = decodeVideoIdentifier(params.videoId)
    if (!identifier) {
      renderApp(reactRoot, params, {
        video: null,
        profile: null,
        error: 'Invalid video ID',
        isLoading: false,
        authorBlossomServers: [],
      })
      return
    }

    // On an instance only its relays (nostube-server ADR 0005): no event hints, no public
    // defaults, and no nostube moderation preset from public relays (the preset gate is off
    // there). The relay constants cannot be used here: they were evaluated before the config.
    const hintRelays = identifier.type === 'event' ? identifier.data.relays : identifier.data.relays
    const isLive = identifier.type === 'address' && identifier.data.kind === LIVE_KIND
    const relays = instance
      ? instanceRelays(instance)
      : buildRelayList(isLive ? [...hintRelays, ...LIVE_RELAYS] : hintRelays, params.customRelays)

    // The moderation preset loads in parallel with the video event.
    const viewer = readViewerSettings()
    const presetPromise = instance ? Promise.resolve(null) : loadPreset(viewer.presetPubkey)

    // Create Nostr client
    const client = new NostrClient(relays)

    // Fetch video event
    const [event, preset] = await Promise.all([client.fetchEvent(identifier), presetPromise])
    if (preset?.blockedPubkeys.includes(event.pubkey) || preset?.blockedEvents.includes(event.id)) {
      client.closeAll()
      renderApp(reactRoot, params, {
        video: null,
        profile: null,
        error: 'This video is not available',
        isLoading: false,
        authorBlossomServers: [],
      })
      return
    }
    if (event.kind === LIVE_KIND) {
      const stream = parseLiveStream(event)
      // ponytail: a live stream on a server instance would link to nostu.be; instances have no live pages
      if (!stream || instance) {
        client.closeAll()
        renderApp(reactRoot, params, {
          video: null,
          profile: null,
          error: 'This live stream is not available',
          isLoading: false,
          authorBlossomServers: [],
        })
        return
      }
      const viewer = readViewerSettings()
      const moderated = getLiveStreamPlayback(stream, {
        nsfwFilter: viewer.nsfwFilter,
        nsfwPubkeys: preset?.nsfwPubkeys ?? [],
        blockedPubkeys: Object.fromEntries((preset?.blockedPubkeys ?? []).map(k => [k, true])),
        blockedEvents: preset?.blockedEvents ?? [],
      })
      // Same fail-closed rule as videos: no preset, no verdict on NSFW hosts.
      const playback: EmbedPlayback = !NSFW_SAFETY_ENABLED
        ? 'play'
        : !preset
          ? 'unverified'
          : moderated.playback
      const state = {
        video: null,
        playback,
        error: null,
        isLoading: false,
        authorBlossomServers: [],
        live: { stream, warning: moderated.warning },
      }
      renderApp(reactRoot, params, { ...state, profile: null })
      const profile = await new ProfileFetcher(client).fetchProfile(stream.hostPubkey, relays)
      renderApp(reactRoot, params, { ...state, profile })
      client.closeAll()
      return
    }
    const video = processEvent(event, relays, undefined, preset?.nsfwPubkeys)
    if (!video) {
      renderApp(reactRoot, params, {
        video: null,
        profile: null,
        error: 'Failed to parse video event',
        isLoading: false,
        authorBlossomServers: [],
      })
      return
    }

    // Fail closed: without the preset, NSFW authors can't be recognised, so
    // nothing plays. Self-hosted builds with VITE_NSFW_SAFETY=off skip the gate; an instance
    // has no preset and goes by the video's content warning.
    const playback: EmbedPlayback = !NSFW_SAFETY_ENABLED
      ? 'play'
      : !preset && !instance
        ? 'unverified'
        : getVideoPlayback(video.contentWarning, viewer.nsfwFilter)
    if (playback === 'hidden' || playback === 'unverified') {
      client.closeAll()
      renderApp(reactRoot, params, {
        video,
        playback,
        profile: null,
        error: null,
        isLoading: false,
        authorBlossomServers: [],
      })
      return
    }

    // Fetch blossom servers first (needed for fallback URLs)
    console.log('[Embed] Starting blossom server fetch for author:', video.pubkey.slice(0, 8))
    const authorBlossomServers = await client.fetchBlossomServers(video.pubkey)
    console.log('[Embed] Blossom servers received:', authorBlossomServers)

    // Now render with video data and blossom servers
    renderApp(reactRoot, params, {
      video,
      playback,
      profile: null,
      error: null,
      isLoading: false,
      authorBlossomServers,
    })

    // Fetch profile in background (non-blocking)
    const profileFetcher = new ProfileFetcher(client)
    const profile = await profileFetcher.fetchProfile(video.pubkey, relays)
    renderApp(reactRoot, params, {
      video,
      playback,
      profile,
      error: null,
      isLoading: false,
      authorBlossomServers,
    })

    // Cleanup
    client.closeAll()
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load video'
    renderApp(reactRoot, params, {
      video: null,
      profile: null,
      error: message,
      isLoading: false,
      authorBlossomServers: [],
    })
  }
}

function renderApp(
  root: ReturnType<typeof createRoot>,
  params: ReturnType<typeof parseURLParams>,
  state: EmbedState
): void {
  root.render(
    <StrictMode>
      <EmbedAppProvider authorBlossomServers={state.authorBlossomServers}>
        <TooltipProvider>
          {state.live ? (
            <LiveEmbed
              params={params}
              stream={state.live.stream}
              warning={state.live.warning}
              playback={state.playback ?? 'hidden'}
              profile={state.profile}
            />
          ) : (
            <EmbedApp
              params={params}
              video={state.video}
              playback={state.playback ?? 'hidden'}
              profile={state.profile}
              error={state.error}
              isLoading={state.isLoading}
            />
          )}
        </TooltipProvider>
      </EmbedAppProvider>
    </StrictMode>
  )
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void initEmbed())
} else {
  void initEmbed()
}
