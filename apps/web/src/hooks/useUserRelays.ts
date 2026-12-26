import { type NostrEvent } from 'nostr-tools'
import { useCallback, useMemo } from 'react'
import { lastValueFrom, tap } from 'rxjs'
import { useEventStore } from 'applesauce-react/hooks'
import { getSeenRelays } from 'applesauce-core/helpers/relays'
import {
  commentPublishRelays,
  nip65InboxUrls,
  nip65OutboxUrls,
  parseNip65RelayConfigs,
  reactionPublishRelays,
  type Nip65RelayConfig,
} from '@nostube/core/outbox-router'
import { useAppContext } from './useAppContext'
import { useUserRelaysContext } from '@/contexts/UserRelaysContext'
import { METADATA_RELAYS, presetRelays, INDEXER_RELAYS } from '@/constants/relays'
import { useNostrQueryFirst } from '@/nostr/useNostrQuery'
import { getTimelineLoader } from '@/nostr/core'

export type UserRelayInfo = Nip65RelayConfig

const NIP65_CACHE_TTL_MS = 30 * 60 * 1000 // 30 minutes

interface Nip65CacheEntry {
  fetchedAt: number
  relays: Nip65RelayConfig[]
}

// Per-EventStore 30-minute TTL cache and in-flight deduplication for author kind:10002 lookups.
const authorRelayCache = new WeakMap<object, Map<string, Nip65CacheEntry>>()
const authorRelayLookups = new WeakMap<object, Map<string, Promise<Nip65RelayConfig[]>>>()

/** Relays asked for a NIP-65 relay list: configured read relays, preset, metadata and indexer relays. */
function discoveryRelaysFor(configRelays: { url: string; tags?: string[] }[]): string[] {
  const urls = new Set<string>()
  configRelays.forEach(relay => {
    if (!relay.tags || relay.tags.includes('read')) urls.add(relay.url)
  })
  presetRelays.forEach(relay => urls.add(relay.url))
  METADATA_RELAYS.forEach(url => urls.add(url))
  INDEXER_RELAYS.forEach(url => urls.add(url))
  return Array.from(urls)
}

function getCache(eventStore: object): Map<string, Nip65CacheEntry> {
  let cache = authorRelayCache.get(eventStore)
  if (!cache) {
    cache = new Map()
    authorRelayCache.set(eventStore, cache)
  }
  return cache
}

/** Resolves an author's NIP-65 relay list using store → 30-min TTL cache → deduplicated relay lookup. */
export async function resolveAuthorNip65Relays(
  eventStore: ReturnType<typeof useEventStore>,
  pubkey: string,
  configRelays: { url: string; tags?: string[] }[]
): Promise<Nip65RelayConfig[]> {
  const cachedEvent = eventStore.getReplaceable(10002, pubkey)
  if (cachedEvent) {
    return parseNip65RelayConfigs(cachedEvent)
  }

  const cache = getCache(eventStore)
  const entry = cache.get(pubkey)
  if (entry && Date.now() - entry.fetchedAt < NIP65_CACHE_TTL_MS) {
    return entry.relays
  }

  const relays = discoveryRelaysFor(configRelays)
  const key = `${pubkey}|${relays.join(',')}`
  let lookups = authorRelayLookups.get(eventStore)
  if (!lookups) authorRelayLookups.set(eventStore, (lookups = new Map()))

  let lookup = lookups.get(key)
  if (!lookup) {
    const loader = getTimelineLoader(
      `relays:${key}`,
      { kinds: [10002], authors: [pubkey], limit: 1 },
      relays
    )
    const scope = lookups
    lookup = lastValueFrom(loader().pipe(tap(event => eventStore.add(event))), {
      defaultValue: undefined,
    })
      .then(() => {
        const parsed = parseNip65RelayConfigs(eventStore.getReplaceable(10002, pubkey))
        cache.set(pubkey, { fetchedAt: Date.now(), relays: parsed })
        return parsed
      })
      .catch(err => {
        console.warn('[useInteractionRelays] Author relay list lookup failed:', err)
        return []
      })
      .finally(() => scope.delete(key))
    lookups.set(key, lookup)
  }

  return lookup
}

/**
 * Publish destinations for an interaction (reaction, comment, zap) with `pubkey`'s content,
 * routed via the pure `OutboxRouter` matrix.
 * Concurrent calls for the same author share a single lookup with a 30-minute TTL cache.
 */
export function useInteractionRelays() {
  const { config } = useAppContext()
  const { ownNip65Relays } = useUserRelaysContext()
  const eventStore = useEventStore()

  return useCallback(
    async (pubkey: string | undefined, target?: NostrEvent): Promise<string[]> => {
      const authorConfigs = pubkey
        ? await resolveAuthorNip65Relays(eventStore, pubkey, config.relays)
        : []

      const seenRelays = target ? Array.from(getSeenRelays(target) || []) : []
      const configuredWriteRelays = config.relays
        .filter(r => r.tags.includes('write'))
        .map(r => r.url)
      const privateRelays = config.privateRelays ?? []

      const recipientInbox = nip65InboxUrls(authorConfigs)
      const recipientOutbox = nip65OutboxUrls(authorConfigs)
      const ownOutbox = nip65OutboxUrls(ownNip65Relays)

      if (target && target.kind === 1111) {
        return commentPublishRelays({
          ownOutbox,
          configuredWriteRelays,
          authorInbox: recipientInbox,
          videoSourceRelays: seenRelays,
          privateRelays,
        })
      }

      return reactionPublishRelays({
        configuredWriteRelays,
        ownOutbox,
        recipientInbox,
        videoSourceRelays: seenRelays,
        recipientOutbox,
      })
    },
    [config.privateRelays, config.relays, eventStore, ownNip65Relays]
  )
}

/**
 * Hook to read a user's NIP-65 relay list metadata.
 * @param pubkey The public key of the user.
 * @returns A query result containing the user's relay list.
 */
export function useUserRelays(pubkey: string | undefined) {
  const { config } = useAppContext()

  const filters = useMemo(
    () => (pubkey ? { kinds: [10002], authors: [pubkey], limit: 1 } : null),
    [pubkey]
  )

  const discoveryRelays = useMemo(() => discoveryRelaysFor(config.relays), [config.relays])

  const { event: relayListEvent, isLoading } = useNostrQueryFirst(filters, {
    relays: discoveryRelays,
  })

  const relayInfo: UserRelayInfo[] = useMemo(
    () => (pubkey && relayListEvent ? parseNip65RelayConfigs(relayListEvent) : []),
    [pubkey, relayListEvent]
  )

  return {
    data: relayInfo,
    isLoading: pubkey ? isLoading : false,
    enabled: !!pubkey,
  }
}
