import { getSeenRelays } from 'applesauce-core/helpers/relays'
import type { NostrEvent } from 'nostr-tools'
import { isAddressableKind } from './video-event'

interface ReactionTarget {
  id: string
  pubkey: string
  kind: number
  identifier?: string
}

// Relay hints are public. Skip credentials and query strings such as access tokens.
function canPublishHint(relay: string): boolean {
  try {
    const url = new URL(relay)
    return (
      (url.protocol === 'wss:' || url.protocol === 'ws:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}

/** NIP-25 for videos and comments. Only advertise a relay that served the target. */
export function buildReactionTags(target: ReactionTarget, event?: NostrEvent): string[][] {
  const { id, pubkey, kind } = target
  const seen = event && getSeenRelays(event)
  const hint = seen && Array.from(seen).find(canPublishHint)
  const tags: string[][] = []
  if (isAddressableKind(kind)) {
    const identifier = event?.tags.find(([name]) => name === 'd')?.[1] ?? target.identifier
    if (identifier !== undefined) {
      tags.push(['a', `${kind}:${pubkey}:${identifier}`, hint ?? '', pubkey])
    }
  }
  tags.push(['e', id, hint ?? '', pubkey])
  tags.push(hint ? ['p', pubkey, hint] : ['p', pubkey])
  tags.push(['k', String(kind)])
  return tags
}
