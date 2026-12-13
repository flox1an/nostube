import { describe, expect, it } from 'vitest'
import { Subject } from 'rxjs'
import type { NostrEvent } from 'nostr-tools'
import { deferDeletions } from './deferred-deletions'

const author = 'a'.repeat(64)
const other = 'b'.repeat(64)
const event = (
  id: string,
  kind: number,
  tags: string[][] = [],
  extra: Partial<NostrEvent> = {}
): NostrEvent => ({
  id,
  pubkey: author,
  kind,
  created_at: 10,
  content: '',
  tags,
  sig: 's',
  ...extra,
})

function setup(inStore: NostrEvent[] = []) {
  const store = {
    getEvent: (id: string) => inStore.find(e => e.id === id),
    getReplaceable: (kind: number, pubkey: string, d = '') =>
      inStore.find(
        e =>
          e.kind === kind &&
          e.pubkey === pubkey &&
          (e.tags.find(tag => tag[0] === 'd')?.[1] ?? '') === d
      ),
  }
  const input = new Subject<NostrEvent>()
  const out: string[] = []
  input.pipe(deferDeletions(store)).subscribe(e => out.push(e.id))
  return { input, out }
}

describe('deferDeletions', () => {
  it('drops a deletion that names nothing and holds one whose target is unknown', () => {
    const { input, out } = setup()
    input.next(event('empty', 5))
    input.next(event('unknown', 5, [['e', 'video-1']]))
    expect(out).toEqual([])
  })

  it('passes a deletion at once when its target is already stored', () => {
    const { input, out } = setup([event('video-1', 21)])
    input.next(event('del', 5, [['e', 'video-1']]))
    expect(out).toEqual(['del'])
  })

  it('releases a held deletion right after its target arrives, once', () => {
    const { input, out } = setup()
    const deletion = event('del', 5, [['e', 'video-1']])
    input.next(deletion)
    input.next(deletion) // same deletion from a second relay
    input.next(event('other', 21))
    input.next(event('video-1', 21))
    input.next(event('video-1', 21)) // the video from a second relay
    expect(out).toEqual(['other', 'video-1', 'del', 'video-1'])
  })

  it('matches addressable and replaceable targets by coordinate', () => {
    const { input, out } = setup([event('relays', 10002)])
    input.next(event('del-a', 5, [['a', `34235:${author}:clip`]]))
    input.next(event('del-r', 5, [['a', `10002:${author}:`]]))
    input.next(event('clip', 34235, [['d', 'clip']]))
    expect(out).toEqual(['del-r', 'clip', 'del-a'])
  })

  it('keeps a forged copy of a deletion from shadowing the genuine one', () => {
    const { input, out } = setup()
    input.next(event('del', 5, [['e', 'video-1']], { sig: 'forged' }))
    input.next(event('del', 5, [['e', 'video-1']], { sig: 'genuine' }))
    input.next(event('video-1', 21))
    expect(out).toEqual(['video-1', 'del', 'del'])
  })

  it('never passes on a deletion by someone who does not own the target', () => {
    const { input, out } = setup([event('stored', 21)])
    input.next(event('del-stored', 5, [['e', 'stored']], { pubkey: other }))
    input.next(event('del-a', 5, [['a', `34235:${author}:clip`]], { pubkey: other }))
    input.next(event('del-e', 5, [['e', 'video-1']], { pubkey: other }))
    input.next(event('clip', 34235, [['d', 'clip']]))
    input.next(event('video-1', 21))
    expect(out).toEqual(['clip', 'video-1'])
  })

  it('never passes on a deletion older than its target', () => {
    const { input, out } = setup([event('stored', 21)])
    input.next(event('del-stored', 5, [['e', 'stored']], { created_at: 5 }))
    input.next(event('del-e', 5, [['e', 'video-1']], { created_at: 5 }))
    input.next(event('video-1', 21))
    expect(out).toEqual(['video-1'])
  })
})
