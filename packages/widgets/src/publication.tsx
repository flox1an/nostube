import { useSyncExternalStore } from 'react'
import { CONFIRMED_AUTO_EXPIRE_MS } from '@nostube/core/delivery-tracker'

export type PublicationTarget = {
  url: string
  status: 'pending' | 'confirmed' | 'failed' | 'timeout'
  message?: string
  attempts?: number
  nextAttemptAt?: number
}
export type PublicationActivity = {
  id: string
  uploadDraftId?: string
  hidden?: boolean
  label: string
  phase:
    'signing' | 'preparing' | 'uploading' | 'processing' | 'mirroring' | 'publishing' | 'background'
  status: 'pending' | 'success' | 'partial' | 'failed'
  startedAt: number
  updatedAt: number
  confirmedAt?: number
  sessionGeneration: number
  targets?: PublicationTarget[]
  completed?: number
  total?: number
  unit?: 'bytes' | 'files'
  error?: string
  lifetime?: 'browser' | 'server'
  retry?: () => Promise<unknown>
  retryLabel?: string
  cancel?: () => void
  href?: string
}
type ActivityPatch = Partial<Omit<PublicationActivity, 'id' | 'startedAt' | 'sessionGeneration'>>
let activities: PublicationActivity[] = []
let nextId = 0
let sessionGeneration = 0
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

export function getPublicationSessionGeneration(): number {
  return sessionGeneration
}

/**
 * Invalidates the current session on account switch or logout:
 * increments `sessionGeneration` and removes all stale entries immediately.
 */
export function invalidatePublicationSession(): number {
  sessionGeneration++
  if (activities.length > 0) {
    activities = []
    emit()
  }
  return sessionGeneration
}

export function beginPublication(
  activity: Omit<
    PublicationActivity,
    'id' | 'startedAt' | 'updatedAt' | 'status' | 'sessionGeneration'
  >
): string {
  const id = `publication-${++nextId}`
  const now = Date.now()
  activities = [
    ...activities,
    {
      ...activity,
      id,
      startedAt: now,
      updatedAt: now,
      status: 'pending',
      sessionGeneration,
    },
  ]
  emit()
  return id
}
export function updatePublication(id: string, patch: ActivityPatch) {
  const current = activities.find(activity => activity.id === id)
  if (!current) return
  if (current.hidden && patch.status === 'success') {
    activities = activities.filter(activity => activity.id !== id)
    emit()
    return
  }
  const keys = Object.keys(patch) as (keyof ActivityPatch)[]
  const changed = keys.some(key =>
    key === 'targets'
      ? JSON.stringify(patch.targets) !== JSON.stringify(current.targets)
      : patch[key] !== current[key]
  )
  if (!changed) return
  const now = Date.now()
  const progressed = keys.some(key => {
    if (key === 'targets') {
      const states = (targets?: PublicationTarget[]) =>
        targets?.map(target => [target.url, target.status])
      return JSON.stringify(states(patch.targets)) !== JSON.stringify(states(current.targets))
    }
    return ['phase', 'status', 'completed', 'total'].includes(key) && patch[key] !== current[key]
  })
  const nextStatus = patch.status ?? current.status
  const confirmedAt =
    nextStatus === 'success' ? (patch.confirmedAt ?? current.confirmedAt ?? now) : undefined
  activities = activities.map(activity =>
    activity.id === id
      ? {
          ...activity,
          ...patch,
          confirmedAt,
          updatedAt: progressed ? now : activity.updatedAt,
          hidden:
            patch.status === 'partial' ||
            patch.status === 'failed' ||
            patch.targets?.some(target => target.status === 'failed' || target.status === 'timeout')
              ? false
              : activity.hidden,
        }
      : activity
  )
  emit()
}
export function dismissPublication(id: string) {
  activities = activities.flatMap(activity =>
    activity.id !== id
      ? [activity]
      : activity.status === 'pending'
        ? [{ ...activity, hidden: true }]
        : []
  )
  emit()
}

/** Removes all fully confirmed (`status === 'success'`) non-pending activities. */
export function dismissConfirmedPublications(): number {
  const before = activities.length
  activities = activities.filter(activity => activity.status !== 'success')
  const removed = before - activities.length
  if (removed > 0) emit()
  return removed
}

/**
 * Auto-expires only fully confirmed items after `CONFIRMED_AUTO_EXPIRE_MS` (5s).
 * Leaves `pending`, `partial`, and `failed` items intact.
 */
export function expireConfirmedPublications(now = Date.now()): boolean {
  const before = activities.length
  activities = activities.filter(
    activity =>
      !(
        activity.status === 'success' &&
        activity.confirmedAt !== undefined &&
        now - activity.confirmedAt >= CONFIRMED_AUTO_EXPIRE_MS
      )
  )
  const changed = activities.length !== before
  if (changed) emit()
  return changed
}

export function usePublications() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => activities
  )
}
