import { describe, expect, it } from 'vitest'
import {
  authorContentRelays,
  buildNip65Tags,
  channelLiveBannerRelays,
  commentPublishRelays,
  commentReadRelays,
  isLoopbackRelayHost,
  nip65ListsEqual,
  normalizePrivateRelayUrl,
  normalizePublicRelayUrl,
  ownContentPublishRelays,
  ownListPublishRelays,
  parseNip65RelayConfigs,
  privateListRelays,
  reactionPublishRelays,
  zapRequestRelays,
} from './outbox-router'

describe('relay URL normalization', () => {
  it('identifies loopback hosts', () => {
    expect(isLoopbackRelayHost('127.0.0.1')).toBe(true)
    expect(isLoopbackRelayHost('localhost')).toBe(true)
    expect(isLoopbackRelayHost('::1')).toBe(true)
    expect(isLoopbackRelayHost('[::1]')).toBe(true)
    expect(isLoopbackRelayHost('relay.nostu.be')).toBe(false)
  })

  it('normalizes public relay URLs and rejects loopback and ws://', () => {
    expect(normalizePublicRelayUrl('  wss://relay.nostu.be/// ')).toBe('wss://relay.nostu.be')
    expect(normalizePublicRelayUrl('ws://relay.nostu.be')).toBeNull()
    expect(normalizePublicRelayUrl('wss://127.0.0.1:8080')).toBeNull()
    expect(normalizePublicRelayUrl('wss://localhost:7777')).toBeNull()
    expect(normalizePublicRelayUrl('ws://127.0.0.1:8080')).toBeNull()
    expect(normalizePublicRelayUrl('https://relay.nostu.be')).toBeNull()
    expect(normalizePublicRelayUrl('')).toBeNull()
  })

  it('normalizes private relay URLs allowing wss:// and loopback ws://', () => {
    expect(normalizePrivateRelayUrl('wss://private.example.com/')).toBe('wss://private.example.com')
    expect(normalizePrivateRelayUrl('ws://127.0.0.1:4869/')).toBe('ws://127.0.0.1:4869')
    expect(normalizePrivateRelayUrl('ws://localhost:7777')).toBe('ws://localhost:7777')
    expect(normalizePrivateRelayUrl('ws://[::1]:7777/')).toBe('ws://[::1]:7777')
    expect(normalizePrivateRelayUrl('ws://remote.example.com:7777')).toBeNull()
    expect(normalizePrivateRelayUrl('http://127.0.0.1:7777')).toBeNull()
  })
})

describe('NIP-65 codec', () => {
  it('encodes read+write without marker, read-only with read, write-only with write', () => {
    const tags = buildNip65Tags([
      { url: 'wss://both.example/', read: true, write: true },
      { url: 'wss://read.example', read: true, write: false },
      { url: 'wss://write.example', read: false, write: true },
    ])

    expect(tags).toEqual([
      ['r', 'wss://both.example'],
      ['r', 'wss://read.example', 'read'],
      ['r', 'wss://write.example', 'write'],
    ])
  })

  it('drops entries with !read && !write and excludes loopback hosts', () => {
    const tags = buildNip65Tags([
      { url: 'wss://disabled.example', read: false, write: false },
      { url: 'ws://127.0.0.1:4869', read: true, write: true },
      { url: 'wss://localhost:7777', read: true, write: true },
      { url: 'wss://[::1]:7777', read: true, write: true },
      { url: 'wss://valid.example/', read: true, write: false },
    ])

    expect(tags).toEqual([['r', 'wss://valid.example', 'read']])
  })

  it('deduplicates by normalized URL merging flags with OR', () => {
    const tags = buildNip65Tags([
      { url: 'wss://dup.example', read: true, write: false },
      { url: 'wss://dup.example///', read: false, write: true },
    ])

    expect(tags).toEqual([['r', 'wss://dup.example']])
  })

  it('round-trips buildNip65Tags -> parseNip65RelayConfigs identically', () => {
    const input = [
      { url: 'wss://both.example', read: true, write: true },
      { url: 'wss://inbox.example', read: true, write: false },
      { url: 'wss://outbox.example', read: false, write: true },
    ]
    const roundTripped = parseNip65RelayConfigs(buildNip65Tags(input))
    expect(roundTripped).toEqual(input)
    expect(nip65ListsEqual(input, [...roundTripped].reverse())).toBe(true)
  })
})

