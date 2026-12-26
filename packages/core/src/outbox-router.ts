/**
 * Pure, side-effect-free NIP-65 codec and Outbox/Inbox routing matrix.
 * Mirrors the cross-client spec (RELAY_OUTBOX_SPEC.md) with zero network or UI dependencies.
 */
import type { NostrEvent } from 'nostr-tools'

export interface Nip65RelayConfig {
  url: string
  read: boolean
  write: boolean
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** True when the hostname refers to a local loopback interface. */
export function isLoopbackRelayHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '')
}

/**
 * Normalizes a public relay URL (Video Feed & NIP-65):
 * - trims whitespace and strips trailing slashes
 * - requires `wss://` with a non-empty host
 * - excludes loopback hosts (`127.0.0.1`, `localhost`, `::1`)
 */
export function normalizePublicRelayUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const candidate = stripTrailingSlashes(trimmed)
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }

  if (parsed.protocol !== 'wss:' || !parsed.hostname) return null
  if (isLoopbackRelayHost(parsed.hostname)) return null

  return stripTrailingSlashes(parsed.toString())
}

/**
 * Normalizes a private relay URL:
 * - trims whitespace and strips trailing slashes
 * - allows `wss://` with any non-empty host
 * - allows `ws://` ONLY for loopback hosts (`127.0.0.1`, `localhost`, `::1`)
 */
export function normalizePrivateRelayUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const candidate = stripTrailingSlashes(trimmed)
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }

  if (!parsed.hostname) return null
  if (parsed.protocol === 'wss:') return stripTrailingSlashes(parsed.toString())
  if (parsed.protocol === 'ws:' && isLoopbackRelayHost(parsed.hostname)) {
    return stripTrailingSlashes(parsed.toString())
  }

  return null
}

/**
 * Normalizes a relay URL for routing lists where either public `wss://` or
 * loopback `ws://` relays may appear (e.g. private lists, personal backups).
 */
function normalizeRoutingRelayUrl(raw: string): string | null {
  return normalizePrivateRelayUrl(raw)
}

function dedupeRelays(
  lists: ReadonlyArray<readonly (string | undefined)[] | undefined>,
  cap?: number
): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const list of lists) {
    if (!list) continue
    for (const raw of list) {
      if (!raw) continue
      const url = normalizeRoutingRelayUrl(raw)
      if (!url || seen.has(url)) continue
      seen.add(url)
      result.push(url)
      if (cap !== undefined && result.length >= cap) return result
    }
  }

  return result
}

function dedupePublicRelays(
  lists: ReadonlyArray<readonly (string | undefined)[] | undefined>,
  cap?: number
): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const list of lists) {
    if (!list) continue
    for (const raw of list) {
      if (!raw) continue
      const url = normalizePublicRelayUrl(raw)
      if (!url || seen.has(url)) continue
      seen.add(url)
      result.push(url)
      if (cap !== undefined && result.length >= cap) return result
    }
  }

  return result
}

/**
 * Parses NIP-65 `["r", url, marker?]` tags into normalized, deduplicated configs.
 * Loopback and non-`wss://` URLs are excluded. Duplicate URLs merge flags with OR.
 */
export function parseNip65RelayConfigs(
  eventOrTags: Pick<NostrEvent, 'tags'> | readonly string[][] | undefined | null
): Nip65RelayConfig[] {
  const tags = !eventOrTags
    ? undefined
    : 'tags' in eventOrTags
      ? eventOrTags.tags
      : eventOrTags
  if (!tags) return []

  const byUrl = new Map<string, Nip65RelayConfig>()

  for (const tag of tags) {
    if (tag[0] !== 'r' || !tag[1]) continue
    const url = normalizePublicRelayUrl(tag[1])
    if (!url) continue

    const marker = tag[2]?.trim().toLowerCase()
    let read = false
    let write = false
    if (!marker) {
      read = true
      write = true
    } else if (marker === 'read') {
      read = true
    } else if (marker === 'write') {
      write = true
    } else {
      continue
    }

    const existing = byUrl.get(url)
    if (existing) {
      existing.read = existing.read || read
      existing.write = existing.write || write
    } else {
      byUrl.set(url, { url, read, write })
    }
  }

  return Array.from(byUrl.values())
}

/**
 * Encodes NIP-65 relay configs into `["r", url, marker?]` tags for publishing kind 10002.
 * 1. Drops entries where `!read && !write`.
 * 2. Normalizes URLs and drops loopback / non-`wss://` hosts.
 * 3. Deduplicates by normalized URL (merging flags with OR).
 * 4. Emits `["r", url]` when read & write, `["r", url, "read"]` when read-only,
 *    `["r", url, "write"]` when write-only.
 */
export function buildNip65Tags(configs: readonly Nip65RelayConfig[]): string[][] {
  const byUrl = new Map<string, Nip65RelayConfig>()

  for (const entry of configs) {
    if (!entry.read && !entry.write) continue
    const url = normalizePublicRelayUrl(entry.url)
    if (!url) continue

    const existing = byUrl.get(url)
    if (existing) {
      existing.read = existing.read || entry.read
      existing.write = existing.write || entry.write
    } else {
      byUrl.set(url, { url, read: entry.read, write: entry.write })
    }
  }

  const tags: string[][] = []
  for (const { url, read, write } of byUrl.values()) {
    if (read && write) tags.push(['r', url])
    else if (read) tags.push(['r', url, 'read'])
    else if (write) tags.push(['r', url, 'write'])
  }

  return tags
}

