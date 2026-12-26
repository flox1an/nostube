/**
 * Pure, side-effect-free outgoing event delivery tracker.
 * Mirrors the cross-client spec (OUTGOING_DELIVERY_SPEC.md) with zero network or UI dependencies.
 */
import type { NostrEvent } from 'nostr-tools'

export const CONFIRMED_AUTO_EXPIRE_MS = 5_000
export const TOTAL_SEND_TIMEOUT_MS = 8_000

export type RelayDeliveryState =
  | { kind: 'pending' }
  | { kind: 'confirmed' }
  | { kind: 'rejected'; reason: string }
  | { kind: 'timeout' }
  | { kind: 'failed'; reason: string }

export const isRelayConfirmed = (state: RelayDeliveryState): boolean => state.kind === 'confirmed'
export const isRelayPending = (state: RelayDeliveryState): boolean => state.kind === 'pending'

export type OperationPhase =
  | { kind: 'signing' }
  | { kind: 'sending' }
  | { kind: 'confirmed' }
  | { kind: 'partial_failure' }
  | { kind: 'failed'; reason?: string }
  | { kind: 'rejected'; reason: string }
  | { kind: 'timeout' }
  | { kind: 'cancelled' }

export type SignFailureReason =
  | { kind: 'rejected'; reason?: string }
  | { kind: 'timeout' }
  | { kind: 'cancelled' }
  | { kind: 'account_changed' }
  | { kind: 'permission_missing'; permission: string }
  | { kind: 'verification_failed'; reason?: string }
  | { kind: 'failed'; reason: string }

export interface RelayDeliveryStatus {
  relayUrl: string
  state: RelayDeliveryState
  attempts: number
}

export interface DeliveryOperation {
  key: string
  action: string
  eventId: string | null
  signedEvent: NostrEvent | null
  phase: OperationPhase
  relays: RelayDeliveryStatus[]
  sessionGeneration: number
  seq: number
  confirmedAt: number | null
}

export interface DeliverySummary {
  inFlight: number
  problems: number
  confirmed: number
}

/** True when at least one target relay confirmed the signed event. */
export const isOperationConfirmed = (op: DeliveryOperation): boolean =>
  op.relays.some(r => isRelayConfirmed(r.state))

/** Unconfirmed relay URLs that should be targeted on explicit retry. */
export const getRetryTargets = (op: DeliveryOperation): string[] =>
  op.relays.filter(r => !isRelayConfirmed(r.state)).map(r => r.relayUrl)

/** Count of relays that have not yet confirmed. */
export const getUnresolvedCount = (op: DeliveryOperation): number =>
  op.relays.filter(r => !isRelayConfirmed(r.state)).length

/** True while the operation is actively signing or sending. */
export const isOperationInFlight = (phase: OperationPhase): boolean =>
  phase.kind === 'signing' || phase.kind === 'sending'

/**
 * Pure phase computation matching OUTGOING_DELIVERY_SPEC.md §3 precedence:
 * 1. empty relays -> failed
 * 2. all confirmed -> confirmed
 * 3. any pending -> sending
 * 4. some confirmed -> partial_failure
 * 5. all timeout -> timeout
 * 6. all rejected -> rejected (first reason)
 * 7. otherwise -> failed
 */
export function computeOperationPhase(relays: readonly RelayDeliveryStatus[]): OperationPhase {
  if (relays.length === 0) return { kind: 'failed' }

  const confirmedCount = relays.filter(r => r.state.kind === 'confirmed').length
  if (confirmedCount === relays.length) return { kind: 'confirmed' }

  const pendingCount = relays.filter(r => r.state.kind === 'pending').length
  if (pendingCount > 0) return { kind: 'sending' }

  if (confirmedCount > 0) return { kind: 'partial_failure' }

  if (relays.every(r => r.state.kind === 'timeout')) return { kind: 'timeout' }

  if (relays.every(r => r.state.kind === 'rejected')) {
    const first = relays[0].state as { kind: 'rejected'; reason: string }
    return { kind: 'rejected', reason: first.reason }
  }

  return { kind: 'failed' }
}

/**
 * Deferred completion callbacks keyed by `(opKey, eventId)`.
 * Ensures post-publish UI updates run at most once and only when the matching signed event
 * reaches at least one relay.
 */
export class UnfinishedCallbacks<F> {
  private readonly entries = new Map<string, { eventId: string; callback: F }>()

  keep(key: string, eventId: string, callback: F): void {
    this.entries.set(key, { eventId, callback })
  }

  take(key: string, eventId: string): F | undefined {
    const entry = this.entries.get(key)
    if (!entry || entry.eventId !== eventId) return undefined
    this.entries.delete(key)
    return entry.callback
  }

  forget(key: string): void {
    this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }
}

/**
 * In-memory outgoing delivery tracker.
 * Retries are always explicit, reuse the exact signed event, and target only unconfirmed relays.
 */
export class DeliveryTracker {
  private readonly operations = new Map<string, DeliveryOperation>()
  private readonly inFlightKeys = new Set<string>()
  private nextSeq = 1

  beginSigning(key: string, action: string, sessionGeneration: number): boolean {
    if (this.inFlightKeys.has(key)) return false

    this.inFlightKeys.add(key)
    this.operations.set(key, {
      key,
      action,
      eventId: null,
      signedEvent: null,
      phase: { kind: 'signing' },
      relays: [],
      sessionGeneration,
      seq: this.nextSeq++,
      confirmedAt: null,
    })
    return true
  }

