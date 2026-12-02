import { useMemo } from 'react'
import { usePeopleSearch } from '@/lib/usePeopleSearch'
import type { PeopleSearchOptions, ProfileResult } from '@/lib/usePeopleSearch'

export type { ProfileResult } from '@/lib/usePeopleSearch'

/**
 * Hook for searching user profiles.
 *
 * Fires the nostube-search people index and Primal API in parallel.
 * Meili results appear first (video authors with ranking); Primal fills in
 * any pubkeys not already in the meili results. Deduplicated by pubkey.
 *
 * @example
 * const { profiles, loading } = useSearchProfiles({ query: 'fiatjaf' })
 */
export function useSearchProfiles({ query, debounceMs = 300, limit = 10 }: PeopleSearchOptions): {
  profiles: ProfileResult[]
  loading: boolean
} {
  const { profiles: results, loading } = usePeopleSearch({ query, debounceMs, limit })
  const profiles = useMemo(() => results.slice(0, limit), [results, limit])
  return { profiles, loading }
}
