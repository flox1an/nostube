import { addSeenRelay } from 'applesauce-core/helpers/relays'
import { expect, it } from 'vitest'
import { buildReactionTags } from './reactions'

it.each([1, 1111, 21, 22])('only references the reacted-to event for kind %i', kind => {
  const event = {
    id: 'target',
    kind,
    pubkey: 'author',
    tags: [
      ['d', 'unrelated'],
      ['e', 'root'],
    ],
    content: '',
    created_at: 1,
    sig: '',
  }
  const relay = 'wss://relay.example'
  for (const url of [
    'invalid',
    'https://example.org',
    'wss://relay.example/?token=private',
    relay,
  ]) {
    addSeenRelay(event, url)
  }
  expect(buildReactionTags(event, event)).toEqual([
    ['e', event.id, relay, event.pubkey],
    ['p', event.pubkey, relay],
    ['k', String(kind)],
  ])
})

it('does not invent an address or relay when only the video ID and author are available', () => {
  expect(buildReactionTags({ id: 'video', kind: 34235, pubkey: 'author' })).toEqual([
    ['e', 'video', '', 'author'],
    ['p', 'author'],
    ['k', '34235'],
  ])
})
