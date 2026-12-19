import { EventStore } from 'applesauce-core'
import { RelayGroup, RelayPool } from 'applesauce-relay'
import { createEventLoaderForStore } from 'applesauce-loaders/loaders'
import { kinds, type Filter, type NostrEvent } from 'nostr-tools'
import { openDB, getEventsForFilters, addEvents, deleteEventsByIds } from 'nostr-idb'
import type { NostrIDBDatabase } from 'nostr-idb/database'
import { persistEventsToCache } from 'applesauce-core/helpers'
import type { NostrSubscriptionMethod, NostrPublishMethod } from 'applesauce-signers'
import {
  Observable,
  Subject,
  merge,
  EMPTY,
  filter,
  tap,
  from,
  mergeMap,
  catchError,
  finalize,
  defer,
  isObservable,
} from 'rxjs'
import { filterDuplicateEvents } from 'applesauce-core/observable'
import {
  getInstanceConfig,
  instanceOwnRelay,
  instanceRelays,
  isRelayAllowed,
  isVideoKind,
  scopeVideoRequest,
  type InstanceConfig,
} from './instance-config'
import { deferDeletions } from './deferred-deletions'

function buildDeletionFilters(filters: Filter[]): Filter[] {
  return filters
    .filter(filter => !filter.kinds?.includes(5))
    .map(filter => ({
      kinds: [5],
      authors: filter.authors,
      since: filter.since,
      until: filter.until,
      limit: filter.limit,
    }))
}

function getDeleteCoordinates(event: NostrEvent) {
  return event.tags
    .filter(tag => tag[0] === 'a' && tag[1])
    .map(tag => {
      const [kind, pubkey, ...identifierParts] = tag[1].split(':')
      const parsedKind = /^\d+$/.test(kind) ? Number(kind) : NaN
      const identifier = identifierParts.join(':')

      // `a` can only address replaceable/addressable kinds; nostr-idb throws on anything else.
      if (!(kinds.isReplaceableKind(parsedKind) || kinds.isAddressableKind(parsedKind)) || !pubkey)
        return undefined

      return { kind: parsedKind, pubkey, identifier }
    })
    .filter(
      (
        pointer
      ): pointer is {
        kind: number
        pubkey: string
        identifier: string
      } => pointer !== undefined
    )
}

async function applyDeletionEventsToCache(db: NostrIDBDatabase, events: NostrEvent[]) {
  const deletionEvents = events.filter(event => event.kind === 5)
  if (deletionEvents.length === 0) return

  await addEvents(db, deletionEvents)

  // nostr-idb stores the latest replaceable event under its coordinate. This
  // cache never enables keepHistory, so each coordinate has just one row.
  const targets = new Set<string>()
  for (const deletion of deletionEvents) {
    for (const [type, id] of deletion.tags) {
      if (type === 'e' && id) targets.add(id)
    }
    for (const { kind, pubkey, identifier } of getDeleteCoordinates(deletion)) {
      targets.add(`${kind}:${pubkey}:${identifier}`)
    }
  }
  if (targets.size) await deleteEventsByIds(db, [...targets])
}

async function persistEventsToLocalCache(db: NostrIDBDatabase, events: NostrEvent[]) {
  await applyDeletionEventsToCache(db, events)

  const nonDeletionEvents = events.filter(event => event.kind !== 5)
  if (nonDeletionEvents.length > 0) {
    await addEvents(db, nonDeletionEvents)
  }
}

const REQUEST_IDLE_TIMEOUT_MS = 8000

function withIdleTimeout<T>(source: Observable<T>, message: string, debug: boolean): Observable<T> {
  return new Observable(observer => {
    let timeout: ReturnType<typeof setTimeout> | null = null
    let sub: { unsubscribe: () => void } | null = null

    const clear = () => {
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
    }

    const reset = () => {
      clear()
      timeout = setTimeout(() => {
        sub?.unsubscribe()
        if (debug) {
          console.warn(message)
        }
        observer.complete()
      }, REQUEST_IDLE_TIMEOUT_MS)
    }

    reset()
    sub = source.subscribe({
      next: value => {
        reset()
        observer.next(value)
      },
      error: err => {
        clear()
        observer.error(err)
      },
      complete: () => {
        clear()
        observer.complete()
      },
    })

    return () => {
      clear()
      sub?.unsubscribe()
    }
  })
}

