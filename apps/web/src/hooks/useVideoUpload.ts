import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import type { EventTemplate } from 'nostr-tools'
import { imageFileName } from '@nostube/core/image-encode'
import { randomUUID } from '@nostube/core/random-uuid'
import { useCurrentUser, useAppContext, useNostrPublish } from '@/hooks'
import { deleteBlobsFromServers, type ChunkedUploadProgress } from '@/lib/blossom-upload'
import { uploadServerUrls } from '@/lib/blossom-servers'
import { type BlobActivity, trackBlobActivity } from '@/lib/transcode-upload'
import { useLocalStorage } from './useLocalStorage'
import { useFileUpload } from './useFileUpload'
import { type BlobDescriptor, type Signer } from '@/lib/blossom-auth'
import { nowInSecs } from '@/lib/utils'
import {
  type VideoVariant,
  processOriginalVideoInfo,
  processUploadedVideo,
  processVideoUrl,
  createBlobPlacement,
  normalizeVideoVariantPlacement,
} from '@/lib/video-processing'
import { buildImetaTags } from '@/lib/imeta-builder'
import { getPublishableDimension } from '@/lib/upload-media'
import { encodableVideoCodecs, probeTranscodeSource } from '@/lib/codec-detection'
import type {
  BrowserTranscodeState,
  OriginalVideoInfo,
  SubtitleVariant,
  TaggedPerson,
  UploadDraft,
} from '@/types/upload-draft'
import {
  cancelBrowserTranscodeUpload,
  clearBrowserTranscodeUpload,
  getBrowserTranscodeUploadDraft,
  startBrowserTranscodeUploadJob,
  subscribeToBrowserTranscodeUploads,
} from '@/lib/browser-transcode-upload-manager'
import {
  isWebCodecsSupported,
  recommendedVariants,
  shouldAutoOptimise,
  type BrowserTranscodeVariant,
  type TranscodeSourceMeta,
} from '@nostube/core/video-transcode'
import { parseBlossomUrl } from '@nostube/core/blossom-url'
import {
  detectLanguageFromFilename,
  generateSubtitleId,
  prepareSubtitleFile,
} from '@nostube/core/subtitle-utils'
import { generateBlurhash } from '@/lib/blurhash-encode'
import {
  publishMirrorAnnouncements,
  getMirrorAnnouncementRelays,
  type MirrorAnnouncementOptions,
} from '@/lib/mirror-announcements'
import {
  runVideoPublishingWorkflow,
  type PublishedVideo,
  type WorkflowState,
} from '@/lib/video-publishing-workflow'
import { useTranslation } from 'react-i18next'
import { describeUploadError } from '@/lib/upload-error'
import { PublishRelaysError } from '@nostube/widgets/publish-relays'

interface BuildVideoEventParams {
  videos: VideoVariant[]
  title: string
  description: string
  tags: string[]
  language: string
  people: TaggedPerson[]
  contentWarningEnabled: boolean
  contentWarningReason: string
  expiration: 'none' | '1day' | '7days' | '1month' | '1year'
  thumbnailUploadedBlobs: BlobDescriptor[]
  thumbnailMirroredBlobs: BlobDescriptor[]
  subtitles: SubtitleVariant[]
  draftId: string // Used as the 'd' tag for addressable events
  thumbnailBlurhash?: string // Blurhash for thumbnail placeholder
  isPreview?: boolean
  hasPendingThumbnail?: boolean
  publishAt?: number // Scheduled publish timestamp (seconds), undefined = now
  origins?: string[][][] // External platform references
  now?: number // Publish-intent time (seconds) for created_at, default published_at, expiration
}

interface BuildVideoEventResult {
  event: {
    kind: number
    content: string
    created_at: number | string
    tags: string[][]
  }
  allFallbackUrls: string[]
  primaryVideoUrl: string | undefined
}

/**
 * Builds a video event from the provided parameters.
 * Used for both preview and actual publishing.
 */
function buildVideoEvent(params: BuildVideoEventParams): BuildVideoEventResult {
  const {
    videos,
    title,
    description,
    tags,
    language,
    people,
    contentWarningEnabled,
    contentWarningReason,
    expiration,
    thumbnailUploadedBlobs,
    thumbnailMirroredBlobs,
    subtitles,
    draftId,
    thumbnailBlurhash,
    isPreview = false,
    hasPendingThumbnail = false,
    publishAt,
    origins = [],
    now = nowInSecs(),
  } = params

  const firstVideo = videos[0]
  const effectiveDimension = getPublishableDimension(firstVideo)
  const [width, height] = effectiveDimension.split('x').map(Number)
  // Use addressable event kinds (NIP-71): 34235 for normal videos, 34236 for shorts
  const kind = height > width ? 34236 : 34235

  // Create multiple imeta tags - one for each video variant (using shared builder)
  const { imetaTags, allFallbackUrls } = buildImetaTags({
    videos,
    thumbnailUploadedBlobs,
    thumbnailMirroredBlobs,
    thumbnailBlurhash,
    isPreview,
    hasPendingThumbnail,
  })

  // Calculate expiration timestamp
  const getExpirationTimestamp = (): string | null => {
    if (expiration === 'none') return null

    const durations = {
      '1day': 24 * 60 * 60,
      '7days': 7 * 24 * 60 * 60,
      '1month': 30 * 24 * 60 * 60,
      '1year': 365 * 24 * 60 * 60,
    }

    return (now + durations[expiration]).toString()
  }

  // created_at is the publish-intent time (reused when the same intent is retried)
  // published_at carries the user-chosen publish date (or the intent time if not scheduled)
  const createdAt = isPreview ? '<generated on publish>' : now
  const publishedAt = isPreview
    ? publishAt
      ? publishAt.toString()
      : '<generated on publish>'
    : (publishAt ?? now).toString()

  // Build text-track tags for subtitles
  const textTrackTags: string[][] = subtitles
    .filter(s => (s.uploadedBlobs?.length ?? 0) > 0 && s.lang)
    .map(s => ['text-track', s.uploadedBlobs[0].url, s.lang])

  const event = {
    kind,
    content: description,
    created_at: createdAt,
    tags: [
      ['d', draftId], // Addressable event identifier (NIP-71)
      ['title', title],
      ['alt', description],
      ['published_at', publishedAt],
      ['duration', firstVideo.duration.toString()],
      ...imetaTags,
      ...textTrackTags,
      ...(contentWarningEnabled
        ? [['content-warning', contentWarningReason.trim() ? contentWarningReason : 'NSFW']]
        : []),
      ...(getExpirationTimestamp() ? [['expiration', getExpirationTimestamp()!]] : []),
      ...tags.map(tag => ['t', tag]),
      ...people.map(person =>
        person.relays && person.relays.length > 0
          ? ['p', person.pubkey, person.relays[0]]
          : ['p', person.pubkey]
      ),
      ...origins.flat(),
      ['L', 'ISO-639-1'],
      ['l', language, 'ISO-639-1'],
      ['client', 'nostube'],
    ],
  }

  const firstPlacement = normalizeVideoVariantPlacement(firstVideo).placement
  const primaryVideoUrl = firstPlacement.primaryBlob?.url ?? firstPlacement.directUrl
  return { event, allFallbackUrls, primaryVideoUrl }
}

