/**
 * Short Video Overlay Component
 *
 * Renders the interactive overlay for a short video: the action rail (author, upvote, comments,
 * zap, share, more) and the bottom info bar (author, title, tags).
 *
 * Intentionally rendered in ShortsVideoPage at z-20, ABOVE the singleton
 * <video> element (z-10) and the slide thumbnail backgrounds (z-auto). This
 * guarantees buttons stay tappable on all platforms, including iOS where CSS
 * `contain: paint` on the slide wrappers would otherwise trap any z-index set
 * inside them below the z-10 video overlay.
 *
 * Root is `pointer-events-none`; only the action rail and the info bar's controls have
 * `pointer-events-auto` so that transparent areas pass taps through to the
 * video element for play/pause toggling.
 */
import { Link } from 'react-router-dom'
import { useEventStore } from 'applesauce-react/hooks'
import { useTranslation } from 'react-i18next'
import { UserAvatar } from '@nostube/widgets/components/UserAvatar'
import { Button } from '@nostube/widgets/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nostube/widgets/components/dropdown-menu'
import { useIsMobile } from '@nostube/widgets/hooks/useIsMobile'
import { formatDistance } from 'date-fns/formatDistance'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  type VideoEvent,
  getPublishDate,
  generateEventLink,
  buildEventRelays,
} from '@nostube/core/video-event'
import { buildVideoPath } from '@/utils/video-utils'
import { buildShareLinks } from '@nostube/core/share-links'
import ShareButton from '@nostube/widgets/components/ShareButton'
import { decodeVideoEventIdentifier } from '@nostube/core/nip19'
import { useProfile, useReadRelays, useCommentCount, usePreloadVideoData } from '@/hooks'
import { useFollowSet } from '@/hooks/useFollowSet'
import { useMuteUser } from '@/hooks/useMuteUser'
import { useVideoReactions } from '@/hooks/useVideoReactions'
import { getSeenRelays } from 'applesauce-core/helpers/relays'
import {
  MessageCircle,
  ExternalLink,
  Flag,
  MoreHorizontal,
  Plus,
  ThumbsDown,
  ThumbsUp,
  UserX,
  Users,
} from 'lucide-react'
import { ReportDialog } from '@/components/ReportDialog'
import { ZapButton } from '@/components/ZapButton'
import { cn, combineRelays } from '@/lib/utils'
import { buildProfileUrl } from '@/lib/nprofile'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { VideoComments } from '@/components/comments'
import { presetRelays } from '@/constants/relays'
import { getDateLocale } from '@/lib/date-locale'
import { getOriginLink } from '@nostube/core/origin-utils'

// Module-scope constant — avoids recreation on every render.
const PRESET_RELAY_URLS = presetRelays.map(relay => relay.url)

const RAIL_BUTTON = 'size-11 rounded-full'
const RAIL_COUNT = 'text-xs font-semibold leading-4'

interface ShortVideoOverlayProps {
  video: VideoEvent
  /** maxWidth matching the singleton <video> element. */
  maxWidth: string
  /** Increments on every double tap of this slide: upvote it unless already reacted. */
  likeRequest: number
}

