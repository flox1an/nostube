import { useMemo } from 'react'
import { getSeenRelays } from 'applesauce-core/helpers/relays'
import type { NostrEvent } from 'nostr-tools'
import {
  authorContentRelays,
  commentReadRelays,
  nip65InboxUrls,
  nip65OutboxUrls,
} from '@nostube/core/outbox-router'
import { combineRelays } from '@/lib/utils'
import { useReadRelays } from './useReadRelays'
import { useUserRelays } from './useUserRelays'
import { presetRelays, METADATA_RELAYS } from '@/constants/relays'
import { getInstanceConfig, instanceRelays } from '@nostube/core/instance-config'

// Instance build: hints, seen relays, outbox and presets never widen the relay set.
const instance = getInstanceConfig()

/**
 * Hook specifically for video pages.
 * Routes via OutboxRouter (`commentReadRelays`): video source relays, author's NIP-65 Inbox,
 * configured Video Feed read relays, and author's NIP-65 Outbox fallback.
 */
export function useVideoPageRelays(params: {
  neventRelays?: string[]
  videoEvent?: NostrEvent
  playlistEvent?: NostrEvent
  authorPubkey?: string
}): string[] {
  const { neventRelays, videoEvent, playlistEvent, authorPubkey } = params

  const stableNeventRelays = useMemo(() => neventRelays || [], [neventRelays])
  const stableAdditionalEvents = useMemo(
    () => (playlistEvent ? [playlistEvent] : []),
    [playlistEvent]
  )

  const userReadRelays = useReadRelays()
  const { data: authorRelays } = useUserRelays(authorPubkey)
  const presetRelayUrls = useMemo(() => presetRelays.map(r => r.url), [])

  return useMemo(() => {
    if (instance) return instanceRelays(instance)

    const sourceRelays: string[] = [...stableNeventRelays]
    if (videoEvent) {
      const seenRelaysSet = getSeenRelays(videoEvent)
      if (seenRelaysSet) sourceRelays.push(...seenRelaysSet)
    }
    for (const event of stableAdditionalEvents) {
      const seenRelaysSet = getSeenRelays(event)
      if (seenRelaysSet) sourceRelays.push(...seenRelaysSet)
    }

    const authorInbox = authorRelays ? nip65InboxUrls(authorRelays) : []
    const authorOutbox = authorRelays ? nip65OutboxUrls(authorRelays) : []

    return commentReadRelays({
      videoSourceRelays: sourceRelays,
      authorInbox,
      feedReadRelays: combineRelays([userReadRelays, presetRelayUrls]),
      authorOutbox,
    })
  }, [
    stableNeventRelays,
    videoEvent,
    stableAdditionalEvents,
    authorRelays,
    userReadRelays,
    presetRelayUrls,
  ])
}

/**
 * Hook specifically for author pages.
 * Routes via OutboxRouter (`authorContentRelays`): author's NIP-65 Outbox first, then
 * hint relays and configured Video Feed read relays (plus METADATA_RELAYS for profile/NIP-65).
 */
export function useAuthorPageRelays(params: {
  nprofileRelays?: string[]
  authorPubkey: string
}): string[] {
  const { nprofileRelays, authorPubkey } = params

  const stableNprofileRelays = useMemo(() => nprofileRelays || [], [nprofileRelays])

  const userReadRelays = useReadRelays()
  const { data: authorRelays } = useUserRelays(authorPubkey)
  const presetRelayUrls = useMemo(() => presetRelays.map(r => r.url), [])

  return useMemo(() => {
    if (instance) return instanceRelays(instance)

    const authorOutbox = authorRelays ? nip65OutboxUrls(authorRelays) : []
    const routed = authorContentRelays({
      authorOutbox,
      hintRelays: stableNprofileRelays,
      feedReadRelays: combineRelays([userReadRelays, presetRelayUrls]),
    })

    return combineRelays([routed, METADATA_RELAYS])
  }, [stableNprofileRelays, authorRelays, userReadRelays, presetRelayUrls])
}
