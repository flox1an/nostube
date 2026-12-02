/**
 * Short Video Item Component
 *
 * Renders only the thumbnail/poster background for a slide in the shorts deck.
 * All interactive chrome (action buttons, author info, comments sheet) lives in
 * ShortVideoOverlay, which is rendered at a higher z-index in
 * ShortsVideoPage so it stays above the singleton <video> element on all
 * platforms including iOS.
 */
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { type VideoEvent } from '@nostube/core/video-event'
import { useIsPortrait } from '@/hooks'
import { useImageCascade } from '@nostube/widgets/hooks/useImageCascade'
import { useMediaUrls } from '@nostube/widgets/hooks/useMediaUrls'
import { dimensionsToAspectRatio, maxWidthForAspectRatio } from './short-layout'

export interface ShortVideoItemProps {
  video: VideoEvent
  isActive: boolean
  /** Flagged and not allowed to play: no thumbnail, warning panel on inactive slides. */
  blocked?: boolean
}

// Memoized component to prevent re-renders when props haven't changed.
export const ShortVideoItem = memo(
  function ShortVideoItem({ video, isActive, blocked = false }: ShortVideoItemProps) {
    const { t } = useTranslation()
    const { ladder } = useMediaUrls({ urls: video.images, mediaType: 'image', enabled: true })

    const thumbnailCascade = useImageCascade({
      src: ladder.currentUrl,
      variant: 'preview',
      authorPubkey: video.pubkey,
    })

    const aspectRatio = dimensionsToAspectRatio(video.dimensions)
    const isPortraitViewport = useIsPortrait()
    const useOverscan = aspectRatio !== null && aspectRatio < 1.0 && isPortraitViewport

    // h-full, not h-screen: the slide wrapper is `absolute inset-0` inside the deck, whose
    // height is --app-height. 100vh can exceed the visible height on iOS Safari.
    return (
      <div
        data-video-id={video.id}
        className="h-full w-full flex items-center justify-center bg-black"
        style={{ contain: 'layout style paint' }}
      >
        <div
          className="relative w-full h-full"
          style={useOverscan ? undefined : { maxWidth: maxWidthForAspectRatio(aspectRatio) }}
        >
          {blocked && !isActive && (
            <div className="absolute inset-0 flex items-center justify-center z-10 bg-black/80 rounded-lg">
              <div className="text-center">
                <div className="text-2xl font-bold text-white drop-shadow-lg">
                  {t('contentSafety.warning.title')}
                </div>
                <div className="text-base font-semibold text-white drop-shadow-lg mt-4">
                  {video.contentWarning}
                </div>
              </div>
            </div>
          )}
          {thumbnailCascade.src && !blocked && (
            <img
              src={thumbnailCascade.src}
              alt={video.title}
              className={`absolute inset-0 w-full h-full ${useOverscan ? 'object-cover' : 'object-contain'}`}
              loading={isActive ? 'eager' : 'lazy'}
              referrerPolicy="no-referrer"
              onError={thumbnailCascade.onError}
              onLoad={thumbnailCascade.onLoad}
            />
          )}
        </div>
      </div>
    )
  },
  (prevProps, nextProps) =>
    prevProps.video.id === nextProps.video.id &&
    prevProps.isActive === nextProps.isActive &&
    prevProps.blocked === nextProps.blocked
)
