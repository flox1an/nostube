import { Observable, type MonoTypeOperatorFunction } from 'rxjs'
import { kinds, type NostrEvent } from 'nostr-tools'

interface DeletionTargets {
  getEvent(id: string): NostrEvent | undefined
  getReplaceable(kind: number, pubkey: string, identifier?: string): NostrEvent | undefined
}

// ponytail: a deletion evicted before its target shows up is lost; raise if that is seen.
const MAX_HELD = 10_000

/**
 * `e` ids and `a` coordinates (`kind:pubkey:d`) a deletion names; the two never collide.
 * A coordinate of another author is no target: only an author deletes their own events.
 */
const targetKeys = (deletion: NostrEvent) =>
  deletion.tags
    .filter(
      tag =>
        tag[1] && (tag[0] === 'e' || (tag[0] === 'a' && tag[1].split(':')[1] === deletion.pubkey))
    )
    .map(tag => tag[1])

/** The keys under which a deletion may name `event`. */
function keysOf(event: NostrEvent) {
  if (!kinds.isReplaceableKind(event.kind) && !kinds.isAddressableKind(event.kind)) {
    return [event.id]
  }
  const d = event.tags.find(tag => tag[0] === 'd')?.[1] ?? ''
  return [event.id, `${event.kind}:${event.pubkey}:${d}`]
}

/** Whether `deletion` deletes `event`, judged without the signature (NIP-09). */
const deletes = (deletion: NostrEvent, event: NostrEvent) =>
  deletion.pubkey === event.pubkey &&
  deletion.created_at >= event.created_at &&
  targetKeys(deletion).some(key => keysOf(event).includes(key))

function stored(store: DeletionTargets, key: string) {
  if (!key.includes(':')) return store.getEvent(key)
  const [kind, pubkey, ...d] = key.split(':')
  return store.getReplaceable(Number(kind), pubkey, d.join(':'))
}

/**
 * Timeline pages carry every deletion of the window, network-wide, and almost none concern a
 * loaded event; verifying each signature dominated scrolling. A deletion is therefore held
 * unverified until an event it deletes (same author, not newer than the deletion) is in the
 * store or arrives, and only then passed on, where the store verifies it before it takes
 * effect. A deletion that cannot delete anything is dropped or never released.
 * Share one operator across all loaders: a deletion may come pages before or after its target.
 * Targets that reach the store by another path (by id, a non-timeline query) do not release it.
 */
export function deferDeletions(store: DeletionTargets): MonoTypeOperatorFunction<NostrEvent> {
  // id + sig: a forged copy with the same id must not shadow the genuine deletion.
  const held = new Map<string, NostrEvent>()
  const byTarget = new Map<string, Set<string>>() // target key -> keys of held deletions
  const heldKey = (deletion: NostrEvent) => deletion.id + deletion.sig

  const release = (deletion: NostrEvent) => {
    const key = heldKey(deletion)
    held.delete(key)
    for (const target of targetKeys(deletion)) {
      const keys = byTarget.get(target)
      keys?.delete(key)
      if (keys?.size === 0) byTarget.delete(target)
    }
  }

  return source =>
    new Observable<NostrEvent>(observer =>
      source.subscribe({
        next: event => {
          if (event.kind !== kinds.EventDeletion) {
            const named = new Set<NostrEvent>()
            for (const target of keysOf(event)) {
              for (const key of byTarget.get(target) ?? []) {
                const deletion = held.get(key)!
                if (deletes(deletion, event)) named.add(deletion)
              }
            }
            named.forEach(release)
            observer.next(event)
            named.forEach(deletion => observer.next(deletion))
            return
          }

          const targets = targetKeys(event)
          const key = heldKey(event)
          if (targets.length === 0 || held.has(key)) return
          const hits = targets.some(target => {
            const found = stored(store, target)
            return found && deletes(event, found)
          })
          if (hits) return observer.next(event)

          held.set(key, event)
          for (const target of targets) {
            const keys = byTarget.get(target) ?? new Set<string>()
            keys.add(key)
            byTarget.set(target, keys)
          }
          if (held.size > MAX_HELD) release(held.values().next().value!)
        },
        error: err => observer.error(err),
        complete: () => observer.complete(),
      })
    )
}