describe('OutboxRouter', () => {
  it('authorContentRelays prioritizes author outbox before hint and feed relays', () => {
    const relays = authorContentRelays({
      authorOutbox: ['wss://a-out-1.ex', 'wss://a-out-2.ex'],
      hintRelays: ['wss://hint.ex'],
      feedReadRelays: ['wss://feed.ex', 'wss://a-out-1.ex'],
    })
    expect(relays).toEqual([
      'wss://a-out-1.ex',
      'wss://a-out-2.ex',
      'wss://hint.ex',
      'wss://feed.ex',
    ])
  })

  it('channelLiveBannerRelays puts feed relays before author outbox', () => {
    const relays = channelLiveBannerRelays({
      feedReadRelays: ['wss://feed.ex'],
      authorOutbox: ['wss://out.ex'],
    })
    expect(relays).toEqual(['wss://feed.ex', 'wss://out.ex'])
  })

  it('commentReadRelays prioritizes video source relay and author inbox', () => {
    const relays = commentReadRelays({
      videoSourceRelays: ['wss://src.ex'],
      authorInbox: ['wss://in1.ex', 'wss://in2.ex'],
      feedReadRelays: ['wss://feed.ex'],
      authorOutbox: ['wss://out1.ex', 'wss://out2.ex', 'wss://out3.ex'],
    })
    expect(relays).toEqual([
      'wss://src.ex',
      'wss://in1.ex',
      'wss://in2.ex',
      'wss://feed.ex',
      'wss://out1.ex',
      'wss://out2.ex',
    ])
  })

  it('commentPublishRelays includes outbox, inboxes, source, and private relays in priority order', () => {
    const relays = commentPublishRelays({
      ownOutbox: ['wss://me-out.ex'],
      configuredWriteRelays: ['wss://cfg-w.ex'],
      authorInbox: ['wss://author-in.ex'],
      replyToAuthorInbox: ['wss://reply-in.ex'],
      mentionedInboxes: [['wss://m1-in1.ex', 'wss://m1-in2.ex', 'wss://m1-in3.ex']],
      videoSourceRelays: ['wss://src.ex'],
      privateRelays: ['ws://127.0.0.1:4869'],
    })
    expect(relays).toEqual([
      'wss://me-out.ex',
      'wss://cfg-w.ex',
      'wss://author-in.ex',
      'wss://reply-in.ex',
      'wss://m1-in1.ex',
      'wss://m1-in2.ex',
      'wss://src.ex',
      'ws://127.0.0.1:4869',
    ])
  })

  it('reactionPublishRelays respects priority order and caps at 10', () => {
    const relays = reactionPublishRelays({
      configuredWriteRelays: ['wss://w.ex'],
      ownOutbox: ['wss://own.ex'],
      recipientInbox: ['wss://rin.ex'],
      videoSourceRelays: ['wss://src.ex'],
      recipientOutbox: ['wss://rout.ex'],
    })
    expect(relays).toEqual([
      'wss://w.ex',
      'wss://own.ex',
      'wss://rin.ex',
      'wss://src.ex',
      'wss://rout.ex',
    ])
  })

  it('zapRequestRelays prioritizes live relays, recipient inbox, video source, and own/default relays', () => {
    const relays = zapRequestRelays({
      liveRelays: ['wss://live.ex'],
      recipientInbox: ['wss://rin.ex'],
      videoSourceRelays: ['wss://src.ex'],
      configuredWriteRelays: ['wss://w.ex'],
      ownOutbox: ['wss://own.ex'],
      recipientOutbox: ['wss://rout.ex'],
      defaultZapRelays: ['wss://zap.ex'],
    })
    expect(relays).toEqual([
      'wss://live.ex',
      'wss://rin.ex',
      'wss://src.ex',
      'wss://w.ex',
      'wss://own.ex',
      'wss://rout.ex',
      'wss://zap.ex',
    ])
  })

  it('ownContentPublishRelays includes private relays for personal backup', () => {
    expect(
      ownContentPublishRelays({
        ownOutbox: ['wss://out.ex'],
        configuredWriteRelays: ['wss://w.ex'],
        privateRelays: ['ws://127.0.0.1:4869'],
      })
    ).toEqual(['wss://out.ex', 'wss://w.ex', 'ws://127.0.0.1:4869'])
  })

  it('ownListPublishRelays includes previous relays and metadata relays', () => {
    expect(
      ownListPublishRelays({
        ownOutbox: ['wss://new.ex'],
        previousRelays: ['wss://old.ex'],
        configuredWriteRelays: ['wss://w.ex'],
        privateRelays: ['ws://127.0.0.1:4869'],
        metadataRelays: ['wss://purplepag.es'],
      })
    ).toEqual([
      'wss://new.ex',
      'wss://old.ex',
      'wss://w.ex',
      'ws://127.0.0.1:4869',
      'wss://purplepag.es',
    ])
  })

  it('privateListRelays prioritizes private relays including loopback ahead of public relays', () => {
    expect(
      privateListRelays({
        privateRelays: ['ws://127.0.0.1:4869', 'wss://private.ex'],
        ownOutbox: ['wss://out.ex'],
        ownInbox: ['wss://in.ex'],
        configuredReadRelays: ['wss://r.ex'],
        configuredWriteRelays: ['wss://w.ex'],
        metadataRelays: ['wss://purplepag.es'],
      })
    ).toEqual([
      'ws://127.0.0.1:4869',
      'wss://private.ex',
      'wss://out.ex',
      'wss://in.ex',
      'wss://r.ex',
      'wss://w.ex',
      'wss://purplepag.es',
    ])
  })
})