/** True when two NIP-65 relay lists have identical normalized URLs and read/write flags. */
export function nip65ListsEqual(
  a: readonly Nip65RelayConfig[],
  b: readonly Nip65RelayConfig[]
): boolean {
  const normA = parseNip65RelayConfigs(buildNip65Tags(a)).sort((x, y) => x.url.localeCompare(y.url))
  const normB = parseNip65RelayConfigs(buildNip65Tags(b)).sort((x, y) => x.url.localeCompare(y.url))
  if (normA.length !== normB.length) return false
  return normA.every(
    (entry, i) =>
      entry.url === normB[i].url && entry.read === normB[i].read && entry.write === normB[i].write
  )
}

/** Extracts read (Inbox) URLs from a NIP-65 config list, optionally capped. */
export function nip65InboxUrls(configs: readonly Nip65RelayConfig[], cap?: number): string[] {
  return dedupePublicRelays([configs.filter(r => r.read).map(r => r.url)], cap)
}

/** Extracts write (Outbox) URLs from a NIP-65 config list, optionally capped. */
export function nip65OutboxUrls(configs: readonly Nip65RelayConfig[], cap?: number): string[] {
  return dedupePublicRelays([configs.filter(r => r.write).map(r => r.url)], cap)
}

// ─── Routing Matrix (§3) ─────────────────────────────

export function authorContentRelays(params: {
  authorOutbox?: readonly string[]
  hintRelays?: readonly string[]
  feedReadRelays?: readonly string[]
  cap?: number
}): string[] {
  return dedupePublicRelays(
    [params.authorOutbox?.slice(0, 4), params.hintRelays, params.feedReadRelays],
    params.cap ?? 10
  )
}

export function channelLiveBannerRelays(params: {
  feedReadRelays?: readonly string[]
  authorOutbox?: readonly string[]
  cap?: number
}): string[] {
  return dedupePublicRelays([params.feedReadRelays, params.authorOutbox], params.cap ?? 10)
}

export function commentReadRelays(params: {
  videoSourceRelays?: readonly string[]
  authorInbox?: readonly string[]
  feedReadRelays?: readonly string[]
  authorOutbox?: readonly string[]
  cap?: number
}): string[] {
  return dedupePublicRelays(
    [
      params.videoSourceRelays,
      params.authorInbox?.slice(0, 4),
      params.feedReadRelays,
      params.authorOutbox?.slice(0, 2),
    ],
    params.cap ?? 10
  )
}

export function commentPublishRelays(params: {
  ownOutbox?: readonly string[]
  configuredWriteRelays?: readonly string[]
  authorInbox?: readonly string[]
  replyToAuthorInbox?: readonly string[]
  mentionedInboxes?: ReadonlyArray<readonly string[]>
  videoSourceRelays?: readonly string[]
  privateRelays?: readonly string[]
  cap?: number
}): string[] {
  const mentioned = (params.mentionedInboxes ?? []).flatMap(list => list.slice(0, 2))
  return dedupeRelays(
    [
      params.ownOutbox,
      params.configuredWriteRelays,
      params.authorInbox?.slice(0, 3),
      params.replyToAuthorInbox?.slice(0, 3),
      mentioned,
      params.videoSourceRelays,
      params.privateRelays,
    ],
    params.cap ?? 12
  )
}

export function reactionPublishRelays(params: {
  configuredWriteRelays?: readonly string[]
  ownOutbox?: readonly string[]
  recipientInbox?: readonly string[]
  videoSourceRelays?: readonly string[]
  recipientOutbox?: readonly string[]
  cap?: number
}): string[] {
  return dedupePublicRelays(
    [
      params.configuredWriteRelays,
      params.ownOutbox,
      params.recipientInbox?.slice(0, 4),
      params.videoSourceRelays,
      params.recipientOutbox?.slice(0, 2),
    ],
    params.cap ?? 10
  )
}

export function zapRequestRelays(params: {
  liveRelays?: readonly string[]
  recipientInbox?: readonly string[]
  videoSourceRelays?: readonly string[]
  configuredWriteRelays?: readonly string[]
  ownOutbox?: readonly string[]
  recipientOutbox?: readonly string[]
  defaultZapRelays?: readonly string[]
  cap?: number
}): string[] {
  return dedupePublicRelays(
    [
      params.liveRelays,
      params.recipientInbox?.slice(0, 4),
      params.videoSourceRelays,
      [...(params.configuredWriteRelays ?? []), ...(params.ownOutbox ?? [])].slice(0, 3),
      [...(params.recipientOutbox?.slice(0, 2) ?? []), ...(params.defaultZapRelays ?? [])],
    ],
    params.cap ?? 10
  )
}

export function ownContentPublishRelays(params: {
  ownOutbox?: readonly string[]
  configuredWriteRelays?: readonly string[]
  privateRelays?: readonly string[]
}): string[] {
  return dedupeRelays([params.ownOutbox, params.configuredWriteRelays, params.privateRelays])
}

export function ownListPublishRelays(params: {
  ownOutbox?: readonly string[]
  previousRelays?: readonly string[]
  configuredWriteRelays?: readonly string[]
  privateRelays?: readonly string[]
  metadataRelays?: readonly string[]
}): string[] {
  return dedupeRelays([
    params.ownOutbox,
    params.previousRelays,
    params.configuredWriteRelays,
    params.privateRelays,
    params.metadataRelays,
  ])
}

export function privateListRelays(params: {
  privateRelays?: readonly string[]
  ownOutbox?: readonly string[]
  ownInbox?: readonly string[]
  configuredReadRelays?: readonly string[]
  configuredWriteRelays?: readonly string[]
  metadataRelays?: readonly string[]
}): string[] {
  return dedupeRelays([
    params.privateRelays,
    params.ownOutbox,
    params.ownInbox,
    params.configuredReadRelays,
    params.configuredWriteRelays,
    params.metadataRelays,
  ])
}
