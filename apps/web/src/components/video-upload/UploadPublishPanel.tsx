import { useEffect, useMemo, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import type { VideoVariant } from '@/lib/video-processing'
import type { BrowserTranscodeState, OriginalVideoInfo } from '@/types/upload-draft'
import type { ThumbnailUploadInfo } from '@/hooks/useVideoUpload'
import { useUploadManager } from '@/providers/upload'
import { EventPreview } from './EventPreview'
import { Button } from '@nostube/widgets/components/button'
import { useScrollDirection } from '@/hooks/useScrollDirection'
import { useUploadPhase } from './useUploadPhase'
import { PublishButton } from './PublishButton'
import { formatTimestamp } from '@nostube/core/format-utils'

interface PreviewEvent {
  kind: number
  content: string
  created_at: number | string
  tags: string[][]
}

export interface UploadPublishPanelProps {
  // Preview card data
  title: string
  description: string
  tags: string[]
  thumbnailBlob: Blob | null
  thumbnailUploadInfo: ThumbnailUploadInfo
  originalVideoInfo: OriginalVideoInfo | undefined
  videos: VideoVariant[]
  // Readiness check state
  hasThumbnailSet: boolean
  browserTranscodeState: BrowserTranscodeState | undefined
  draftId: string
  // Publish
  writeRelays: string[]
  publishRelays: string[] | null
  setPublishRelays: (v: string[] | null) => void
  isPublishing: boolean
  /** A relay confirmed the event while others are still answering. */
  publishConfirmed: boolean
  /** Publishing failed; the uploaded files stay in the draft. */
  publishError: string | null
  canPublish: boolean
  handleSubmit: (e: SyntheticEvent) => Promise<void>
  previewEvent: PreviewEvent | null
  /** Scrolls the form to the field a checklist row is about. */
  onJump: (field: 'processing' | 'title' | 'thumbnail') => void
  /** Pro mode: relay selection and the event preview. */
  pro: boolean
  /** A direct upload or URL import is running (not a background browser or DVM job). */
  uploadInProgress: boolean
  /** The upload or processing failed and no video file exists yet. */
  uploadFailed: boolean
}

interface ChecklistRowProps {
  ok: boolean
  processing?: boolean
  label: string
  hint?: string
  onJump?: () => void
}

function ChecklistRow({ ok, processing, label, hint, onJump }: ChecklistRowProps) {
  const { t } = useTranslation()
  return (
    <div className="flex items-start gap-3 py-2 border-b last:border-b-0">
      <div className="mt-0.5 shrink-0">
        {processing ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : ok ? (
          <CheckCircle2 className="h-4 w-4 text-green-500" />
        ) : (
          <AlertCircle className="h-4 w-4 text-destructive" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {onJump && !ok && !processing && (
        <button type="button" onClick={onJump} className="text-xs text-primary underline shrink-0">
          {t('common.edit', { defaultValue: 'Edit' })}
        </button>
      )}
    </div>
  )
}

/**
 * The right column of the upload page: how the video will look, what is still missing, and the
 * publish button. Publishing stays disabled until the video is processed and title and thumbnail
 * are set; every missing item jumps to its field.
 */
export function UploadPublishPanel({
  title,
  description,
  tags,
  thumbnailBlob,
  thumbnailUploadInfo,
  originalVideoInfo,
  videos,
  hasThumbnailSet,
  browserTranscodeState,
  draftId,
  writeRelays,
  publishRelays,
  setPublishRelays,
  isPublishing,
  publishConfirmed,
  publishError,
  canPublish,
  handleSubmit,
  previewEvent,
  onJump,
  pro,
  uploadInProgress,
  uploadFailed,
}: UploadPublishPanelProps) {
  const { t } = useTranslation()
  const uploadManager = useUploadManager()

  const { label: videoPhase } = useUploadPhase(draftId, browserTranscodeState)
  const dvmActive = uploadManager.hasActiveTask(draftId)
  const browserJobActive =
    !!browserTranscodeState &&
    ['queued', 'transcoding', 'uploading'].includes(browserTranscodeState.status)
  const videoProcessing = dvmActive || browserJobActive || uploadInProgress

  // Memoize the object URL for the blob thumbnail and revoke on change
  const thumbnailSrc = useMemo<string | null>(() => {
    if (thumbnailBlob) return URL.createObjectURL(thumbnailBlob)
    return thumbnailUploadInfo.uploadedBlobs[0]?.url ?? null
  }, [thumbnailBlob, thumbnailUploadInfo.uploadedBlobs])

  useEffect(() => {
    if (!thumbnailBlob || !thumbnailSrc) return
    return () => {
      URL.revokeObjectURL(thumbnailSrc)
    }
  }, [thumbnailBlob, thumbnailSrc])

  const rawDuration = originalVideoInfo?.duration ?? videos[0]?.duration
  const durationLabel = rawDuration != null ? formatTimestamp(rawDuration) : undefined

  // What still stands between the user and Publish: shown on the mobile bar.
  const { scrollDirection, isAtTop } = useScrollDirection()
  // The bottom navigation slides away while scrolling down; the bar follows it.
  const navHidden = scrollDirection === 'down' && !isAtTop
  const titleSet = title.trim().length > 0
  const nextStep: { label: string; target?: 'processing' | 'title' | 'thumbnail' } = uploadFailed
    ? {
        label: t('upload.panel.videoFailed', { defaultValue: 'Upload failed' }),
        target: 'processing',
      }
    : videoProcessing
      ? { label: videoPhase }
      : videos.length === 0
        ? { label: t('upload.draft.status.addVideo'), target: 'processing' }
        : !titleSet
          ? { label: t('upload.draft.status.addTitle'), target: 'title' }
          : !hasThumbnailSet
            ? { label: t('upload.draft.status.addThumbnail'), target: 'thumbnail' }
            : { label: t('upload.rail.ready', { defaultValue: 'Ready' }) }
  const nextTarget = nextStep.target

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <div className="rounded-lg border overflow-hidden">
        <p className="px-3 pt-3 text-xs font-medium text-muted-foreground">
          {t('upload.panel.previewTitle', { defaultValue: 'How it will appear on nostube' })}
        </p>
        <div className="p-3">
          <div className="relative overflow-hidden rounded-md">
            {thumbnailSrc ? (
              <img
                src={thumbnailSrc}
                alt={t('upload.thumbnail.title')}
                className="w-full aspect-video object-cover"
              />
            ) : (
              <div className="w-full aspect-video bg-muted flex items-center justify-center">
                <span className="text-muted-foreground text-sm">{t('upload.thumbnail.title')}</span>
              </div>
            )}
            {durationLabel && (
              <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
                {durationLabel}
              </span>
            )}
          </div>
          <h3 className="mt-3 font-semibold leading-snug line-clamp-2">
            {title || t('upload.draft.untitled')}
          </h3>
          {description && (
            <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{description}</p>
          )}
          {tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.slice(0, 5).map(tag => (
                <span key={tag} className="text-xs bg-muted px-2 py-0.5 rounded">
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-lg border px-3">
        <ChecklistRow
          ok={videos.length > 0 && !videoProcessing}
          processing={videoProcessing}
          label={t('upload.review.checklist.video', { defaultValue: 'Video files' })}
          hint={
            uploadFailed
              ? t('upload.panel.videoFailed', { defaultValue: 'Upload failed' })
              : videoProcessing
                ? videoPhase
                : undefined
          }
          onJump={() => onJump('processing')}
        />
        <ChecklistRow
          ok={title.trim().length > 0}
          label={t('upload.review.checklist.title', { defaultValue: 'Title' })}
          onJump={() => onJump('title')}
        />
        <ChecklistRow
          ok={hasThumbnailSet}
          label={t('upload.review.checklist.thumbnail', { defaultValue: 'Thumbnail' })}
          onJump={() => onJump('thumbnail')}
        />
      </div>

      <PublishButton
        isPublishing={isPublishing}
        publishConfirmed={publishConfirmed}
        disabled={!canPublish || videoProcessing}
        writeRelays={writeRelays}
        selectedRelays={publishRelays}
        onSelectedRelaysChange={setPublishRelays}
        showRelayPicker={pro}
      />
      {publishError && !isPublishing && (
        <p className="flex gap-2 text-sm text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {publishError}
        </p>
      )}
      <p className="-mt-2 text-xs text-muted-foreground">
        {t('upload.panel.signerHint', {
          defaultValue: 'Your signer will ask you to approve publishing.',
        })}
      </p>

      {pro && <EventPreview event={previewEvent} />}

      {/* Small screens: the column above sits below the whole form, so the next step and the
          publish button stay in reach here, above the bottom navigation. */}
      <div
        className={`fixed inset-x-0 z-40 flex items-center gap-3 border-t bg-background/95 px-4 py-2 backdrop-blur-sm transition-[bottom] duration-300 motion-reduce:transition-none lg:hidden ${
          navHidden ? 'bottom-0' : 'bottom-[calc(4rem+env(safe-area-inset-bottom,0px))]'
        }`}
      >
        <p className="min-w-0 flex-1 text-sm">
          <span className="block text-balance font-medium">{nextStep.label}</span>
        </p>
        {nextTarget ? (
          <Button type="button" variant="outline" onClick={() => onJump(nextTarget)}>
            {t('common.edit', { defaultValue: 'Edit' })}
          </Button>
        ) : (
          <Button type="submit" disabled={isPublishing || !canPublish || videoProcessing}>
            {isPublishing
              ? t(publishConfirmed ? 'upload.publishedWaiting' : 'upload.publishing')
              : t('upload.publishVideo')}
          </Button>
        )}
      </div>
    </form>
  )
}