/**
 * Loads the next page on each call; the observable completes when the page is done. `exhausted`
 * is true once no source has an older page left (only a loader made by the client sets it).
 */
export type PageLoader = (() => Observable<NostrEvent>) & {
  exhausted?: () => boolean
  /** A relay can page again or all sources are exhausted. Earlier streams stay subscribed. */
  pageReady$?: Observable<void>
}

/**
 * ws:// off loopback from an https page makes Chrome show the page as "Not Secure": it allows
 * ws:// through to `.local`/private hosts under Local Network Access and then treats the
 * connection as mixed content. Loopback stays allowed; non-https pages (instance builds served
 * over http, the Tauri shell) are unaffected.
 */
export function isRelaySecureForPage(url: string): boolean {
  if (typeof location === 'undefined' || location.protocol !== 'https:') return true
  try {
    const { protocol, hostname } = new URL(url)
    if (protocol !== 'ws:') return true
    return (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]'
    )
  } catch {
    return false
  }
}

export interface NostubeClientConfig {
  /** Relays for lookups and for timeline loaders that name no relays. */
  defaultRelays: string[]
  /**
   * Instance policy (nostube-server ADR 0005): relay allowlist, video scoping to creators. Must
   * be the config registered with `setInstanceConfig`; the relay allowlist is still global.
   */
  instance?: InstanceConfig | null
  /** IndexedDB event cache. Default true; false for tests and environments without IndexedDB. */
  cache?: boolean
  /** Log relay traffic to the console. */
  debug?: boolean
}

/**
 * Builds one Nostr client: event store, relay pool (with idle timeouts and instance scoping),
 * the unified event loader, the local cache and the paged timeline loader. Creating it has no
 * global side effects beyond the shared relay allowlist of `instance-config`.
 */
