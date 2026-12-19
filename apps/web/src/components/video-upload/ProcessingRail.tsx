import { useMemo, useState } from 'react'
import { StorageSummary } from './StorageSummary'
import { useUploadPhase } from './useUploadPhase'
import { useTranslation } from 'react-i18next'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react'
import { Button } from '@nostube/widgets/components/button'
import { Progress } from '@nostube/widgets/components/progress'
import {
  estimateRemainingSeconds,
  formatEtaSeconds,
  transcodeFraction,
} from '@/lib/transcode-progress'
import { describeUploadError } from '@/lib/upload-error'
import { VideoFilesPanel } from './VideoFilesPanel'
import type { ChunkedUploadProgress } from '@/lib/blossom-upload'
import type { TranscodeStatus } from '@/hooks/useDvmTranscodeManager'
import type { VideoVariant } from '@/lib/video-processing'
import type { BrowserTranscodeState } from '@/types/upload-draft'
export interface ProcessingRailProps {
  servers?: string[]
  pro?: boolean
  draftId: string
  browserTranscodeState: BrowserTranscodeState | undefined
  uploadState: 'initial' | 'transcoding' | 'uploading' | 'finished'
  uploadProgress: ChunkedUploadProgress | null
  videos: VideoVariant[]
  deletingIndex: number | null
  hasHlsVideo: boolean
  onCancel: () => void
  /** Stops the running job and shows the resolution picker in its place. */
  onAdjust: () => void
  onChangeSettings: () => void
  onRetry: () => void
  hasSourceFile: boolean
  /** Plain-language reason the last upload or job failed, from the shared status in VideoUpload. */
  error?: string | null
  onRemoveVideo: (index: number) => void
  onAddAdditional: (files: File[]) => void
  onAddTranscodedVideo: (video: VideoVariant) => void
  onStatusChange: (status: TranscodeStatus) => void
}