  recordSigningFailure(key: string, failure: SignFailureReason): void {
    const op = this.operations.get(key)
    this.inFlightKeys.delete(key)
    if (!op) return

    let phase: OperationPhase
    switch (failure.kind) {
      case 'account_changed':
      case 'cancelled':
        phase = { kind: 'cancelled' }
        break
      case 'permission_missing':
        phase = { kind: 'rejected', reason: `missing permission: ${failure.permission}` }
        break
      case 'rejected':
        phase = { kind: 'rejected', reason: failure.reason ?? 'Rejected by signer' }
        break
      case 'timeout':
        phase = { kind: 'timeout' }
        break
      case 'verification_failed':
        phase = { kind: 'failed', reason: failure.reason ?? 'Verification failed' }
        break
      case 'failed':
        phase = { kind: 'failed', reason: failure.reason }
        break
    }

    this.operations.set(key, { ...op, phase, confirmedAt: null })
  }

  attachSigned(
    key: string,
    event: NostrEvent,
    relayUrls: readonly string[]
  ): { ok: true } | { ok: false; reason: string } {
    const op = this.operations.get(key)
    if (!op) return { ok: false, reason: `Unknown delivery operation: ${key}` }

    const uniqueRelays = Array.from(new Set(relayUrls.map(u => u.trim()).filter(Boolean)))
    if (uniqueRelays.length === 0) {
      this.inFlightKeys.delete(key)
      this.operations.set(key, {
        ...op,
        eventId: event.id,
        signedEvent: event,
        relays: [],
        phase: { kind: 'failed', reason: 'No target relays' },
        confirmedAt: null,
      })
      return { ok: false, reason: 'No target relays' }
    }

    this.inFlightKeys.add(key)
    this.operations.set(key, {
      ...op,
      eventId: event.id,
      signedEvent: event,
      relays: uniqueRelays.map(relayUrl => ({
        relayUrl,
        state: { kind: 'pending' },
        attempts: 1,
      })),
      phase: { kind: 'sending' },
      confirmedAt: null,
    })
    return { ok: true }
  }

  recordRelayResult(
    key: string,
    relayUrl: string,
    state: RelayDeliveryState,
    now = Date.now()
  ): void {
    const op = this.operations.get(key)
    if (!op) return

    const relays = op.relays.map(entry =>
      entry.relayUrl === relayUrl ? { ...entry, state } : entry
    )
    const phase = computeOperationPhase(relays)
    const confirmedAt = phase.kind === 'confirmed' ? (op.confirmedAt ?? now) : null

    if (!relays.some(r => isRelayPending(r.state))) {
      this.inFlightKeys.delete(key)
    }

    this.operations.set(key, { ...op, relays, phase, confirmedAt })
  }

  prepareRetry(key: string): { signedEvent: NostrEvent; targets: string[] } | null {
    const op = this.operations.get(key)
    if (!op || !op.signedEvent || this.inFlightKeys.has(key)) return null

    const targets = getRetryTargets(op)
    if (targets.length === 0) return null

    const relays = op.relays.map(entry =>
      isRelayConfirmed(entry.state)
        ? entry
        : {
            ...entry,
            state: { kind: 'pending' } as RelayDeliveryState,
            attempts: entry.attempts + 1,
          }
    )

    this.inFlightKeys.add(key)
    this.operations.set(key, {
      ...op,
      relays,
      phase: { kind: 'sending' },
      confirmedAt: null,
    })

    return { signedEvent: op.signedEvent, targets }
  }

  dismiss(key: string): boolean {
    if (this.inFlightKeys.has(key)) return false
    return this.operations.delete(key)
  }

  dismissConfirmed(): number {
    let removed = 0
    for (const [key, op] of this.operations) {
      if (!this.inFlightKeys.has(key) && op.phase.kind === 'confirmed') {
        this.operations.delete(key)
        removed++
      }
    }
    return removed
  }

  expireConfirmed(now = Date.now()): boolean {
    let removed = false
    for (const [key, op] of this.operations) {
      if (
        !this.inFlightKeys.has(key) &&
        op.confirmedAt !== null &&
        now - op.confirmedAt >= CONFIRMED_AUTO_EXPIRE_MS
      ) {
        this.operations.delete(key)
        removed = true
      }
    }
    return removed
  }

  invalidateGeneration(currentGeneration: number): void {
    for (const [key, op] of this.operations) {
      if (op.sessionGeneration !== currentGeneration) {
        this.operations.delete(key)
        this.inFlightKeys.delete(key)
      }
    }
  }

  getOperation(key: string): DeliveryOperation | undefined {
    return this.operations.get(key)
  }

  allOperations(): DeliveryOperation[] {
    return Array.from(this.operations.values()).sort((a, b) => b.seq - a.seq)
  }

  unconfirmedOperations(): DeliveryOperation[] {
    return this.allOperations().filter(op => !isOperationConfirmed(op))
  }

  summary(): DeliverySummary {
    let inFlight = 0
    let problems = 0
    let confirmed = 0
    for (const op of this.operations.values()) {
      if (isOperationInFlight(op.phase)) inFlight++
      else if (op.phase.kind === 'confirmed') confirmed++
      else problems++
    }
    return { inFlight, problems, confirmed }
  }

  isEmpty(): boolean {
    return this.operations.size === 0
  }
}

/** Maps logical operation key patterns (§4) to action labels. */
export function deliveryActionLabel(key: string): string {
  if (key.startsWith('follow:')) return 'Subscribe'
  if (key.startsWith('react:')) return 'Reaction'
  if (key.startsWith('comment:')) return 'Comment'
  if (key.startsWith('chat:')) return 'Live chat'
  if (key.startsWith('playlist:')) return 'Playlist'
  if (key.startsWith('report:')) return 'Report'
  return 'Action'
}
