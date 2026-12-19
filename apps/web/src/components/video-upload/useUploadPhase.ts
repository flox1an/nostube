import { useTranslation } from 'react-i18next'
import { usePublications } from '@nostube/widgets/publication'
import type { BrowserTranscodeState } from '@/types/upload-draft'

// The same source can be open in two drafts. Match the job, never the filename.
export function useUploadPhase(draftId: string, job?: BrowserTranscodeState) {
  const { t } = useTranslation()
  const activity = usePublications().find(
    item => item.uploadDraftId === draftId && item.status === 'pending'
  )
  const pending = activity?.targets?.filter(target => target.status === 'pending') ?? []
  const finalising =
    activity?.phase === 'processing' ||
    (activity?.phase === 'mirroring' && !pending.length) ||
    (!activity && job?.status === 'uploading' && job.uploadProgress?.percentage === 100)
  const label = () => {
    if (activity?.phase === 'mirroring' && pending.length)
      return t('upload.rail.copying', { defaultValue: 'Copying to other servers' })
    if (finalising && pending.length)
      return t('upload.rail.waiting', { defaultValue: 'Waiting for server confirmation' })
    if (finalising) return t('upload.rail.finalising', { defaultValue: 'Finishing upload' })
    if (pending.length || activity?.phase === 'uploading' || job?.status === 'uploading')
      return t('upload.rail.uploading', { defaultValue: 'Uploading...' })
    if (job?.status === 'queued') return t('upload.rail.queued', { defaultValue: 'Queued...' })
    if (job?.status === 'transcoding')
      return t('upload.rail.transcoding', { defaultValue: 'Processing...' })
    return t('upload.review.checklist.videoProcessing', { defaultValue: 'Processing...' })
  }
  return { activity, pending, finalising, label: label() }
}