export function ProcessingRail({
  servers = [],
  pro,
  draftId,
  browserTranscodeState,
  uploadState,
  uploadProgress,
  videos,
  deletingIndex,
  hasHlsVideo,
  onCancel,
  onAdjust,
  onChangeSettings,
  onRetry,
  hasSourceFile,
  error,
  onRemoveVideo,
  onAddAdditional,
  onAddTranscodedVideo,
  onStatusChange,
}: ProcessingRailProps) {
  const { t } = useTranslation()
  const { activity, pending, finalising, label } = useUploadPhase(draftId, browserTranscodeState)
  const [showVariants, setShowVariants] = useState<boolean>()
  const separate =
    !browserTranscodeState?.sharedHlsProgress && !!browserTranscodeState?.variants.length
  const expanded =
    separate &&
    (showVariants ??
      (browserTranscodeState.status === 'transcoding' && browserTranscodeState.variants.length > 1))

  const browserActive =
    !!browserTranscodeState &&
    ['queued', 'transcoding', 'uploading'].includes(browserTranscodeState.status)
  const uploadOnlyActive = uploadState === 'uploading' && !browserTranscodeState
  const complete = browserTranscodeState?.status === 'complete' || uploadState === 'finished'
  // A direct upload that failed after other files were already uploaded keeps the file list.
  const failed =
    browserTranscodeState?.status === 'error' ||
    browserTranscodeState?.status === 'cancelled' ||
    (!!error && !complete)

  const progress = useMemo(() => {
    if (activity?.unit && activity.total && activity.completed !== undefined) {
      return Math.min(100, Math.round((100 * activity.completed) / activity.total))
    }
    if (browserTranscodeState?.status === 'uploading') {
      return browserTranscodeState.uploadProgress?.percentage ?? 0
    }
    if (
      browserTranscodeState?.status === 'transcoding' &&
      browserTranscodeState.variants.length > 0
    ) {
      return Math.round(transcodeFraction(browserTranscodeState.variants) * 100)
    }
    if (uploadOnlyActive) return uploadProgress?.percentage ?? 0
    return 0
  }, [activity, browserTranscodeState, uploadOnlyActive, uploadProgress?.percentage])

  const eta = useMemo(() => {
    if (!browserTranscodeState) return undefined
    if (
      browserTranscodeState.status !== 'transcoding' ||
      browserTranscodeState.variants.length === 0
    ) {
      return undefined
    }
    return estimateRemainingSeconds(
      transcodeFraction(browserTranscodeState.variants),
      browserTranscodeState.startedAt,
      browserTranscodeState.updatedAt
    )
  }, [browserTranscodeState])

  if (browserActive || uploadOnlyActive) {
    // What the job produces, e.g. "720p H.264 · 480p H.264", so the settings are never a mystery.
    const outputSummary = browserTranscodeState?.variants.map(variant => variant.label).join(' · ')

    // Stopping throws away finished work: ask first. A deliberate cancel only asks once the
    // encoded files are uploading; Adjust also asks while encoding, once progress exists.
    const uploading = browserTranscodeState?.status === 'uploading'
    const confirmDiscard = (key: 'cancelConfirmBody' | 'adjustConfirmBody') => {
      if (key === 'cancelConfirmBody') {
        return (
          !uploading ||
          window.confirm(
            t('upload.rail.cancelConfirmBody', {
              defaultValue: 'Upload is in progress. Cancel processing anyway?',
            })
          )
        )
      }
      if (progress === 0) return true
      return window.confirm(
        uploading
          ? t('upload.rail.adjustConfirmBody', {
              defaultValue: 'The upload is already running. Change the settings and start over?',
            })
          : t('upload.rail.adjustConfirmProcessing', {
              defaultValue: 'Processing is under way. Change the settings and start over?',
            })
      )
    }

    const handleCancel = () => {
      if (confirmDiscard('cancelConfirmBody')) onCancel()
    }
    const handleAdjust = () => {
      if (confirmDiscard('adjustConfirmBody')) onAdjust()
    }

    return (
      <div className="sticky top-0 z-10 rounded-md border bg-background/95 p-3 shadow-sm backdrop-blur">
        <div className="flex items-center gap-1 sm:gap-3">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-sm">
              <span role="status" className="font-medium">
                {label}
              </span>
              {!finalising && (
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {Math.round(progress)}%
                </span>
              )}
            </div>
            {!finalising && <Progress value={progress} />}
            {outputSummary && !expanded && (
              <p className="truncate text-xs text-muted-foreground">{outputSummary}</p>
            )}
            {!pending.length && eta !== undefined && (
              <p className="text-xs text-muted-foreground">
                {t('upload.rail.eta', {
                  defaultValue: 'ETA {{eta}}',
                  eta: formatEtaSeconds(eta),
                })}
              </p>
            )}
          </div>
          {separate ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setShowVariants(!expanded)}
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? t('upload.processing.hideDetails', { defaultValue: 'Hide processing details' })
                  : t('upload.processing.showDetails', { defaultValue: 'Show processing details' })
              }
            >
              <ChevronDown
                className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
              />
            </Button>
          ) : null}
          {browserTranscodeState && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAdjust}
                aria-label={t('upload.rail.adjust', { defaultValue: 'Adjust' })}
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {t('upload.rail.adjust', { defaultValue: 'Adjust' })}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleCancel}
                aria-label={t('upload.browserTranscode.cancel', { defaultValue: 'Cancel' })}
                title={t('upload.browserTranscode.cancel', { defaultValue: 'Cancel' })}
              >
                <X className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>

        <div className="mt-2">
          <StorageSummary
            servers={servers}
            targets={activity?.targets}
            mirroring={activity?.phase === 'mirroring'}
          />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {t('upload.rail.keepOpen', {
            defaultValue:
              'Keep this tab open until it is done. Your signer may ask you to approve the upload.',
          })}
        </p>

        {expanded && browserTranscodeState?.variants.length ? (
          <div className="mt-3 space-y-2 border-t pt-3">
            {browserTranscodeState.variants.map(variant => (
              <div key={variant.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{variant.label}</span>
                  <span
                    className={variant.status === 'error' ? 'text-destructive' : 'tabular-nums'}
                  >
                    {variant.status === 'active'
                      ? `${Math.round(variant.progress * 100)}%`
                      : t('upload.rail.variant.' + variant.status, {
                          defaultValue: variant.status,
                        })}
                  </span>
                </div>
                {variant.status === 'active' && <Progress value={variant.progress * 100} />}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  if (failed) {
    const isError = browserTranscodeState?.status !== 'cancelled'
    const title = browserTranscodeState
      ? t(`upload.rail.${browserTranscodeState.status}`, {
          defaultValue: isError ? 'Processing failed' : 'Processing cancelled',
        })
      : t('upload.rail.uploadFailed', { defaultValue: 'Upload failed' })
    return (
      <div
        role="alert"
        className={`rounded-md border p-3 ${
          isError
            ? 'border-destructive/40 bg-destructive/10'
            : 'border-amber-500/40 bg-amber-500/10'
        }`}
      >
        <div className="flex items-start gap-3">
          {isError ? (
            <AlertCircle className="mt-0.5 h-4 w-4 text-destructive shrink-0" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 text-amber-600 shrink-0" />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm font-medium">{title}</p>
            <p className="text-sm text-muted-foreground">
              {error ??
                (browserTranscodeState?.error
                  ? describeUploadError(browserTranscodeState.error, t)
                  : browserTranscodeState?.message)}
            </p>
            {!hasSourceFile && (
              <p className="text-sm text-muted-foreground">
                {t('upload.rail.reselectRequired', {
                  defaultValue:
                    'The source file is no longer available in this session — reselect it to try again.',
                })}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {hasSourceFile ? (
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                  {t('upload.rail.retry', { defaultValue: 'Retry' })}
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={onChangeSettings}>
                  {t('upload.rail.reselectFile', { defaultValue: 'Reselect file' })}
                </Button>
              )}
              {hasSourceFile && browserTranscodeState && (
                <Button type="button" variant="ghost" size="sm" onClick={onChangeSettings}>
                  {t('upload.rail.changeSettings', { defaultValue: 'Change settings' })}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (complete) {
    const storedUrls = videos.flatMap(video =>
      [...(video.uploadedBlobs ?? []), ...(video.mirroredBlobs ?? [])].map(blob => blob.url)
    )
    return (
      <div className="space-y-3">
        {browserTranscodeState?.variants
          .filter(v => v.status === 'error')
          .map(v => (
            <p key={v.label} role="alert" className="text-sm text-destructive">
              {v.label} · {t('upload.rail.variant.error')}
            </p>
          ))}
        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
          >
            {error}
          </p>
        )}
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border bg-muted/20 p-3 text-sm"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-green-500" />
          <div className="min-w-0 flex-1">
            {t('upload.rail.filesUploaded', {
              count: videos.length,
              defaultValue: `${videos.length} file${videos.length === 1 ? '' : 's'} uploaded`,
            })}
            <StorageSummary
              stored
              servers={storedUrls}
              multipleFiles={videos.length > 1 || hasHlsVideo}
            />
          </div>
        </div>
        <details className="space-y-3" open={pro || videos.length > 1 || hasHlsVideo}>
          <summary className="cursor-pointer text-sm font-medium">
            {t('upload.rail.manage', { defaultValue: 'Manage files and resolutions' })}
          </summary>
          <VideoFilesPanel
            draftId={draftId}
            videos={videos}
            uploadState={uploadState}
            uploadProgress={uploadProgress}
            deletingIndex={deletingIndex}
            hasHlsVideo={hasHlsVideo}
            onRemove={onRemoveVideo}
            onAddAdditional={onAddAdditional}
            onComplete={onAddTranscodedVideo}
            onStatusChange={onStatusChange}
          />
        </details>
      </div>
    )
  }

  return null
}
