import { describe, expect, it, vi } from 'vitest'
import type { NostrEvent } from 'nostr-tools'
import {
  CONFIRMED_AUTO_EXPIRE_MS,
  deliveryActionLabel,
  DeliveryTracker,
  getRetryTargets,
  isOperationConfirmed,
  UnfinishedCallbacks,
} from './delivery-tracker'

const makeEvent = (id = 'evt-1'): NostrEvent => ({
  id,
  kind: 1111,
  pubkey: 'pub',
  created_at: 100,
  tags: [],
  content: 'hello',
  sig: 'sig',
})

describe('DeliveryTracker', () => {
  it('handles 3 relays with 1 confirmed, 1 failed, 1 timeout as partial_failure and retries only unconfirmed', () => {
    const tracker = new DeliveryTracker()
    const event = makeEvent('evt-partial')

    expect(tracker.beginSigning('comment:v1', 'comment', 1)).toBe(true)
    expect(tracker.attachSigned('comment:v1', event, ['wss://a', 'wss://b', 'wss://c']).ok).toBe(
      true
    )

    tracker.recordRelayResult('comment:v1', 'wss://a', { kind: 'confirmed' }, 1000)
    tracker.recordRelayResult(
      'comment:v1',
      'wss://b',
      { kind: 'failed', reason: 'socket closed' },
      1000
    )
    tracker.recordRelayResult('comment:v1', 'wss://c', { kind: 'timeout' }, 1000)

    const op = tracker.getOperation('comment:v1')!
    expect(isOperationConfirmed(op)).toBe(true)
    expect(op.phase.kind).toBe('partial_failure')
    expect(getRetryTargets(op)).toEqual(['wss://b', 'wss://c'])

    const retry = tracker.prepareRetry('comment:v1')!
    expect(retry.signedEvent.id).toBe('evt-partial')
    expect(retry.targets).toEqual(['wss://b', 'wss://c'])

    const afterRetry = tracker.getOperation('comment:v1')!
    expect(afterRetry.phase.kind).toBe('sending')
    expect(afterRetry.relays).toEqual([
      { relayUrl: 'wss://a', state: { kind: 'confirmed' }, attempts: 1 },
      { relayUrl: 'wss://b', state: { kind: 'pending' }, attempts: 2 },
      { relayUrl: 'wss://c', state: { kind: 'pending' }, attempts: 2 },
    ])
  })

  it('ignores duplicate beginSigning for an in-flight key', () => {
    const tracker = new DeliveryTracker()
    expect(tracker.beginSigning('react:v1', 'react', 1)).toBe(true)
    expect(tracker.beginSigning('react:v1', 'react', 1)).toBe(false)
  })

  it('maps signer failures to the right phase and releases the in-flight lock', () => {
    const tracker = new DeliveryTracker()

    tracker.beginSigning('k1', 'comment', 1)
    tracker.recordSigningFailure('k1', { kind: 'account_changed' })
    expect(tracker.getOperation('k1')?.phase).toEqual({ kind: 'cancelled' })

    tracker.beginSigning('k2', 'comment', 1)
    tracker.recordSigningFailure('k2', { kind: 'permission_missing', permission: 'nip44_encrypt' })
    expect(tracker.getOperation('k2')?.phase).toEqual({
      kind: 'rejected',
      reason: 'missing permission: nip44_encrypt',
    })

    tracker.beginSigning('k3', 'comment', 1)
    tracker.recordSigningFailure('k3', { kind: 'timeout' })
    expect(tracker.getOperation('k3')?.phase).toEqual({ kind: 'timeout' })

    // Lock released: retry signing works
    expect(tracker.beginSigning('k1', 'comment', 1)).toBe(true)
  })

  it('keeps all-failed operations in unconfirmedOperations and allows prepareRetry', () => {
    const tracker = new DeliveryTracker()
    const event = makeEvent('evt-fail')

    tracker.beginSigning('comment:v2', 'comment', 1)
    tracker.attachSigned('comment:v2', event, ['wss://r1', 'wss://r2'])
    tracker.recordRelayResult('comment:v2', 'wss://r1', { kind: 'rejected', reason: 'blocked' })
    tracker.recordRelayResult('comment:v2', 'wss://r2', { kind: 'rejected', reason: 'rate limit' })

    const op = tracker.getOperation('comment:v2')!
    expect(op.phase).toEqual({ kind: 'rejected', reason: 'blocked' })
    expect(tracker.unconfirmedOperations().map(o => o.key)).toEqual(['comment:v2'])
    expect(tracker.prepareRetry('comment:v2')?.signedEvent.id).toBe('evt-fail')
  })

  it('invalidates stale session generations while preserving current generation', () => {
    const tracker = new DeliveryTracker()
    tracker.beginSigning('old', 'comment', 1)
    tracker.beginSigning('new', 'comment', 2)

    tracker.invalidateGeneration(2)
    expect(tracker.getOperation('old')).toBeUndefined()
    expect(tracker.getOperation('new')).toBeDefined()
    // Old key unlocked
    expect(tracker.beginSigning('old', 'comment', 2)).toBe(true)
  })

  it('sorts allOperations newest-first, refuses dismissing in-flight, and dismisses confirmed', () => {
    const tracker = new DeliveryTracker()
    tracker.beginSigning('first', 'comment', 1)
    tracker.attachSigned('first', makeEvent('e1'), ['wss://a'])
    tracker.recordRelayResult('first', 'wss://a', { kind: 'confirmed' }, 1000)

    tracker.beginSigning('second', 'react', 1)
    expect(tracker.allOperations().map(o => o.key)).toEqual(['second', 'first'])
    expect(tracker.dismiss('second')).toBe(false)
    expect(tracker.dismissConfirmed()).toBe(1)
    expect(tracker.getOperation('first')).toBeUndefined()
    expect(tracker.getOperation('second')).toBeDefined()
  })

  it('summarizes inFlight, problems, and confirmed counts accurately', () => {
    const tracker = new DeliveryTracker()
    tracker.beginSigning('s1', 'comment', 1)

    tracker.beginSigning('ok', 'react', 1)
    tracker.attachSigned('ok', makeEvent('e2'), ['wss://a'])
    tracker.recordRelayResult('ok', 'wss://a', { kind: 'confirmed' }, 1000)

    tracker.beginSigning('bad', 'react', 1)
    tracker.attachSigned('bad', makeEvent('e3'), ['wss://a', 'wss://b'])
    tracker.recordRelayResult('bad', 'wss://a', { kind: 'confirmed' }, 1000)
    tracker.recordRelayResult('bad', 'wss://b', { kind: 'timeout' }, 1000)

    expect(tracker.summary()).toEqual({ inFlight: 1, problems: 1, confirmed: 1 })
  })

  it('auto-expires only fully confirmed items after 5 seconds', () => {
    const tracker = new DeliveryTracker()
    tracker.beginSigning('ok', 'react', 1)
    tracker.attachSigned('ok', makeEvent('e1'), ['wss://a'])
    tracker.recordRelayResult('ok', 'wss://a', { kind: 'confirmed' }, 1000)

    tracker.beginSigning('partial', 'comment', 1)
    tracker.attachSigned('partial', makeEvent('e2'), ['wss://a', 'wss://b'])
    tracker.recordRelayResult('partial', 'wss://a', { kind: 'confirmed' }, 1000)
    tracker.recordRelayResult('partial', 'wss://b', { kind: 'timeout' }, 1000)

    expect(tracker.expireConfirmed(1000 + CONFIRMED_AUTO_EXPIRE_MS - 1)).toBe(false)
    expect(tracker.getOperation('ok')).toBeDefined()

    expect(tracker.expireConfirmed(1000 + CONFIRMED_AUTO_EXPIRE_MS)).toBe(true)
    expect(tracker.getOperation('ok')).toBeUndefined()
    expect(tracker.getOperation('partial')).toBeDefined()
  })

  it('maps key prefixes to action labels', () => {
    expect(deliveryActionLabel('follow:abc')).toBe('Subscribe')
    expect(deliveryActionLabel('react:v1')).toBe('Reaction')
    expect(deliveryActionLabel('comment:v1')).toBe('Comment')
    expect(deliveryActionLabel('chat:addr')).toBe('Live chat')
    expect(deliveryActionLabel('playlist:id')).toBe('Playlist')
    expect(deliveryActionLabel('report:id')).toBe('Report')
    expect(deliveryActionLabel('other:id')).toBe('Action')
  })
})

describe('UnfinishedCallbacks', () => {
  it('runs at most once, matches exact (key, eventId), and clears on forget', () => {
    const store = new UnfinishedCallbacks<() => void>()
    const cb = vi.fn()

    store.keep('k', 'e1', cb)
    expect(store.take('k', 'e2')).toBeUndefined()
    const taken = store.take('k', 'e1')
    expect(taken).toBe(cb)
    taken?.()
    expect(cb).toHaveBeenCalledOnce()
    expect(store.take('k', 'e1')).toBeUndefined()

    store.keep('k', 'e3', cb)
    store.forget('k')
    expect(store.take('k', 'e3')).toBeUndefined()
  })
})
