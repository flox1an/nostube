import { useState, useEffect, useRef, useMemo } from 'react'
import type { ProfileContent } from 'applesauce-core/helpers'
import { getProfileContent } from 'applesauce-core/helpers'
import type { NostrEvent } from 'nostr-tools'
import { PrimalCache } from 'applesauce-extra'
import { useEventStore } from 'applesauce-react/hooks'
import { fetchPeopleResults, SEARCH_SERVICE_URL } from '@/lib/search-client'
import type { PeopleHit } from '@/lib/search-client'
import { useAppContext } from '@/hooks/useAppContext'
import { useSelectedPreset } from '@/hooks/useSelectedPreset'

export interface ProfileResult {
  pubkey: string
  profile: ProfileContent
  /** Present only when the result originated from a Nostr relay fetch. */
  event?: NostrEvent
}

export interface PeopleSearchOptions {
  query: string
  debounceMs?: number
  limit?: number
}

function peopleHitToProfileResult(hit: PeopleHit): ProfileResult {
  return {
    pubkey: hit.pubkey,
    profile: {
      name: hit.name ?? undefined,
      display_name: hit.display_name ?? undefined,
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- the search index still returns username
      username: hit.username ?? undefined,
      about: hit.about ?? undefined,
      picture: hit.picture ?? undefined,
      nip05: hit.nip05 ?? undefined,
      lud16: hit.lud16 ?? undefined,
    },
  }
}

export function usePeopleSearch({ query, debounceMs = 300, limit = 10 }: PeopleSearchOptions) {
  const eventStore = useEventStore()
  const { config } = useAppContext()
  const { selectedPubkey } = useSelectedPreset()
  const primal = useMemo(() => new PrimalCache(), [])

  useEffect(() => () => primal.close(), [primal])

  const [meiliResults, setMeiliResults] = useState<ProfileResult[]>([])
  const [primalResults, setPrimalResults] = useState<ProfileResult[]>([])
  const [loading, setLoading] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const [debouncedQuery, setDebouncedQuery] = useState(query)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), debounceMs)
    return () => clearTimeout(timer)
  }, [query, debounceMs])

  useEffect(() => {
    const trimmed = debouncedQuery.trim()

    if (!trimmed || trimmed.length < 2) {
      setMeiliResults([])
      setPrimalResults([])
      setLoading(false)
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)

    let settled = 0
    const onSettled = () => {
      settled++
      if (settled === 2 && !controller.signal.aborted) setLoading(false)
    }

    fetchPeopleResults(
      trimmed,
      controller.signal,
      config.searchServiceUrl || SEARCH_SERVICE_URL,
      selectedPubkey,
      config.nsfwFilter,
      limit
    )
      .then(result => {
        if (controller.signal.aborted) return
        if (result.ok) {
          setMeiliResults((result.data ?? []).map(peopleHitToProfileResult))
        } else {
          setMeiliResults([])
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setMeiliResults([])
      })
      .finally(onSettled)

    primal
      .userSearch(trimmed)
      .then(events => {
        if (controller.signal.aborted) return
        const results: ProfileResult[] = []
        for (const event of events.slice(0, limit * 2)) {
          eventStore.add(event)
          const profile = getProfileContent(event)
          if (profile) results.push({ pubkey: event.pubkey, profile, event })
        }
        setPrimalResults(results)
      })
      .catch(() => {
        if (!controller.signal.aborted) setPrimalResults([])
      })
      .finally(onSettled)

    return () => controller.abort()
  }, [
    debouncedQuery,
    eventStore,
    primal,
    limit,
    selectedPubkey,
    config.searchServiceUrl,
    config.nsfwFilter,
  ])

  const profiles = useMemo(() => {
    const seen = new Set<string>()
    const merged: ProfileResult[] = []
    for (const r of [...meiliResults, ...primalResults]) {
      if (!seen.has(r.pubkey)) {
        seen.add(r.pubkey)
        merged.push(r)
      }
    }
    return merged
  }, [meiliResults, primalResults])

  return { profiles, loading }
}