export function createNostubeClient(config: NostubeClientConfig) {
  const instance = config.instance ?? null
  if (instance && getInstanceConfig() !== instance) {
    throw new Error('createNostubeClient: instance must be the config passed to setInstanceConfig')
  }
  const debug = config.debug ?? false
  const defaultRelays = config.defaultRelays

  let cache: NostrIDBDatabase | undefined

  async function ensureCache() {
    if (config.cache === false) return undefined
    if (!cache) {
      cache = await openDB()
    }
    return cache
  }
  void ensureCache().catch(() => {})

  async function cacheEvents(events: NostrEvent[]) {
    const db = await ensureCache()
    if (db) await persistEventsToLocalCache(db, events)
  }

  /** Drops everything the client holds in memory and closes the IndexedDB handle. */
  function reset() {
    eventStore.removeByFilters({})

    for (const relay of [...relayPool.relays.keys()]) {
      relayPool.remove(relay)
    }

    cache?.close()
    cache = undefined
  }

  // Only return cached events whose created_at is within this window.
  // Older events are ignored so timeline loaders always fetch fresh data from relays.
  // Relay lists (kind 10002) stay valid until replaced, however old.
  const CACHE_TTL_SECONDS = 4 * 60 * 60 // 4 hours

  async function cacheRequest(filters: Filter[]) {
    try {
      const cache = await ensureCache()
      if (!cache) return []
      const events = await getEventsForFilters(cache, [
        ...filters,
        ...buildDeletionFilters(filters),
      ])
      const cutoff = Math.floor(Date.now() / 1000) - CACHE_TTL_SECONDS
      return events.filter(
        (event): event is NostrEvent =>
          (event.created_at >= cutoff || event.kind === 10002) &&
          'sig' in event &&
          typeof event.sig === 'string'
      )
    } catch (error) {
      console.warn('Cache unavailable (possibly iOS lockdown mode):', error)
      return [] // Return empty array to continue with relay fetching
    }
  }

  // Initialize EventStore
  const eventStore = new EventStore()
  // The store drops a copy of an event it holds (typically from another relay) only after
  // verifying it; skip that check when id, pubkey and sig match the stored one.
  const verifyNew = eventStore.verifyEvent
  eventStore.verifyEvent = event => {
    const stored = eventStore.getEvent(event.id)
    return (
      (stored?.sig === event.sig && stored.pubkey === event.pubkey) || (verifyNew?.(event) ?? true)
    )
  }
  const deferDeletion = deferDeletions(eventStore)
  const relayPool = new RelayPool()
  // The visitor identity is the only instance lookup allowed outside the configured relay set:
  // a plain group of pool relays, past the filterRelays() gates below.
  const identityGroup = (relays: string[]) =>
    new RelayGroup(relays.map(url => relayPool.relay(url)))
  function requestVisitorIdentity(pubkey: string, relays: string[]) {
    if (!/^[a-f0-9]{64}$/.test(pubkey)) throw new Error('Invalid visitor public key')
    return identityGroup(relays)
      .request([
        { kinds: [0], authors: [pubkey], limit: 1 },
        { kinds: [10002], authors: [pubkey], limit: 1 },
      ])
      .pipe(
        filter(
          (event: NostrEvent) =>
            event.pubkey === pubkey && (event.kind === 0 || event.kind === 10002)
        ),
        filterDuplicateEvents(eventStore)
      )
  }
  const originalRequest = relayPool.request.bind(relayPool)

  relayPool.request = ((relays, filters, opts) => {
    const relayList = Array.isArray(relays) ? relays : [relays]
    const timeoutMessage = `Relay request idle timed out after ${REQUEST_IDLE_TIMEOUT_MS}ms`

    if (debug) {
      const start = Date.now()
      console.log(`[relay] request to ${relayList.length} relay(s): ${JSON.stringify(relayList)}`)

      let eventCount = 0
      return withIdleTimeout(
        new Observable(observer => {
          const sub = originalRequest(relays, filters, opts).subscribe({
            next: event => {
              eventCount++
              if (eventCount === 1) {
                console.log(
                  `[relay] ⚡ first event from relay in ${Date.now() - start}ms: ${JSON.stringify(relayList)}`
                )
              }
              observer.next(event)
            },
            error: err => {
              console.warn(
                `[relay] ❌ error after ${Date.now() - start}ms from: ${JSON.stringify(relayList)}`,
                err
              )
              observer.error(err)
            },
            complete: () => {
              console.log(
                `[relay] ✅ complete after ${Date.now() - start}ms, ${eventCount} events from: ${JSON.stringify(relayList)}`
              )
              observer.complete()
            },
          })
          return () => sub.unsubscribe()
        }),
        `${timeoutMessage} for relays: ${JSON.stringify(relayList)}`,
        debug
      )
    }
    return withIdleTimeout(
      originalRequest(relays, filters, opts),
      `${timeoutMessage} for relays: ${JSON.stringify(relayList)}`,
      debug
    )
  }) as typeof relayPool.request

  // Every pool connection resolves its relay list through filterRelays() (group() and the
  // liveness-aware liveGroup() of subscriptions both do). Two gates live here:
  // - an https page drops ws:// relays off loopback. Chrome lets ws:// through to `.local` and
  //   private hosts (Local Network Access) and then shows the page as "Not Secure";
  // - the instance build (nostube-server ADR 0005) only connects to videoSources ∪
  //   interactionRelays (hints, outbox, NIP-65, presets and the hardcoded relay constants are
  //   dropped).
  const filterRelays = relayPool.filterRelays.bind(relayPool)
  const allowed = (url: string) => isRelayAllowed(url) && isRelaySecureForPage(url)
  relayPool.filterRelays = (relays: string[]) => filterRelays(relays).filter(allowed)

  if (instance) {
    // Video-kind requests only go to videoSources and only for creators; a request with
    // nothing left in scope is not sent at all;
    for (const method of ['request', 'subscription', 'req'] as const) {
      const original = relayPool[method].bind(relayPool) as (
        ...args: unknown[]
      ) => Observable<unknown>
      relayPool[method] = ((relays: unknown, filters: unknown, opts: unknown) => {
        // ponytail: observable/function filter inputs are not scoped (no caller uses them);
        // they still hit the relay allowlist and the store gate below.
        if (!Array.isArray(relays) || typeof filters === 'function' || isObservable(filters)) {
          return original(relays, filters, opts)
        }
        const scoped = scopeVideoRequest(
          instance,
          relays as string[],
          (Array.isArray(filters) ? filters : [filters]) as Filter[]
        )
        return scoped ? original(scoped.relays, scoped.filters, opts) : EMPTY
      }) as never
    }

    // Video events of non-creators never enter the store (cache, by-id lookups, any path).
    const verify = eventStore.verifyEvent
    eventStore.verifyEvent = event =>
      (!isVideoKind(event.kind) || instance.creators.includes(event.pubkey)) &&
      (verify?.(event) ?? true)
  }

  // Configure unified event loader for all pointer types
  // Handles both EventPointer (by id) and AddressPointer (by kind/pubkey/d-tag)
  // This includes kind 10063 (blossom servers), kind 10002 (relay lists), profiles, etc.
  // Instance build: no relay hints; by-id and address lookups use the instance relays.
  createEventLoaderForStore(eventStore, relayPool, {
    cacheRequest,
    lookupRelays: instance ? instanceRelays(instance) : defaultRelays,
    extraRelays: instance ? instanceRelays(instance) : undefined,
    bufferTime: 0, // Don't batch - emit first result immediately
    followRelayHints: !instance,
  })

  if (debug) console.log('📡 Configured unified EventStore loader with relays:', defaultRelays)

  // Save new events to the cache. Kind 5 tombstones are cached explicitly in loaders.
  persistEventsToCache(eventStore, cacheEvents)

  // Relay pool methods for NostrConnectSigner (NIP-46) and applesauce-wallet-connect. The caller
  // registers them globally; the client does not touch NostrConnectSigner itself.
  const subscriptionMethod: NostrSubscriptionMethod = (relays: string[], filters: Filter[]) => {
    return relayPool
      .subscription(relays, filters)
      .pipe(
        filter(
          (response): response is NostrEvent => typeof response !== 'string' && 'kind' in response
        )
      )
  }

  const publishMethod: NostrPublishMethod = async (relays: string[], event: NostrEvent) => {
    const results = await relayPool.publish(relays, event)
    return results
  }

  /**
   * NIP-50 video search on the instance's own relay, the one that indexes the catalog: the only
   * video request that may leave `videoSources` (a mirror ignores `search` and would answer
   * with its plain catalog). Kinds narrow to video kinds and authors to creators; nothing left,
   * or no instance, sends nothing. Events arrive in the relay's rank order and are not stored.
   */
  function searchVideos(query: Filter & { search: string }): Observable<NostrEvent> {
    if (!instance) return EMPTY
    const relay = instanceOwnRelay(instance)
    const kinds = query.kinds?.filter(isVideoKind) ?? []
    const authors = (query.authors ?? instance.creators).filter(a => instance.creators.includes(a))
    if (!kinds.length || !authors.length || !isRelaySecureForPage(relay)) return EMPTY
    // identityGroup: the allowlist and video scoping of relayPool.group/request would drop the
    // own relay when the public config lists only mirrors.
    return withIdleTimeout(
      identityGroup([relay]).request([{ ...query, kinds, authors }]),
      `Relay search idle timed out after ${REQUEST_IDLE_TIMEOUT_MS}ms for ${relay}`,
      debug
    )
  }

  // ---- loader factory ----
  //
  // Each call to the returned function loads the next page and COMPLETES once
  // every source answered (EOSE, idle timeout, or error). Each relay (and the
  // local cache) pages backward from its own cursor: with a shared cursor a
  // dense relay's middle window gets skipped once a sparse relay reaches far
  // back. Sources that return nothing, ignore `until`, or error are done.
  // `relayAuthors` (outbox routing) narrows each relay to its own authors, intersected with
  // `baseFilters.authors`; a relay left with no authors is not queried. The cache keeps the
  // full `baseFilters`.
  type FilterKey = string

  function getTimelineLoader(
    _key: FilterKey,
    baseFilters: Filter,
    relays: string[] = defaultRelays,
    options?: {
      skipCache?: boolean
      independentRelays?: boolean
      endOnShortPage?: boolean
      relayAuthors?: Record<string, string[]>
    }
  ): PageLoader {
    const limit = baseFilters.limit ?? 100
    const pageFilter = (until?: number, authors?: string[]) => {
      const page: Filter = { ...baseFilters, limit }
      if (until !== undefined) page.until = until
      if (authors) page.authors = authors
      return page
    }
    const pageFilters = (until?: number, authors?: string[]) => {
      const page = pageFilter(until, authors)
      return [page, ...buildDeletionFilters([page])]
    }

    const relayAuthors = options?.relayAuthors
    const baseAuthors = baseFilters.authors && new Set(baseFilters.authors)
    const requests: Array<(until?: number) => Observable<NostrEvent>> = relays.flatMap(relay => {
      if (!relayAuthors) return [(until?: number) => relayPool.request([relay], pageFilters(until))]
      const authors = (relayAuthors[relay] ?? []).filter(a => !baseAuthors || baseAuthors.has(a))
      return authors.length > 0
        ? [(until?: number) => relayPool.request([relay], pageFilters(until, authors))]
        : []
    })

    const relayCount = requests.length
    const pageReady = options?.independentRelays && relayCount > 1 ? new Subject<void>() : undefined
    if (!options?.skipCache) {
      requests.push(until =>
        from(cacheRequest([pageFilter(until)])).pipe(mergeMap(events => events))
      )
    }
    const cursors = requests.map(() => ({
      until: undefined as number | undefined,
      done: false,
      loading: false,
    }))

    const loadPage = (index: number) => {
      const cursor = cursors[index]
      if (cursor.done || cursor.loading) return EMPTY
      cursor.loading = true
      const until = cursor.until
      let oldest = Infinity
      let received = 0
      let answered = false
      return requests[index](until).pipe(
        tap({
          next: event => {
            // Deletions ride along in the same window; they must not drive the cursor.
            if (!baseFilters.kinds || baseFilters.kinds.includes(event.kind)) {
              oldest = Math.min(oldest, event.created_at)
              received += 1
            }
          },
          complete: () => {
            answered = true
            // Set here, not in finalize: the caller reads `exhausted()` as the page completes.
            // ponytail: a relay that caps `limit` below ours looks exhausted after its first
            // page; opt-in for sources whose relays are known to honour it.
            if (options?.endOnShortPage && received < limit) cursor.done = true
          },
        }),
        catchError(() => {
          cursor.done = true
          return EMPTY
        }),
        finalize(() => {
          cursor.loading = false
          if (oldest !== Infinity) {
            // NIP-01 `until` is inclusive; stop if the relay ignores it.
            if (until !== undefined && oldest > until) cursor.done = true
            else cursor.until = oldest - 1
          } else if (answered) {
            cursor.done = true
          }
          // Cache completion alone must not trigger more work while relays are busy.
          // An empty fast source cannot declare the whole feed exhausted.
          if (pageReady && (answered || cursor.done)) {
            const relayReady = index < relayCount && !cursor.done
            const relaysDone = cursors.slice(0, relayCount).every(source => source.done)
            if (relayReady || (relaysDone && !cursors[relayCount]?.loading)) pageReady.next()
          }
        })
      )
    }

    const loader: PageLoader = () =>
      defer(() => {
        // A page can carry hundreds of unrelated tombstones. Batch only the
        // cache writes. The store still sees deletions in arrival order.
        const pending: NostrEvent[] = []
        const flush = () => {
          if (!pending.length) return
          void cacheEvents(pending.splice(0)).catch(() => {
            if (debug) console.warn('Could not cache timeline deletions')
          })
        }
        return merge(...requests.map((_, index) => loadPage(index))).pipe(
          tap(event => {
            if (event.kind !== 5) return
            pending.push(event)
            if (pending.length >= 100) flush()
          }),
          finalize(flush),
          deferDeletion,
          filterDuplicateEvents(eventStore)
        )
      })
    if (pageReady) loader.pageReady$ = pageReady.asObservable()
    loader.exhausted = () => cursors.every(cursor => cursor.done)
    return loader
  }

  return {
    eventStore,
    relayPool,
    defaultRelays,
    cacheEvents,
    cacheRequest,
    getTimelineLoader,
    requestVisitorIdentity,
    searchVideos,
    subscriptionMethod,
    publishMethod,
    reset,
  }
}

export type NostubeClient = ReturnType<typeof createNostubeClient>
