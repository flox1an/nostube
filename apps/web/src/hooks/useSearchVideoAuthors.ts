import { useMemo } from 'react'
import { usePeopleSearch } from '@/lib/usePeopleSearch'
import type { PeopleSearchOptions, ProfileResult } from '@/lib/usePeopleSearch'
import { useAppContext } from '@/hooks/useAppContext'
import { useSelectedPreset } from '@/hooks/useSelectedPreset'
import { useReportedPubkeys } from '@/hooks/useReportedPubkeys'
import { isNSFWAuthor } from '@nostube/core/nsfw-authors'

export type { ProfileResult } from '@/lib/usePeopleSearch'

export function filterPeopleSearchResults<T extends { pubkey: string }>(
  profiles: T[],
  hideNsfw: boolean,
  nsfwPubkeys: string[],
  blockedPubkeys?: Record<string, unknown>
): T[] {
  return profiles.filter(
    profile =>
      !blockedPubkeys?.[profile.pubkey] && (!hideNsfw || !isNSFWAuthor(profile.pubkey, nsfwPubkeys))
  )
}

/**
 * Hook for searching video authors.
 *
 * Fires the nostube-search people index (video authors, ranked by videoCount)
 * and Primal API in parallel. Meili results appear first; Primal fills in
 * pubkeys not already present. Deduplicated by pubkey.
 *
 * @example
 * const { profiles, loading } = useSearchVideoAuthors({ query: 'bitcoin' })
 */
export function useSearchVideoAuthors({
  query,
  debounceMs = 300,
  limit = 10,
}: PeopleSearchOptions): {
  profiles: ProfileResult[]
  loading: boolean
} {
  const { config } = useAppContext()
  const { presetContent } = useSelectedPreset()
  const blockedPubkeys = useReportedPubkeys()
  const hideNsfw = (config.nsfwFilter ?? 'hide') === 'hide'
  const { profiles: results, loading } = usePeopleSearch({ query, debounceMs, limit })

  const profiles = useMemo(
    () =>
      filterPeopleSearchResults(results, hideNsfw, presetContent.nsfwPubkeys, blockedPubkeys).slice(
        0,
        limit
      ),
    [results, limit, hideNsfw, presetContent.nsfwPubkeys, blockedPubkeys]
  )

  return { profiles, loading }
}
