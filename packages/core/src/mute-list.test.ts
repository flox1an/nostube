import { describe, expect, it } from 'vitest'
import {
  isContentMuted,
  isLegacyNip04Ciphertext,
  isMuted,
  mergeMuteEntries,
  muteAuthor,
  muteEvent,
  mutedOf,
  parseMuteTags,
  parsePrivateMuteTags,
  removeFromPrivateMuteTags,
  unmuteAuthor,
  unmuteEvent,
  type MuteListEvent,
} from './mute-list'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const E = 'e'.repeat(64)

const list: MuteListEvent = {
  created_at: 2_000,
  content: 'nip44-encrypted-private-part',
  tags: [
    ['p', A, 'wss://hint.example'],
    ['t', 'spam'],
    ['word', 'scam'],
    ['e', E],
  ],
}

describe('mute list edits', () => {
  it('adds an author and keeps every other tag and the private content', () => {
    const next = muteAuthor(list, B, 1_000)
    expect(next.kind).toBe(10000)
    expect(next.content).toBe(list.content)
    expect(next.tags).toEqual([...list.tags, ['p', B]])
  })

  it('does not add an entry twice and keeps its relay hint', () => {
    expect(muteAuthor(list, A, 1_000).tags).toEqual(list.tags)
    expect(muteEvent(list, E, 1_000).tags).toEqual(list.tags)
  })

  it('removes only the targeted entry', () => {
    expect(unmuteAuthor(list, A, 1_000).tags).toEqual([
      ['t', 'spam'],
      ['word', 'scam'],
      ['e', E],
    ])
    expect(unmuteEvent(list, E, 1_000).tags).toEqual(list.tags.slice(0, 3))
    // An event id equal to a muted pubkey is a different entry.
    expect(unmuteEvent(list, A, 1_000).tags).toEqual(list.tags)
  })

  it('dates the new version after the current one, even with a clock behind it', () => {
    expect(muteAuthor(list, B, 1_000).created_at).toBe(2_001)
    expect(muteAuthor(list, B, 5_000).created_at).toBe(5_000)
  })

  it('starts a list when there is none', () => {
    expect(muteEvent(null, E, 1_000)).toEqual({
      kind: 10000,
      created_at: 1_000,
      tags: [['e', E]],
      content: '',
    })
  })
})

describe('mutedOf / isMuted', () => {
  it('applies the union of several lists, by author or by comment id', () => {
    const muted = mutedOf([list, { tags: [['p', B]] }])
    expect(isMuted({ id: 'x', pubkey: A }, muted)).toBe(true)
    expect(isMuted({ id: 'x', pubkey: B }, muted)).toBe(true)
    expect(isMuted({ id: E, pubkey: 'c'.repeat(64) }, muted)).toBe(true)
    expect(isMuted({ id: 'x', pubkey: 'c'.repeat(64) }, muted)).toBe(false)
  })
})

describe('private & full NIP-51 mute entries', () => {
  it('detects legacy NIP-04 ciphertext', () => {
    expect(isLegacyNip04Ciphertext('abc==?iv=xyz==')).toBe(true)
    expect(isLegacyNip04Ciphertext('nip44payloadwithoutiv')).toBe(false)
  })

  it('parses and normalizes p, e, t (strips #), and word to lowercase', () => {
    const entries = parseMuteTags([
      ['p', A.toUpperCase()],
      ['e', E.toUpperCase()],
      ['t', '#Spam'],
      ['word', 'ScAm'],
    ])
    expect(entries.pubkeys.has(A)).toBe(true)
    expect(entries.events.has(E)).toBe(true)
    expect(entries.hashtags.has('spam')).toBe(true)
    expect(entries.words.has('scam')).toBe(true)
  })

  it('parses private mute JSON tags and removes targeted entry case-insensitively', () => {
    const privateTags = parsePrivateMuteTags(
      JSON.stringify([
        ['p', A.toUpperCase()],
        ['t', '#Noise'],
        ['word', 'Crypto'],
      ])
    )
    expect(privateTags).toHaveLength(3)

    const updated = removeFromPrivateMuteTags(privateTags, 'p', A)
    expect(updated.changed).toBe(true)
    expect(updated.tags).toEqual([
      ['t', '#Noise'],
      ['word', 'Crypto'],
    ])

    const unchanged = removeFromPrivateMuteTags(updated.tags, 'p', B)
    expect(unchanged.changed).toBe(false)
    expect(unchanged.tags).toEqual(updated.tags)
  })

  it('merges public and private entries without mutating either', () => {
    const pub = parseMuteTags([['p', A]])
    const priv = parseMuteTags([
      ['p', B],
      ['t', 'ads'],
      ['word', 'giveaway'],
    ])
    const merged = mergeMuteEntries(pub, priv)

    expect(pub.pubkeys.has(B)).toBe(false)
    expect(merged.pubkeys.has(A)).toBe(true)
    expect(merged.pubkeys.has(B)).toBe(true)
    expect(merged.hashtags.has('ads')).toBe(true)
    expect(merged.words.has('giveaway')).toBe(true)
  })

  it('filters videos, live streams (liveHostPubkey), hashtags, and words case-insensitively', () => {
    const muted = parseMuteTags([
      ['p', A],
      ['e', E],
      ['t', 'spam'],
      ['word', 'scam'],
    ])

    expect(isContentMuted({ pubkey: A.toUpperCase() }, muted)).toBe(true)
    expect(isContentMuted({ pubkey: B, liveHostPubkey: A }, muted)).toBe(true)
    expect(isContentMuted({ id: E.toUpperCase(), pubkey: B }, muted)).toBe(true)
    expect(isContentMuted({ pubkey: B, tags: [['t', '#SPAM']] }, muted)).toBe(true)
    expect(isContentMuted({ pubkey: B, text: 'Huge SCAM alert!' }, muted)).toBe(true)
    expect(isContentMuted({ pubkey: B, tags: [['t', 'nostr']], text: 'Great video' }, muted)).toBe(
      false
    )
  })
})
