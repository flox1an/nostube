import { useTranslation } from 'react-i18next'
import { ThumbsUp, ThumbsDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@nostube/widgets/components/button'
import { useVideoReactions } from '@/hooks/useVideoReactions'
import { ZapButton } from './ZapButton'

interface VideoReactionButtonsProps {
  eventId: string
  kind: number
  authorPubkey: string
  relays?: string[]
  className?: string
  currentTime?: number // Current video playback position (for timestamped zaps)
  identifier?: string // d-tag for addressable events (kinds 34235, 34236)
}

/** Up/downvote and zap row of the video page; counts inside the buttons. */
export function VideoReactionButtons({
  eventId,
  kind,
  authorPubkey,
  relays = [],
  className = '',
  currentTime,
  identifier,
}: VideoReactionButtonsProps) {
  const { t } = useTranslation()
  const r = useVideoReactions({ eventId, kind, authorPubkey, relays, identifier })
  const { user, upvoteCount, downvoteCount, totalReactions } = r

  const zap = r.hasLightningAddress && (
    <ZapButton
      eventId={eventId}
      kind={kind}
      authorPubkey={authorPubkey}
      layout="inline"
      className={className}
      currentTime={currentTime}
    />
  )

  // Guests sign in from the compact action; own-content counts open the reactions list.
  if (r.isOwnContent || !user) {
    const compact = cn(
      'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md px-2 text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      (!user || totalReactions > 0) && 'cursor-pointer hover:bg-accent',
      className
    )
    return (
      <>
        <button
          type="button"
          className={compact}
          onClick={user ? r.openReactions : r.upvote}
          disabled={!!user && totalReactions === 0}
          aria-label={
            user ? t('video.viewUpvotes', { count: upvoteCount }) : t('auth.context.signInUpvote')
          }
        >
          <ThumbsUp className="h-5 w-5" />
          <span>{upvoteCount}</span>
        </button>
        <button
          type="button"
          className={compact}
          onClick={user ? r.openReactions : r.downvote}
          disabled={!!user && totalReactions === 0}
          aria-label={
            user
              ? t('video.viewDownvotes', { count: downvoteCount })
              : t('auth.context.signInDownvote')
          }
        >
          <ThumbsDown className="h-5 w-5" />
          <span>{downvoteCount}</span>
        </button>
        {zap}
        {r.dialogs}
      </>
    )
  }

  const count = cn(
    'min-h-11 min-w-8 px-1 rounded text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    totalReactions > 0 && 'cursor-pointer hover:underline'
  )
  return (
    <>
      <div className="inline-flex items-center">
        <Button
          variant="ghost"
          className={cn('min-h-11 min-w-11 px-3', className)}
          onClick={r.upvote}
          disabled={r.isPending || r.hasReacted}
          aria-label={`Upvote, ${upvoteCount} reactions`}
          aria-pressed={r.hasUpvoted}
        >
          <ThumbsUp className={cn('h-5 w-5', r.hasUpvoted && 'fill-current/80')} />
        </Button>
        <button
          type="button"
          className={count}
          onClick={r.openReactions}
          disabled={totalReactions === 0}
          aria-label={t('video.viewUpvotes', { count: upvoteCount })}
        >
          {upvoteCount}
        </button>
      </div>
      <div className="inline-flex items-center">
        <Button
          variant="ghost"
          className={cn('min-h-11 min-w-11 px-3', className)}
          onClick={r.downvote}
          disabled={r.isPending || r.hasReacted}
          aria-label={`Downvote, ${downvoteCount} reactions`}
          aria-pressed={r.hasDownvoted}
        >
          <ThumbsDown className={cn('h-5 w-5', r.hasDownvoted && 'fill-current/80')} />
        </Button>
        <button
          type="button"
          className={count}
          onClick={r.openReactions}
          disabled={totalReactions === 0}
          aria-label={t('video.viewDownvotes', { count: downvoteCount })}
        >
          {downvoteCount}
        </button>
      </div>
      {zap}
      {r.dialogs}
    </>
  )
}