export interface UploadInfo {
  videos: VideoVariant[]
}

export interface ThumbnailUploadInfo {
  uploadedBlobs: BlobDescriptor[]
  mirroredBlobs: BlobDescriptor[]
  uploading: boolean
  error?: string
}

export interface PublishSummary {
  eventId?: string
  primaryUrl?: string
  fallbackUrls: string[]
}

export type UploadMode = 'auto' | 'original' | 'custom'

export function useVideoUpload(
  initialDraft?: UploadDraft,
  onDraftChange?: (updates: Partial<UploadDraft>) => void
) {
  const legacyDraft = initialDraft as
    (UploadDraft & { browserTranscodeState?: BrowserTranscodeState }) | undefined
  const initialUploadInfo: UploadInfo = {
    videos: (initialDraft?.uploadInfo?.videos ?? []).map(normalizeVideoVariantPlacement),
  }
  const hasLegacyBlobPlacement =
    initialDraft?.uploadInfo?.videos.some(video => !video.placement) ?? false
  const skipInitialFormDraftSync = useRef(hasLegacyBlobPlacement)
  const skipInitialUploadDraftSync = useRef(hasLegacyBlobPlacement)
  const initialBrowserTranscodeJob = initialDraft?.id
    ? getBrowserTranscodeUploadDraft(initialDraft.id)
    : undefined
  const initialBrowserTranscodeState =
    initialBrowserTranscodeJob?.state ?? legacyDraft?.browserTranscodeState

  const [title, setTitle] = useState(initialDraft?.title || '')
  const [description, setDescription] = useState(initialDraft?.description || '')
  const [tags, setTags] = useState<string[]>(() => {
    // Deduplicate tags when loading from draft
    const draftTags = initialDraft?.tags || []
    return [...new Set(draftTags)]
  })
  const [language, setLanguage] = useState(initialDraft?.language || 'en')
  const [people, setPeople] = useState<TaggedPerson[]>(initialDraft?.people || [])
  const [origins, setOrigins] = useState<string[][][]>(initialDraft?.origins || [])
  const [inputMethod, setInputMethod] = useState<'file' | 'url'>(
    initialDraft?.inputMethod || 'file'
  )
  const [videoUrl, setVideoUrl] = useState(initialDraft?.videoUrl || '')
  const [file, setFile] = useState<File | null>(null)
  // Retains the last variants/sourceMeta/keepOriginal passed to
  // handleStartBrowserTranscodeUpload so a failed job can be retried with the
  // exact same settings instead of forcing the user back through the picker.
  // Session-only by design: it can't survive a reload any more than `file` can.
  const lastTranscodeRequestRef = useRef<{
    variants: BrowserTranscodeVariant[]
    sourceMeta: TranscodeSourceMeta
    keepOriginal: boolean
  } | null>(null)
  // Publish-intent time, reused while the event content stays the same (see handleSubmit).
  const publishIntentRef = useRef<{ intent: string; now: number } | null>(null)
  const [thumbnail, setThumbnail] = useState<File | null>(null)
  const [uploadInfo, setUploadInfo] = useState<UploadInfo>(initialUploadInfo)
  const [uploadMode, setUploadMode] = useLocalStorage<UploadMode>('nostube_upload_mode', 'auto')
  const [analysingFile, setAnalysingFile] = useState(false)
  const [uploadState, setUploadState] = useState<
    'initial' | 'transcoding' | 'uploading' | 'finished'
  >(
    initialBrowserTranscodeState &&
      ['queued', 'transcoding', 'uploading'].includes(initialBrowserTranscodeState.status)
      ? 'transcoding'
      : initialUploadInfo.videos.length > 0
        ? 'finished'
        : 'initial'
  )
  const [browserTranscodeMode, setBrowserTranscodeMode] = useState<'replace' | 'append'>('replace')
  const [browserTranscodeState, setBrowserTranscodeState] = useState<
    BrowserTranscodeState | undefined
  >(initialBrowserTranscodeState)
  const [originalVideoInfo, setOriginalVideoInfo] = useState<OriginalVideoInfo | undefined>(
    initialDraft?.originalVideoInfo
  )
  const [thumbnailBlob, setThumbnailBlob] = useState<Blob | null>(null)
  const [thumbnailBlurhash, setThumbnailBlurhash] = useState<string | undefined>(undefined)
  const [thumbnailSource, setThumbnailSource] = useState<'generated' | 'upload'>(
    initialDraft?.thumbnailSource || 'generated'
  )
  const [thumbnailUploadInfo, setThumbnailUploadInfo] = useState<ThumbnailUploadInfo>({
    uploadedBlobs: initialDraft?.thumbnailUploadInfo.uploadedBlobs || [],
    mirroredBlobs: initialDraft?.thumbnailUploadInfo.mirroredBlobs || [],
    uploading: false,
  })
  const [contentWarningEnabled, setContentWarningEnabled] = useState(
    initialDraft?.contentWarning.enabled || false
  )
  const [contentWarningReason, setContentWarningReason] = useState(
    initialDraft?.contentWarning.reason || ''
  )
  const [expiration, setExpiration] = useState<'none' | '1day' | '7days' | '1month' | '1year'>(
    initialDraft?.expiration || 'none'
  )
  const [publishAt, setPublishAt] = useState<number | undefined>(initialDraft?.publishAt)
  const [uploadProgress, setUploadProgress] = useState<ChunkedUploadProgress | null>(null)
  const [workflowState, setWorkflowState] = useState<WorkflowState<PublishedVideo> | null>(null)
  const [publishSummary, setPublishSummary] = useState<PublishSummary>({ fallbackUrls: [] })
  const [publishRelays, setPublishRelays] = useState<string[] | null>(null) // null = use all write relays
  // A relay confirmed the video event: it is published while other relays are still answering.
  const [publishConfirmed, setPublishConfirmed] = useState(false)

  // Subtitles state
  const [subtitles, setSubtitles] = useState<SubtitleVariant[]>(initialDraft?.subtitles || [])
  const [subtitleUploading, setSubtitleUploading] = useState(false)

  // Draft ID for addressable event 'd' tag - use existing draft ID or generate new UUID
  const [draftId] = useState(() => initialDraft?.id || randomUUID())

  // State for video deletion dialog
  const [videoToDelete, setVideoToDelete] = useState<{
    index: number
    video: VideoVariant
  } | null>(null)

  // Index of the video variant currently being deleted from servers
  const [deletingIndex, setDeletingIndex] = useState<number | null>(null)
  const { t } = useTranslation()
  // Why the last direct upload failed, in plain words; the processing rail shows it.
  const [uploadError, setUploadError] = useState<string | null>(null)

  // Use ref to store callback to prevent infinite loop
  const onDraftChangeRef = useRef(onDraftChange)

  // Update ref when callback changes
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange
  }, [onDraftChange])

  useEffect(() => {
    const unsubscribe = subscribeToBrowserTranscodeUploads(job => {
      if (job.draftId !== draftId) return

      setBrowserTranscodeState(job.state)

      const backgroundStatus = job.state.status
      if (backgroundStatus === 'complete') {
        if (job.resultVideos) {
          setUploadInfo({ videos: job.resultVideos })
        }
        setUploadState('finished')
        setUploadProgress(null)
      } else if (
        backgroundStatus === 'queued' ||
        backgroundStatus === 'transcoding' ||
        backgroundStatus === 'uploading'
      ) {
        setUploadState('transcoding')
      } else if (backgroundStatus === 'error' || backgroundStatus === 'cancelled') {
        if (backgroundStatus === 'cancelled') {
          setBrowserTranscodeState(undefined)
          clearBrowserTranscodeUpload(draftId)
        }
        // A failed job is over: "transcoding" here made the checklist claim it still ran.
        setUploadState(
          uploadInfo.videos.length > 0
            ? 'finished'
            : backgroundStatus === 'cancelled' && file
              ? 'transcoding'
              : 'initial'
        )
        setUploadProgress(null)
      }
    })

    return unsubscribe
  }, [draftId, file, uploadInfo.videos.length])

  // Auto-populate form fields from extracted metadata
  const metadataAppliedRef = useRef(false)
  const [metadataDetected, setMetadataDetected] = useState(false)

  useEffect(() => {
    const firstVideo = uploadInfo.videos[0]
    const extractedMetadata = originalVideoInfo?.extractedMetadata ?? firstVideo?.extractedMetadata

    // Only apply metadata once, when video is first uploaded
    if (!extractedMetadata || metadataAppliedRef.current) {
      return
    }

    const meta = extractedMetadata
    let applied = false

    if (import.meta.env.DEV) {
      console.log('[useVideoUpload] Auto-populating from metadata:', meta)
    }

    // Only populate if fields are empty (don't overwrite user input)
    if (!title && meta.title) {
      setTitle(meta.title)
      applied = true
    }

    if (!description && meta.description) {
      setDescription(meta.description)
      applied = true
    }

    if (tags.length === 0 && meta.tags && meta.tags.length > 0) {
      setTags(meta.tags)
      applied = true
    }

    if (!publishAt && meta.publishAt) {
      setPublishAt(meta.publishAt)
      applied = true
    }

    // Mark as applied and notify
    if (applied) {
      metadataAppliedRef.current = true
      setMetadataDetected(true)
      if (import.meta.env.DEV) {
        console.log('[useVideoUpload] Metadata auto-populated successfully')
      }
    }
  }, [originalVideoInfo, uploadInfo.videos, title, description, tags.length, publishAt])

  // Prefer a useful draft title even when the file has no embedded metadata.
  const filenameTitleAppliedRef = useRef(false)
  useEffect(() => {
    if (filenameTitleAppliedRef.current || title || !originalVideoInfo?.name) return
    const nameWithoutExtension = originalVideoInfo.name.replace(/\.[^/.]+$/, '').trim()
    if (!nameWithoutExtension) return
    filenameTitleAppliedRef.current = true
    setTitle(nameWithoutExtension)
  }, [originalVideoInfo?.name, title])

  const { user } = useCurrentUser()
  const { config } = useAppContext()
  const { publish, isPending: isNostrPublishPending } = useNostrPublish()

  // The servers switched on for uploads; `planUpload` picks which one gets the file first.
  const uploadServers = uploadServerUrls(config.blossomServers)

  const signer = user
    ? async (draft: EventTemplate) => await user.signer.signEvent(draft)
    : undefined

  const uploadSigner = signer || ((async (d: unknown) => d) as unknown as Signer)
  const fileUpload = useFileUpload({
    initialServers: uploadServers,
    mirrorServers: [],
    signer: uploadSigner,
  })

  // Sync fileUpload progress to local state for backwards compatibility
  useEffect(() => {
    setUploadProgress(fileUpload.progress)
  }, [fileUpload.progress])

  // A user-retried mirror lands after the upload already returned: attach the recovered
  // copies to whichever video, thumbnail or subtitle owns that hash, as the original
  // mirror result would have been.
  const mergeRetriedMirrors = useCallback((blobs: BlobDescriptor[]) => {
    const merge = (owned: BlobDescriptor[], mirrored: BlobDescriptor[]) => {
      const hashes = new Set(owned.map(blob => blob.sha256))
      const added = blobs.filter(
        blob => hashes.has(blob.sha256) && !mirrored.some(existing => existing.url === blob.url)
      )
      return added.length > 0 ? [...mirrored, ...added] : mirrored
    }
    setUploadInfo(ui => ({
      videos: ui.videos.map(video => {
        const mirroredBlobs = merge(video.uploadedBlobs, video.mirroredBlobs)
        if (mirroredBlobs === video.mirroredBlobs) return video
        const placement = normalizeVideoVariantPlacement(video).placement
        return {
          ...video,
          mirroredBlobs,
          placement: createBlobPlacement({
            primaryBlob: placement.primaryBlob,
            candidateBlobs: [...video.uploadedBlobs, ...mirroredBlobs],
            directUrl: placement.directUrl,
          }),
        }
      }),
    }))
    setThumbnailUploadInfo(info => ({
      ...info,
      mirroredBlobs: merge(info.uploadedBlobs, info.mirroredBlobs),
    }))
    setSubtitles(prev =>
      prev.map(subtitle => ({
        ...subtitle,
        mirroredBlobs: merge(subtitle.uploadedBlobs, subtitle.mirroredBlobs),
      }))
    )
  }, [])

  const handleUrlVideoProcessing = async (url: string) => {
    if (!url) return

    setUploadInfo({ videos: [] })
    setUploadState('uploading')

    try {
      const blossomInfo = parseBlossomUrl(url)
      let mirroredBlobs: BlobDescriptor[] = []

      if (blossomInfo.isBlossomUrl && blossomInfo.sha256 && user && uploadServers.length > 0) {
        // No retry: a URL video's placement is built from these mirrors once, below.
        const activity = trackBlobActivity(url, async draft => await user.signer.signEvent(draft), {
          phase: 'mirroring',
        })
        try {
          const originalBlob: BlobDescriptor = {
            url: url,
            sha256: blossomInfo.sha256,
            size: 0,
            type: 'video/mp4',
            uploaded: Date.now(),
          }

          mirroredBlobs = await activity.mirror(originalBlob, uploadServers)
          activity.finish()
        } catch (error) {
          activity.finish(error)
          console.error('Failed to mirror Blossom URL:', error)
        }
      }

      const videoVariant = await processVideoUrl(url, mirroredBlobs)

      setUploadInfo({
        videos: [videoVariant],
      })

      setUploadState('finished')
    } catch (error) {
      console.error('Failed to process video URL:', error)
      setUploadState('initial')
      setUploadInfo({ videos: [] })
    }
  }

  const handleThumbnailDrop = async (acceptedFiles: File[]) => {
    if (!acceptedFiles[0] || uploadServers.length === 0 || !user) return
    setThumbnailUploadInfo({ uploadedBlobs: [], mirroredBlobs: [], uploading: true })
    try {
      const result = await fileUpload.upload(acceptedFiles[0], {
        onMirrorRetry: mergeRetriedMirrors,
      })
      setThumbnailUploadInfo({
        uploadedBlobs: result.uploadedBlobs,
        mirroredBlobs: result.mirroredBlobs,
        uploading: false,
      })
      setThumbnail(acceptedFiles[0])

      // Generate blurhash for the uploaded thumbnail
      const blurhash = await generateBlurhash(acceptedFiles[0])
      setThumbnailBlurhash(blurhash)
    } catch {
      setThumbnailUploadInfo({
        uploadedBlobs: [],
        mirroredBlobs: [],
        uploading: false,
        error: 'Failed to upload thumbnail.',
      })
    }
  }

  const handleAutoThumbnailCapture = useCallback(
    async (blob: Blob) => {
      if (
        thumbnailSource !== 'generated' ||
        thumbnailBlob ||
        thumbnail ||
        thumbnailUploadInfo.uploadedBlobs.length > 0
      ) {
        return
      }

      setThumbnailBlob(blob)

      try {
        const thumbnailFile = new File([blob], imageFileName('thumbnail', blob), {
          type: blob.type || 'image/webp',
        })
        const blurhash = await generateBlurhash(thumbnailFile)
        setThumbnailBlurhash(blurhash)
      } catch (error) {
        console.warn('[useVideoUpload] Failed to generate auto-thumbnail blurhash:', error)
      }
    },
    [thumbnail, thumbnailBlob, thumbnailSource, thumbnailUploadInfo.uploadedBlobs.length]
  )

  const handleThumbnailSourceChange = (value: string) => {
    setThumbnailSource(value as 'generated' | 'upload')
    if (value === 'generated') {
      setThumbnail(null)
    }
  }

  // Handler to delete uploaded thumbnail and remove blobs from servers
  const handleDeleteThumbnail = async () => {
    if (!user) return

    const allBlobs = [
      ...(thumbnailUploadInfo.uploadedBlobs || []),
      ...(thumbnailUploadInfo.mirroredBlobs || []),
    ]

    await fileUpload.deleteBlobs(allBlobs)

    // Reset thumbnail state
    setThumbnail(null)
    setThumbnailBlob(null)
    setThumbnailUploadInfo({ uploadedBlobs: [], mirroredBlobs: [], uploading: false })
    setThumbnailBlurhash(undefined)
    setThumbnailSource('upload')
  }

  const onDrop = async (acceptedFiles: File[]) => {
    if (!acceptedFiles[0] || uploadServers.length === 0 || !user) {
      return
    }

    const droppedFile = acceptedFiles[0]
    lastTranscodeRequestRef.current = null
    setAnalysingFile(true)
    clearBrowserTranscodeUpload(draftId)
    setUploadError(null)
    setBrowserTranscodeMode('replace')
    setBrowserTranscodeState(undefined)
    setOriginalVideoInfo(undefined)
    setFile(droppedFile)
    setUploadInfo({ videos: [] })
    setUploadProgress(null)
    setUploadState('transcoding')

    try {
      const info = await processOriginalVideoInfo(droppedFile)
      setOriginalVideoInfo(info)
      onDraftChangeRef.current?.({
        originalVideoInfo: info,
        // eslint-disable-next-line react-hooks/purity -- runs in an event handler, not during render
        updatedAt: Date.now(),
      })
    } catch (error) {
      console.warn('[useVideoUpload] Failed to extract original video info:', error)
      const fallbackInfo: OriginalVideoInfo = {
        name: droppedFile.name,
        mimeType: droppedFile.type,
        size: droppedFile.size,
        sizeMB: Number((droppedFile.size / 1024 / 1024).toFixed(2)),
        dimension: '0x0',
        duration: 0,
      }
      setOriginalVideoInfo(fallbackInfo)
      onDraftChangeRef.current?.({
        originalVideoInfo: fallbackInfo,
        // eslint-disable-next-line react-hooks/purity -- runs in an event handler, not during render
        updatedAt: Date.now(),
      })
    }

    // The manual path stops here. Only the settings form can start its job,
    // including for small playable files and files shared into the installed app.
    try {
      if (uploadMode === 'custom') return
      if (uploadMode === 'original') {
        await uploadOriginal(droppedFile, 'replace')
        return
      }
      if (!isWebCodecsSupported()) return
      const meta = await probeTranscodeSource(droppedFile)
      if (!shouldAutoOptimise(meta)) {
        await uploadOriginal(droppedFile, 'replace')
        return
      }
      const variants = recommendedVariants(meta, await encodableVideoCodecs())
      if (variants.length > 0) startTranscodeJob(droppedFile, variants, meta, false, 'replace')
    } catch (error) {
      console.warn('[useVideoUpload] Auto-start failed:', error)
    } finally {
      setAnalysingFile(false)
    }
  }

  const startTranscodeJob = (
    sourceFile: File,
    variants: BrowserTranscodeVariant[],
    sourceMeta: TranscodeSourceMeta,
    keepOriginal = false,
    // A fresh drop passes 'replace': the state it just set is not visible in this closure yet.
    mode = browserTranscodeMode
  ) => {
    if (uploadServers.length === 0 || !user || !signer) {
      console.warn('[useVideoUpload] Cannot start transcode upload. Missing requirements:', {
        hasFile: true,
        serverCount: uploadServers.length,
        hasUser: !!user,
        hasSigner: !!signer,
      })
      setUploadState('initial')
      return
    }

    lastTranscodeRequestRef.current = { variants, sourceMeta, keepOriginal }
    setUploadState('transcoding')
    setUploadError(null)
    setUploadProgress(null)

    void startBrowserTranscodeUploadJob({
      draftId,
      file: sourceFile,
      variants,
      sourceMeta,
      mode,
      keepOriginal,
      initialServers: uploadServers,
      mirrorServers: [],
      signer,
      onMirrorRetry: mergeRetriedMirrors,
    })
  }

  const handleStartBrowserTranscodeUpload = async (
    variants: BrowserTranscodeVariant[],
    sourceMeta: TranscodeSourceMeta,
    keepOriginal = false
  ) => {
    if (!file) {
      console.warn('[useVideoUpload] Cannot start transcode upload: no source file')
      setUploadState('initial')
      return
    }

    startTranscodeJob(file, variants, sourceMeta, keepOriginal)
  }

  // Restarts the failed/cancelled job with the exact settings it last used.
  // Distinct from "change settings": no navigation, no re-picking encoding
  // options. No-ops (rather than starting a doomed job) when there is no
  // source file to retry against, e.g. a draft reopened after a reload.
  const handleRetryBrowserTranscodeUpload = () => {
    const lastRequest = lastTranscodeRequestRef.current
    if (!file) {
      console.warn('[useVideoUpload] Cannot retry: missing source file')
      return
    }
    // A direct upload that failed has no transcode settings: send the file again as it is.
    if (!lastRequest) {
      void uploadOriginal(file)
      return
    }
    void handleStartBrowserTranscodeUpload(
      lastRequest.variants,
      lastRequest.sourceMeta,
      lastRequest.keepOriginal
    )
  }

  const handleCancelBrowserTranscodeUpload = () => {
    cancelBrowserTranscodeUpload(draftId)
    setBrowserTranscodeState(undefined)
    setUploadState(uploadInfo.videos.length > 0 ? 'finished' : file ? 'transcoding' : 'initial')
    setUploadProgress(null)
  }

  const uploadFileAndProcess = async (
    fileToUpload: File,
    activity?: BlobActivity
  ): Promise<VideoVariant> => {
    const result = await fileUpload.upload(fileToUpload, {
      uploadDraftId: draftId,
      activity,
      onMirrorRetry: mergeRetriedMirrors,
    })
    const videoVariant = await processUploadedVideo(fileToUpload, result.uploadedBlobs)
    return {
      ...videoVariant,
      mirroredBlobs: result.mirroredBlobs,
      placement: createBlobPlacement({
        primaryBlob: videoVariant.placement.primaryBlob,
        candidateBlobs: [...result.uploadedBlobs, ...result.mirroredBlobs],
        directUrl: videoVariant.placement.directUrl,
      }),
    }
  }

  const handleBrowserTranscodeComplete = async (transcodedFiles: File[] | Map<string, File>) => {
    setUploadState('uploading')
    setUploadError(null)
    setUploadProgress(null)

    let activity: BlobActivity | undefined
    try {
      if (!(transcodedFiles instanceof Array)) {
        throw new Error('HLS upload is currently only supported in background mode.')
      }

      // One status entry for all transcoded variants of this source.
      activity = trackBlobActivity(file?.name ?? transcodedFiles[0]?.name ?? '', uploadSigner, {
        uploadDraftId: draftId,
        onMirrorRetry: mergeRetriedMirrors,
      })
      const variants: VideoVariant[] = []
      for (const transcodedFile of transcodedFiles) {
        variants.push(await uploadFileAndProcess(transcodedFile, activity))
      }
      activity.finish()
      setUploadInfo(ui => ({
        videos: browserTranscodeMode === 'append' ? [...ui.videos, ...variants] : variants,
      }))
    } catch (error) {
      activity?.finish(error)
      console.error('Upload after browser transcode failed:', error)
      setUploadState(browserTranscodeMode === 'append' ? 'finished' : 'initial')
      if (browserTranscodeMode === 'replace') setUploadInfo({ videos: [] })
      setUploadProgress(null)
      if (!(error instanceof Error && error.name === 'AbortError')) {
        setUploadError(describeUploadError(error, t))
      }
      return
    }

    setUploadState('finished')
    setUploadProgress(null)
  }

  const handleBrowserTranscodeSkip = () => uploadOriginal(file)

  /** Uploads the file unchanged; `file` is passed in because state lags behind a fresh drop. */
  const uploadOriginal = async (sourceFile: File | null, mode = browserTranscodeMode) => {
    if (!sourceFile || uploadServers.length === 0 || !user) {
      setUploadState('initial')
      return
    }

    lastTranscodeRequestRef.current = null
    setUploadState('uploading')
    setUploadError(null)
    setUploadProgress(null)

    try {
      const variant = await uploadFileAndProcess(sourceFile)
      setUploadInfo(ui => ({
        videos: mode === 'append' ? [...ui.videos, variant] : [variant],
      }))
    } catch (error) {
      console.error('BUD-10 upload failed:', error)
      setUploadState(mode === 'append' ? 'finished' : 'initial')
      if (mode === 'replace') setUploadInfo({ videos: [] })
      setUploadProgress(null)
      if (!(error instanceof Error && error.name === 'AbortError')) {
        setUploadError(describeUploadError(error, t))
      }
      return
    }

    setUploadState('finished')
    setUploadProgress(null)
  }

  const thumbnailUrl = useMemo(() => {
    if (!thumbnailBlob) return undefined
    return URL.createObjectURL(thumbnailBlob as Blob)
  }, [thumbnailBlob])

  useEffect(() => {
    return () => {
      if (thumbnailUrl) {
        URL.revokeObjectURL(thumbnailUrl)
      }
    }
  }, [thumbnailUrl])

  const handleReset = () => {
    setTitle('')
    setDescription('')
    setTags([])
    setOrigins([])
    setInputMethod('file')
    setVideoUrl('')
    setFile(null)
    setThumbnail(null)
    setUploadInfo({ videos: [] })
    setUploadState('initial')
    setBrowserTranscodeMode('replace')
    setThumbnailBlob(null)
    setThumbnailBlurhash(undefined)
    setThumbnailSource('generated')
    setThumbnailUploadInfo({ uploadedBlobs: [], mirroredBlobs: [], uploading: false })
    setUploadProgress(null)
  }

  // Handler to add another video
  const handleAddVideo = async (acceptedFiles: File[]) => {
    if (!acceptedFiles || !acceptedFiles[0] || uploadServers.length === 0 || !user) {
      return
    }

    clearBrowserTranscodeUpload(draftId)
    setBrowserTranscodeMode('append')
    setFile(acceptedFiles[0])
    setUploadProgress(null)
    setUploadState('transcoding')
  }

  // Handler to initiate video variant removal (opens dialog)
  const handleRemoveVideo = (index: number) => {
    const video = uploadInfo.videos[index]
    if (video) {
      setVideoToDelete({ index, video })
    }
  }

  // Handler to remove video from form only (without deleting blobs)
  const handleRemoveVideoFromFormOnly = () => {
    if (videoToDelete === null) return
    const { index } = videoToDelete

    setUploadInfo(ui => ({
      videos: ui.videos.filter((_, i) => i !== index),
    }))
    setVideoToDelete(null)
  }

  // Handler to remove video and delete blobs from all servers
  const handleRemoveVideoWithBlobs = async () => {
    if (videoToDelete === null || !user) return

    const { video, index } = videoToDelete

    // Close the dialog immediately and show spinner on the table row
    setVideoToDelete(null)
    setDeletingIndex(index)

    try {
      // Delete all blobs from their servers
      const allBlobs = [...video.uploadedBlobs, ...video.mirroredBlobs]
      const { totalSuccessful, totalFailed } = await deleteBlobsFromServers(
        allBlobs,
        async draft => await user.signer.signEvent(draft)
      )

      // Remove video from form state
      setUploadInfo(ui => ({
        videos: ui.videos.filter((_, i) => i !== index),
      }))

      return { successful: totalSuccessful, failed: totalFailed }
    } catch (error) {
      console.error('Failed to delete video blobs:', error)
    } finally {
      setDeletingIndex(null)
    }
    return undefined
  }

  // Handler to add a transcoded video variant (from DVM)
  const handleAddTranscodedVideo = (transcodedVideo: VideoVariant) => {
    setUploadInfo(ui => {
      // Check if video with same URL already exists to prevent duplicates
      const isDuplicate = ui.videos.some(v => v.url === transcodedVideo.url)
      if (isDuplicate) {
        if (import.meta.env.DEV) {
          console.log('[useVideoUpload] Skipping duplicate video:', transcodedVideo.url)
        }
        return ui
      }
      return { videos: [...ui.videos, transcodedVideo] }
    })
  }

  // Handler for subtitle file drop
  const handleSubtitleDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (uploadServers.length === 0 || !user) {
        return
      }

      setSubtitleUploading(true)

      for (const file of acceptedFiles) {
        const id = generateSubtitleId()
        const lang = detectLanguageFromFilename(file.name)

        // Add subtitle with pending status
        const newSubtitle: SubtitleVariant = {
          id,
          filename: file.name,
          lang,
          uploadedBlobs: [],
          mirroredBlobs: [],
        }
        setSubtitles(prev => [...prev, newSubtitle])

        try {
          const uploadFile = await prepareSubtitleFile(file)
          const result = await fileUpload.upload(uploadFile, { onMirrorRetry: mergeRetriedMirrors })

          // Update subtitle with uploaded blobs
          setSubtitles(prev =>
            prev.map(s =>
              s.id === id
                ? { ...s, uploadedBlobs: result.uploadedBlobs, mirroredBlobs: result.mirroredBlobs }
                : s
            )
          )
        } catch (error) {
          console.error('Failed to upload subtitle:', error)
          // Remove failed subtitle
          setSubtitles(prev => prev.filter(s => s.id !== id))
        }
      }

      setSubtitleUploading(false)
    },
    [uploadServers, user, fileUpload, mergeRetriedMirrors]
  )

  // Handler to remove a subtitle
  const handleRemoveSubtitle = useCallback(
    async (id: string) => {
      const subtitle = subtitles.find(s => s.id === id)
      if (!subtitle || !user) {
        setSubtitles(prev => prev.filter(s => s.id !== id))
        return
      }

      const allBlobs = [...subtitle.uploadedBlobs, ...subtitle.mirroredBlobs]
      await fileUpload.deleteBlobs(allBlobs)

      setSubtitles(prev => prev.filter(s => s.id !== id))
    },
    [subtitles, user, fileUpload]
  )

  // Handler to change subtitle language
  const handleSubtitleLanguageChange = useCallback((id: string, lang: string) => {
    setSubtitles(prev => prev.map(s => (s.id === id ? { ...s, lang } : s)))
  }, [])

  const handleSubmit = async (
    e: React.SyntheticEvent
  ): Promise<{ id: string; kind: number; pubkey: string; identifier: string } | undefined> => {
    e.preventDefault()

    setPublishSummary({ fallbackUrls: [] })
    setPublishConfirmed(false)

    let thumbnailUploadedBlobs: BlobDescriptor[] = []
    let thumbnailMirroredBlobs: BlobDescriptor[] = []
    let allFallbackUrls: string[] = []
    let primaryVideoUrl: string | undefined

    const workflow = await runVideoPublishingWorkflow<PublishedVideo>({
      onStateChange: setWorkflowState,
      steps: {
        validate: () => {
          if (!user) throw new Error('User not logged in')
          if (uploadInfo.videos.length === 0) throw new Error('No video variants available')
        },
        upload: async ({ reportProgress }) => {
          // If we have uploaded blobs already (from manual upload or "Set as Thumbnail"), use them.
          if ((thumbnailUploadInfo.uploadedBlobs?.length ?? 0) > 0) {
            thumbnailUploadedBlobs = thumbnailUploadInfo.uploadedBlobs
            thumbnailMirroredBlobs = thumbnailUploadInfo.mirroredBlobs
            reportProgress(100)
            return
          }

          if (thumbnailSource === 'generated' && thumbnailBlob) {
            const thumbnailFile = new File(
              [thumbnailBlob],
              imageFileName('thumbnail', thumbnailBlob),
              {
                type: thumbnailBlob.type || 'image/webp',
                lastModified: Date.now(),
              }
            )

            try {
              const result = await fileUpload.upload(thumbnailFile)
              thumbnailUploadedBlobs = result.uploadedBlobs
              thumbnailMirroredBlobs = result.mirroredBlobs
              reportProgress(100)
              return
            } catch (error) {
              console.error('Failed to upload generated thumbnail:', error)
              throw Object.assign(new Error('Failed to upload generated thumbnail'), {
                cause: error,
              })
            }
          }

          throw new Error('No valid thumbnail available')
        },
        mirror: ({ reportProgress }) => {
          if (thumbnailUploadedBlobs.length === 0) {
            throw new Error('No valid thumbnail available')
          }
          reportProgress(100)
        },
        publish: async () => {
          const eventParams: BuildVideoEventParams = {
            videos: uploadInfo.videos,
            title,
            description,
            tags,
            language,
            people,
            contentWarningEnabled,
            contentWarningReason,
            expiration,
            thumbnailUploadedBlobs,
            thumbnailMirroredBlobs,
            subtitles,
            draftId,
            thumbnailBlurhash,
            isPreview: false,
            publishAt,
            origins,
          }
          // Publishing the same content again (e.g. retry after relay failures) reuses the
          // intent time, so the event and its published_at do not change between attempts.
          const probe = buildVideoEvent(eventParams).event
          const intent = JSON.stringify([
            probe.kind,
            probe.content,
            probe.tags.filter(([name]) => name !== 'published_at' && name !== 'expiration'),
            expiration,
            publishAt,
          ])
          if (publishIntentRef.current?.intent !== intent) {
            publishIntentRef.current = { intent, now: nowInSecs() }
          }
          const {
            event,
            allFallbackUrls: fallbackUrls,
            primaryVideoUrl: primaryUrl,
          } = buildVideoEvent({ ...eventParams, now: publishIntentRef.current.now })

          allFallbackUrls = fallbackUrls
          primaryVideoUrl = primaryUrl

          const writeRelays = config.relays.filter(r => r.tags.includes('write')).map(r => r.url)
          const relaysToPublishTo = publishRelays ?? writeRelays

          const publishedEvent = await publish({
            event: event as { kind: number; content: string; created_at: number; tags: string[][] },
            relays: relaysToPublishTo,
            onConfirmed: () => setPublishConfirmed(true),
          })

          // Publish kind 1063 events for mirrored blobs (non-blocking).
          // This announces the new file locations so other viewers can discover them.
          try {
            const announcements: MirrorAnnouncementOptions[] = []
            const relayHint = writeRelays[0] || ''

            for (const video of uploadInfo.videos) {
              const placement = normalizeVideoVariantPlacement(video).placement
              if (placement.primaryBlob && placement.fallbackBlobs.length > 0) {
                announcements.push({
                  blob: {
                    type: 'video',
                    variant: {
                      url: placement.primaryBlob.url,
                      hash: placement.primaryBlob.sha256,
                      size: video.sizeMB ? Math.round(video.sizeMB * 1024 * 1024) : undefined,
                      dimensions: video.dimension,
                      mimeType: video.file?.type,
                      quality: video.qualityLabel,
                      fallbackUrls: placement.fallbackBlobs.map(blob => blob.url),
                    },
                    label: `Video ${video.qualityLabel || video.dimension}`,
                    hash: placement.primaryBlob.sha256,
                    ext: 'mp4',
                  },
                  mirrorResults: placement.fallbackBlobs,
                  videoEvent: {
                    id: publishedEvent.id,
                    kind: publishedEvent.kind,
                    pubkey: publishedEvent.pubkey,
                    dTag: draftId,
                  },
                  relayHint,
                })
              }
            }

            if (thumbnailMirroredBlobs.length > 0 && thumbnailUploadedBlobs[0]?.sha256) {
              announcements.push({
                blob: {
                  type: 'thumbnail',
                  variant: {
                    url: thumbnailUploadedBlobs[0].url,
                    hash: thumbnailUploadedBlobs[0].sha256,
                    size: thumbnailUploadedBlobs[0].size,
                    fallbackUrls: thumbnailMirroredBlobs.map(b => b.url),
                  },
                  label: 'Thumbnail',
                  hash: thumbnailUploadedBlobs[0].sha256,
                  ext: 'webp',
                },
                mirrorResults: thumbnailMirroredBlobs,
                videoEvent: {
                  id: publishedEvent.id,
                  kind: publishedEvent.kind,
                  pubkey: publishedEvent.pubkey,
                  dTag: draftId,
                },
                relayHint,
              })
            }

            for (const subtitle of subtitles) {
              if (subtitle.mirroredBlobs.length > 0 && subtitle.uploadedBlobs[0]?.sha256) {
                announcements.push({
                  blob: {
                    type: 'subtitle',
                    variant: {
                      url: subtitle.uploadedBlobs[0].url,
                      hash: subtitle.uploadedBlobs[0].sha256,
                      mimeType: 'text/vtt',
                      fallbackUrls: subtitle.mirroredBlobs.map(b => b.url),
                    },
                    label: `Subtitle (${subtitle.lang})`,
                    hash: subtitle.uploadedBlobs[0].sha256,
                    ext: 'vtt',
                  },
                  mirrorResults: subtitle.mirroredBlobs,
                  videoEvent: {
                    id: publishedEvent.id,
                    kind: publishedEvent.kind,
                    pubkey: publishedEvent.pubkey,
                    dTag: draftId,
                  },
                  relayHint,
                })
              }
            }

            if (announcements.length > 0 && user) {
              const publishRelays = getMirrorAnnouncementRelays(writeRelays, writeRelays)
              await publishMirrorAnnouncements(
                announcements,
                { signEvent: async eventTemplate => await user.signer.signEvent(eventTemplate) },
                publishRelays
              )
            }
          } catch (err) {
            console.warn('[useVideoUpload] Failed to publish 1063 mirror announcements:', err)
          }

          return {
            id: publishedEvent.id,
            kind: publishedEvent.kind,
            pubkey: publishedEvent.pubkey,
            identifier: draftId,
          }
        },
      },
    })

    if (workflow.phase === 'done' && workflow.result) {
      setPublishSummary({
        eventId: workflow.result.id,
        primaryUrl: primaryVideoUrl,
        fallbackUrls: allFallbackUrls,
      })

      setTitle('')
      setDescription('')
      setFile(null)
      setThumbnail(null)
      setTags([])
      setLanguage('en')

      // Return event info for navigation
      return workflow.result
    }

    return undefined
  }

  // Sync form field changes back to draft (debounced in useUploadDrafts)
  useEffect(() => {
    if (skipInitialFormDraftSync.current) {
      skipInitialFormDraftSync.current = false
      return
    }
    if (onDraftChangeRef.current) {
      onDraftChangeRef.current({
        title,
        description,
        tags,
        language,
        people,
        origins,
        inputMethod,
        videoUrl,
        contentWarning: { enabled: contentWarningEnabled, reason: contentWarningReason },
        expiration,
        publishAt,
        thumbnailSource,
        updatedAt: Date.now(),
      })
    }
  }, [
    title,
    description,
    tags,
    language,
    people,
    inputMethod,
    videoUrl,
    contentWarningEnabled,
    contentWarningReason,
    expiration,
    publishAt,
    thumbnailSource,
    origins,
  ])

  // Sync upload milestone changes separately (immediate in useUploadDrafts)
  useEffect(() => {
    if (skipInitialUploadDraftSync.current) {
      skipInitialUploadDraftSync.current = false
      return
    }
    if (onDraftChangeRef.current) {
      onDraftChangeRef.current({
        uploadInfo,
        originalVideoInfo,
        thumbnailUploadInfo: {
          uploadedBlobs: thumbnailUploadInfo.uploadedBlobs,
          mirroredBlobs: thumbnailUploadInfo.mirroredBlobs,
        },
        subtitles,
        updatedAt: Date.now(),
      })
    }
  }, [originalVideoInfo, uploadInfo, thumbnailUploadInfo, subtitles])

  // Build preview event from current form state (reuses buildVideoEvent logic)
  const previewEvent = useMemo(() => {
    if (uploadInfo.videos.length === 0) return null

    // For preview, use existing thumbnail blobs if available, or placeholder
    const thumbUploadedBlobs = thumbnailUploadInfo.uploadedBlobs
    const thumbMirroredBlobs = thumbnailUploadInfo.mirroredBlobs

    const result = buildVideoEvent({
      videos: uploadInfo.videos,
      title: title || '<untitled>',
      description,
      tags,
      language,
      people,
      contentWarningEnabled,
      contentWarningReason,
      expiration,
      thumbnailUploadedBlobs: thumbUploadedBlobs,
      thumbnailMirroredBlobs: thumbMirroredBlobs,
      subtitles,
      draftId,
      thumbnailBlurhash,
      isPreview: true,
      hasPendingThumbnail:
        (thumbnailSource === 'generated' && thumbnailBlob !== null) ||
        (thumbnailSource === 'upload' &&
          thumbnail !== null &&
          (thumbnailUploadInfo.uploadedBlobs?.length ?? 0) === 0),
      publishAt,
      origins,
    })

    return result.event
  }, [
    uploadInfo.videos,
    title,
    description,
    tags,
    language,
    people,
    contentWarningEnabled,
    contentWarningReason,
    expiration,
    thumbnailSource,
    thumbnail,
    thumbnailUploadInfo,
    thumbnailBlob,
    thumbnailBlurhash,
    subtitles,
    draftId,
    publishAt,
    origins,
  ])

  return {
    // State
    title,
    setTitle,
    description,
    setDescription,
    tags,
    setTags,
    language,
    setLanguage,
    people,
    setPeople,
    origins,
    setOrigins,
    inputMethod,
    setInputMethod,
    videoUrl,
    setVideoUrl,
    file,
    thumbnail,
    setThumbnail,
    uploadInfo,
    originalVideoInfo,
    uploadMode,
    setUploadMode,
    analysingFile,
    uploadState,
    thumbnailBlob,
    thumbnailSource,
    thumbnailUploadInfo,
    contentWarningEnabled,
    setContentWarningEnabled,
    contentWarningReason,
    setContentWarningReason,
    expiration,
    setExpiration,
    publishAt,
    setPublishAt,
    uploadProgress,
    uploadError,
    workflowState,
    publishConfirmed,
    // The files are on the servers either way; only the relays failed when none confirmed.
    publishError:
      workflowState?.phase === 'failed'
        ? workflowState.error instanceof PublishRelaysError
          ? t('upload.panel.noRelayConfirmed')
          : t('upload.panel.publishFailed', { error: workflowState.error?.message })
        : null,
    browserTranscodeState,
    publishSummary,
    publishRelays,
    setPublishRelays,
    writeRelays: config.relays.filter(r => r.tags.includes('write')).map(r => r.url),
    uploadServers,
    isPublishing:
      isNostrPublishPending ||
      workflowState?.phase === 'validating' ||
      workflowState?.phase === 'uploading' ||
      workflowState?.phase === 'transcoding' ||
      workflowState?.phase === 'mirroring' ||
      workflowState?.phase === 'publishing',
    thumbnailUrl,
    previewEvent,
    videoToDelete,
    setVideoToDelete,
    deletingIndex,
    subtitles,
    subtitleUploading,
    metadataDetected,

    // Handlers
    handleUrlVideoProcessing,
    handleThumbnailDrop,
    handleAutoThumbnailCapture,
    handleThumbnailSourceChange,
    handleDeleteThumbnail,
    onDrop,
    handleBrowserTranscodeComplete,
    handleBrowserTranscodeSkip,
    handleStartBrowserTranscodeUpload,
    handleCancelBrowserTranscodeUpload,
    handleRetryBrowserTranscodeUpload,
    handleReset,
    handleSubmit,
    handleAddVideo,
    handleRemoveVideo,
    handleRemoveVideoFromFormOnly,
    handleRemoveVideoWithBlobs,
    handleAddTranscodedVideo,
    handleSubtitleDrop,
    handleRemoveSubtitle,
    handleSubtitleLanguageChange,
  }
}
