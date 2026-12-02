import { FeedContextSkeleton, HorizontalVideoGridSkeleton } from '@/components/page-loaders'
import { Skeleton } from '@nostube/widgets/components/skeleton'
import { cn } from '@/lib/utils'

/**
 * Loading skeleton for feed-style pages that pair a
 * `CategoryButtonBar` with a horizontal video grid (`/`,
 * `/category/:slug`). Page-specific loaders live in
 * `components/page-loaders.tsx`.
 */
export function PageLoader() {
  return (
    <div className="max-w-560 mx-auto">
      {/* Category bar skeleton */}
      <div className="sm:px-2">
        <div className="w-full overflow-x-auto scrollbar-hide">
          <div className="flex gap-2 p-2 min-w-max">
            {Array.from({ length: 10 }).map((_, i) => (
              <Skeleton
                key={i}
                className={cn('h-10 rounded-full shrink-0', i === 0 ? 'w-12' : 'w-20')}
              />
            ))}
          </div>
        </div>
      </div>
      <FeedContextSkeleton />
      {/* Video grid skeleton */}
      <div className="sm:px-2">
        <HorizontalVideoGridSkeleton />
      </div>
    </div>
  )
}
