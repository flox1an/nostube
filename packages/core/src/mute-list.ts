/**
 * NIP-51 mute lists (kind 10000): reading and editing public (`tags`) and decrypted private
 * (`content`) entries while keeping both parts strictly separated in memory so updates never
 * leak private entries into public `tags`.
 */
import type { EventTemplate, NostrEvent } from 'nostr-tools'

export const MUTE_LIST_KIND = 10000

/** What a mute list event needs to be read and edited. */
export type MuteListEvent = Pick<NostrEvent, 'created_at' | 'tags' | 'content'>

export interface Muted {
  pubkeys: ReadonlySet<string>
  events: ReadonlySet<string>
}

export interface MuteEntries {
  pubkeys: ReadonlySet<string>
  events: ReadonlySet<string>
  hashtags: ReadonlySet<string>
  words: ReadonlySet<string>
}

export const EMPTY_MUTE_ENTRIES: MuteEntries = {
  pubkeys: new Set(),
  events: new Set(),
  hashtags: new Set(),
  words: new Set(),
}

/** True when ciphertext uses legacy NIP-04 format (`?iv=`). */
export function isLegacyNip04Ciphertext(content: string): boolean {
  return content.includes('?iv=')
}

function normalizeMuteValue(name: string, value: string): string {
  const lower = value.trim().toLowerCase()
  if (name === 't') return lower.replace(/^#+/, '')
  return lower
}

/** Parses `p`, `e`, `t` (strip leading `#`), and `word` tags normalized to lowercase. */
export function parseMuteTags(tags: readonly (readonly string[])[]): MuteEntries {
  const pubkeys = new Set<string>()
  const events = new Set<string>()
  const hashtags = new Set<string>()
  const words = new Set<string>()

  for (const tag of tags) {
    const name = tag[0]
    const raw = tag[1]
    if (!name || !raw) continue
    const value = normalizeMuteValue(name, raw)
    if (!value) continue

    if (name === 'p') pubkeys.add(value)
    else if (name === 'e') events.add(value)
    else if (name === 't') hashtags.add(value)
    else if (name === 'word') words.add(value)
  }

  return { pubkeys, events, hashtags, words }
}

/** Merges public and private mute entries into a single read-only view without mutating either. */
export function mergeMuteEntries(a: MuteEntries, b: MuteEntries): MuteEntries {
  if (b.pubkeys.size === 0 && b.events.size === 0 && b.hashtags.size === 0 && b.words.size === 0) {
    return a
  }
  if (a.pubkeys.size === 0 && a.events.size === 0 && a.hashtags.size === 0 && a.words.size === 0) {
    return b
  }

  return {
    pubkeys: new Set([...a.pubkeys, ...b.pubkeys]),
    events: new Set([...a.events, ...b.events]),
    hashtags: new Set([...a.hashtags, ...b.hashtags]),
    words: new Set([...a.words, ...b.words]),
  }
}

/**
 * Parses decrypted private NIP-51 `content` (JSON array of tag arrays).
 * Returns `[]` if the plaintext is empty or invalid.
 */
export function parsePrivateMuteTags(plaintext: string): string[][] {
  const trimmed = plaintext.trim()
  if (!trimmed) return []

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (tag): tag is string[] =>
        Array.isArray(tag) &&
        tag.length >= 2 &&
        typeof tag[0] === 'string' &&
        typeof tag[1] === 'string'
    )
  } catch {
    return []
  }
}

/** Removes matching entries of `(name, value)` (case-insensitive) from private tag arrays. */
export function removeFromPrivateMuteTags(
  privateTags: readonly (readonly string[])[],
  name: 'p' | 'e' | 't' | 'word',
  value: string
): { tags: string[][]; changed: boolean } {
  const target = normalizeMuteValue(name, value)
  let changed = false
  const tags: string[][] = []

  for (const tag of privateTags) {
    if (tag[0] === name && tag[1] && normalizeMuteValue(name, tag[1]) === target) {
      changed = true
      continue
    }
    tags.push([...tag])
  }

  return { tags, changed }
}

/**
 * Checks whether an item (video, short, live stream, comment, live chat message, or search hit)
 * matches any muted `p` (pubkey or `liveHostPubkey`), `e` (id), `t` (hashtag), or `word`.
 */
export function isContentMuted(
  item: {
    id?: string
    pubkey?: string
    liveHostPubkey?: string
    tags?: readonly (readonly string[])[]
    text?: string
  },
  muted: MuteEntries
): boolean {
  if (item.pubkey && muted.pubkeys.has(item.pubkey.toLowerCase())) return true
  if (item.liveHostPubkey && muted.pubkeys.has(item.liveHostPubkey.toLowerCase())) return true
  if (item.id && muted.events.has(item.id.toLowerCase())) return true

  if (muted.hashtags.size > 0 && item.tags) {
    for (const tag of item.tags) {
      if (tag[0] === 't' && tag[1]) {
        const normalized = normalizeMuteValue('t', tag[1])
        if (muted.hashtags.has(normalized)) return true
      }
    }
  }

  if (muted.words.size > 0 && item.text) {
    const haystack = item.text.toLowerCase()
    for (const word of muted.words) {
      if (haystack.includes(word)) return true
    }
  }

  return false
}

/** The public authors and events of the given lists; several lists apply as their union. */
export function mutedOf(lists: readonly Pick<NostrEvent, 'tags'>[]): Muted {
  const pubkeys = new Set<string>()
  const events = new Set<string>()
  for (const list of lists) {
    for (const [name, value] of list.tags) {
      if (!value) continue
      if (name === 'p') pubkeys.add(value.toLowerCase())
      else if (name === 'e') events.add(value.toLowerCase())
    }
  }
  return { pubkeys, events }
}

/** True when the comment's author or the comment itself is muted. */
export const isMuted = (comment: { id: string; pubkey: string }, muted: Muted) =>
  muted.pubkeys.has(comment.pubkey.toLowerCase()) || muted.events.has(comment.id.toLowerCase())

/**
 * The next version of a list with one public entry added or removed. Kind 10000 is replaceable:
 * whatever the new event leaves out is gone, so it starts from the current list (null: none
 * yet) and keeps its other tags and its content. `created_at` lands above the current one, or
 * relays would keep the old version.
 */
function edit(
  list: MuteListEvent | null,
  name: 'p' | 'e',
  value: string,
  add: boolean,
  now: number
): EventTemplate {
  const normalized = normalizeMuteValue(name, value)
  const current = list?.tags ?? []
  const matches = (tag: string[]) =>
    tag[0] === name && tag[1] !== undefined && normalizeMuteValue(name, tag[1]) === normalized
  // An entry that is already there keeps its place and its extra fields (relay hints).
  const tags = add
    ? current.some(matches)
      ? current
      : [...current, [name, normalized]]
    : current.filter(tag => !matches(tag))
  return {
    kind: MUTE_LIST_KIND,
    created_at: Math.max(now, (list?.created_at ?? 0) + 1),
    tags: tags.map(tag => [...tag]),
    content: list?.content ?? '',
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

export const muteAuthor = (list: MuteListEvent | null, pubkey: string, now = nowSeconds()) =>
  edit(list, 'p', pubkey, true, now)
export const unmuteAuthor = (list: MuteListEvent | null, pubkey: string, now = nowSeconds()) =>
  edit(list, 'p', pubkey, false, now)
export const muteEvent = (list: MuteListEvent | null, id: string, now = nowSeconds()) =>
  edit(list, 'e', id, true, now)
export const unmuteEvent = (list: MuteListEvent | null, id: string, now = nowSeconds()) =>
  edit(list, 'e', id, false, now)