export const ShortVideoOverlay = memo(
  function ShortVideoOverlay({ video, maxWidth, likeRequest }: ShortVideoOverlayProps) {
    const { t, i18n } = useTranslation()
    const dateLocale = getDateLocale(i18n.language)
    const isMobile = useIsMobile()
    const metadata = useProfile({ pubkey: video.pubkey })
    const authorName = metadata?.display_name || metadata?.name || video?.pubkey?.slice(0, 8) || ''
    const eventStore = useEventStore()
    const userReadRelays = useReadRelays()
    const [commentsOpen, setCommentsOpen] = useState(false)
    const [shareOpen, setShareOpen] = useState(false)
    const [showReportDialog, setShowReportDialog] = useState(false)
    const [titleExpanded, setTitleExpanded] = useState(false)
    const { followedPubkeys, addFollow, isLoading: followPending } = useFollowSet()
    const { toggleMute: muteAuthor } = useMuteUser(video.pubkey)
    const videoAddress = video.identifier
      ? `${video.kind}:${video.pubkey}:${video.identifier}`
      : undefined
    const commentCount = useCommentCount({ videoId: video.id, videoAddress })

    const event = useMemo(() => eventStore.getEvent(video.id), [eventStore, video.id])

    const authorProfileUrl = useMemo(
      () => buildProfileUrl(video.pubkey, event),
      [video.pubkey, event]
    )

    const eventRelays = useMemo(() => {
      if (!event) return []
      const seenRelays = getSeenRelays(event)
      return seenRelays ? Array.from(seenRelays) : []
    }, [event])

    const pointerRelays = useMemo(() => {
      if (!video.link) return []
      try {
        const identifier = decodeVideoEventIdentifier(video.link)
        if (!identifier) return []
        const relays =
          identifier.type === 'event'
            ? identifier.data?.relays
            : identifier.type === 'address'
              ? identifier.data?.relays
              : undefined
        return relays ? [...relays] : []
      } catch {
        return []
      }
    }, [video.link])

    const reactionRelays = useMemo(
      () => combineRelays([eventRelays, pointerRelays, userReadRelays, PRESET_RELAY_URLS]),
      [eventRelays, pointerRelays, userReadRelays]
    )

    const reactions = useVideoReactions({
      eventId: video.id,
      kind: video.kind,
      authorPubkey: video.pubkey,
      relays: reactionRelays,
      identifier: video.identifier,
    })
    const { user } = reactions

    // Double tap on the video: like once (upvote ignores repeats), never undo. A remounted
    // slide starts from the current count, so returning to it never likes again.
    const upvoteRef = useRef(reactions.upvote)
    const handledLikeRef = useRef(likeRequest)
    useEffect(() => {
      upvoteRef.current = reactions.upvote
    })
    useEffect(() => {
      if (likeRequest === handledLikeRef.current) return
      handledLikeRef.current = likeRequest
      void upvoteRef.current()
    }, [likeRequest])

    // Preload reactions and comments for the current video.
    usePreloadVideoData({
      videoId: video.id,
      videoAddress,
      authorPubkey: video.pubkey,
      kind: video.kind,
      relays: reactionRelays,
      enabled: true,
    })

    const baseUrl = typeof window !== 'undefined' ? window.location.origin : ''

    const freshLink = useMemo(() => {
      if (!event) return video.link
      const identifier = event.tags.find(t => t[0] === 'd')?.[1]
      const relays = buildEventRelays(event, pointerRelays)
      return generateEventLink(event, identifier, relays)
    }, [event, video.link, pointerRelays])

    const shareUrl = `${baseUrl}${buildVideoPath(freshLink, 'shorts')}`
    const shareLinks = useMemo(
      () => buildShareLinks(shareUrl, shareUrl, video.title, video.images[0] || ''),
      [shareUrl, video.title, video.images]
    )

    const canFollow =
      !!user && user.pubkey !== video.pubkey && !followedPubkeys.includes(video.pubkey)
    const isOwn = reactions.isOwnContent

    return (
      <div className="relative w-full h-full pointer-events-none text-white">
        {/* Action rail — right side, TikTok-style. data-no-drag keeps taps on the rail's
            gaps from reaching the deck's tap-to-play handler. */}
        <div
          className="short-actions absolute flex flex-col items-center gap-4 pointer-events-auto text-white"
          data-no-drag
          style={{
            right: 'calc(0.75rem + env(safe-area-inset-right, 0px))',
            bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          {/* Author, with follow badge */}
          <div className="relative mb-2">
            <Link to={authorProfileUrl} aria-label={authorName}>
              <UserAvatar
                picture={metadata?.picture}
                pubkey={video.pubkey}
                name={authorName}
                className="size-12 border-2 border-white"
              />
            </Link>
            {canFollow && (
              <button
                type="button"
                className="short-follow absolute -bottom-2 left-1/2 flex size-6 -translate-x-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground"
                onClick={() => void addFollow(video.pubkey).catch(console.error)}
                disabled={followPending}
                aria-label={t('common.follow')}
              >
                <Plus className="size-4" strokeWidth={3} />
              </button>
            )}
          </div>

          {/* Upvote (own content: opens the reactions list) */}
          <div className="flex flex-col items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              className={RAIL_BUTTON}
              onClick={isOwn ? reactions.openReactions : reactions.upvote}
              disabled={isOwn ? reactions.totalReactions === 0 : reactions.isPending}
              aria-label={
                user
                  ? isOwn
                    ? t('video.viewUpvotes', { count: reactions.upvoteCount })
                    : `Upvote, ${reactions.upvoteCount} reactions`
                  : t('auth.context.signInUpvote')
              }
              aria-pressed={reactions.hasUpvoted}
            >
              <ThumbsUp className={cn('h-5 w-5', reactions.hasUpvoted && 'fill-current')} />
            </Button>
            <span className={RAIL_COUNT}>{reactions.upvoteCount}</span>
          </div>

          {/* Comments */}
          <div className="flex flex-col items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              className={RAIL_BUTTON}
              onClick={() => setCommentsOpen(true)}
              aria-label={t('video.comments.title')}
            >
              <MessageCircle className="h-5 w-5" />
            </Button>
            <span className={RAIL_COUNT}>{commentCount}</span>
          </div>

          {reactions.hasLightningAddress && (
            <ZapButton
              eventId={video.id}
              kind={video.kind}
              authorPubkey={video.pubkey}
              layout="vertical"
            />
          )}

          <ShareButton
            shareOpen={shareOpen}
            setShareOpen={setShareOpen}
            shareUrl={shareUrl}
            shareTitle={video.title}
            shareLinks={shareLinks}
            className={cn(RAIL_BUTTON, 'bg-black/60 p-0 text-white hover:bg-black/80')}
          />

          {/* Less frequent actions */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="secondary"
                size="icon"
                className={RAIL_BUTTON}
                aria-label={t('mute.moreActions')}
              >
                <MoreHorizontal className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="left" className="z-[70]">
              {!isOwn && (
                <DropdownMenuItem
                  onSelect={() => void reactions.downvote()}
                  disabled={!!user && (reactions.isPending || reactions.hasReacted)}
                >
                  <ThumbsDown
                    className={cn('mr-2 h-4 w-4', reactions.hasDownvoted && 'fill-current')}
                  />
                  {user ? t('pages.shorts.downvote') : t('auth.context.signInDownvote')}
                  <span className="ml-auto pl-4 text-muted-foreground">
                    {reactions.downvoteCount}
                  </span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={reactions.openReactions}
                disabled={reactions.totalReactions === 0}
              >
                <Users className="mr-2 h-4 w-4" />
                {t('pages.shorts.showReactions')}
              </DropdownMenuItem>
              {user && !isOwn && (
                <DropdownMenuItem onSelect={() => void muteAuthor()}>
                  <UserX className="mr-2 h-4 w-4" />
                  {t('pages.shorts.notInterested')}
                </DropdownMenuItem>
              )}
              {user && (
                <DropdownMenuItem onSelect={() => setShowReportDialog(true)}>
                  <Flag className="mr-2 h-4 w-4" />
                  {t('video.reportVideo')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Bottom info bar */}
        <div
          className="short-info absolute bottom-0 left-0 right-0 bg-linear-to-t from-black/80 via-black/40 to-transparent pointer-events-none"
          style={{
            paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
            paddingRight: 'calc(5rem + env(safe-area-inset-right, 0px))',
            paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div className="w-full" style={{ maxWidth }}>
            <div className="short-author flex min-w-0 items-baseline gap-2">
              <Link to={authorProfileUrl} className="truncate font-semibold text-white">
                {authorName}
              </Link>
              <span className="shrink-0 text-sm text-white/70">
                ·{' '}
                {formatDistance(new Date(getPublishDate(video) * 1000), new Date(), {
                  addSuffix: true,
                  locale: dateLocale,
                })}
              </span>
            </div>

            {(video.title || video.description) && (
              <button
                type="button"
                data-no-drag
                className={cn(
                  'short-title mt-1 block w-full text-left text-sm text-white',
                  titleExpanded
                    ? 'max-h-[40dvh] overflow-y-auto whitespace-pre-wrap'
                    : 'line-clamp-2'
                )}
                aria-expanded={titleExpanded}
                onClick={() => setTitleExpanded(expanded => !expanded)}
              >
                {titleExpanded && video.description && video.description !== video.title
                  ? `${video.title ? `${video.title}\n\n` : ''}${video.description}`
                  : video.title || video.description}
              </button>
            )}

            {(video.tags.length > 0 || (video.origins && video.origins.length > 0)) && (
              <div className="short-tags flex flex-wrap gap-2 mt-1">
                {video.tags.slice(0, 3).map(tag => (
                  <Link
                    key={tag}
                    to={`/tag/${tag}`}
                    className="text-sm font-semibold text-white hover:underline"
                  >
                    #{tag}
                  </Link>
                ))}
                {video.origins &&
                  video.origins.map((origin, index) => {
                    const originUrl = getOriginLink(origin.originalUrl)
                    const platform =
                      origin.platform.charAt(0).toUpperCase() + origin.platform.slice(1)

                    return originUrl ? (
                      <a
                        key={`origin-${index}`}
                        href={originUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={origin.platform}
                        className="text-white/80 text-sm hover:underline inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {platform}
                      </a>
                    ) : (
                      <span
                        key={`origin-${index}`}
                        title={origin.platform}
                        className="text-white/70 text-sm"
                      >
                        {platform}
                      </span>
                    )
                  })}
              </div>
            )}
          </div>
        </div>

        {/* Dialogs — rendered as portals so they are unaffected by z-index */}
        {reactions.dialogs}
        <ReportDialog
          open={showReportDialog}
          onOpenChange={setShowReportDialog}
          reportType="video"
          contentId={video.id}
          contentAuthor={video.pubkey}
        />

        <Sheet open={commentsOpen} onOpenChange={setCommentsOpen}>
          <SheetContent
            side={isMobile ? 'bottom' : 'right'}
            className={cn(
              'overflow-y-auto overflow-x-hidden',
              isMobile
                ? 'h-[70dvh] max-h-[calc(100dvh-env(safe-area-inset-top,0px))] rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom,0px))]'
                : 'w-full sm:max-w-md'
            )}
          >
            <SheetHeader>
              <SheetTitle className="sr-only">{t('video.comments.title')}</SheetTitle>
            </SheetHeader>
            <div>
              <VideoComments
                videoId={video.id}
                authorPubkey={video.pubkey}
                link={video.link}
                relays={eventRelays}
                videoKind={video.kind}
                identifier={video.identifier}
              />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    )
  },
  (prevProps, nextProps) =>
    prevProps.video.id === nextProps.video.id &&
    prevProps.maxWidth === nextProps.maxWidth &&
    prevProps.likeRequest === nextProps.likeRequest
)
