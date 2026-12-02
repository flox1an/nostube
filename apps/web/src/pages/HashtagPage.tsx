import { useParams } from 'react-router-dom'
import { VideoTimelinePage } from '@/components/VideoTimelinePage'
import { useReadRelays } from '@/hooks'
import { useHashtagVideos } from '@/hooks/useHashtagVideos'
import { useMemo } from 'react'
import { getKindsForType } from '@nostube/core/video-types'
import { useTranslation } from 'react-i18next'
import { useTrustFilter } from '@/hooks/useTrustFilter'
import { usePageTitle } from '@/hooks/usePageTitle'

export function HashtagPage() {
  const { t } = useTranslation()
  const { tag } = useParams<{ tag: string }>()
  const relays = useReadRelays()

  // Memoize videoKinds to prevent infinite re-renders
  const videoKinds = useMemo(() => getKindsForType('all'), [])

  // Use new hook that includes NIP-32 labeled videos
  const { videos, loading, exhausted, loadMore } = useHashtagVideos({
    tag,
    relays,
    videoKinds,
  })

  const { filteredVideos, filterButton, pending: trustPending } = useTrustFilter(videos)

  // Update document title
  usePageTitle(tag ? `#${tag}` : undefined)

  return (
    <div className="max-w-560 mx-auto sm:p-2">
      <div className="flex flex-wrap items-center gap-x-2 p-2">
        <h1 className="min-w-0 break-words text-2xl font-bold">
          {t('pages.hashtag.title', { tag })}
        </h1>
        {filterButton}
      </div>

      <VideoTimelinePage
        videos={filteredVideos ?? []}
        loading={loading || trustPending}
        exhausted={exhausted}
        onLoadMore={loadMore}
        layoutMode="auto"
        fullBleed
        emptyMessage={t('pages.hashtag.noVideos', { tag })}
        className=""
      />
    </div>
  )
}
