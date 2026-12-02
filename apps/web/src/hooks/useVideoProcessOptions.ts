import { useMemo } from 'react'
import type { AppContextType } from '@/contexts/AppContext'
import type { NostubePresetContent } from '@nostube/core'
import type { ReportedPubkeys } from './useReportedPubkeys'

export function useVideoProcessOptions(
  config: AppContextType['config'],
  presetContent: NostubePresetContent,
  blockedPubkeys: ReportedPubkeys | undefined
) {
  return useMemo(
    () => ({
      blockPubkeys: blockedPubkeys,
      blossomServers: config.blossomServers,
      nsfwPubkeys: presetContent.nsfwPubkeys,
      reportedEventIds: config.reportedEventIds,
      includeYouTube: config.showYouTubeContent ?? true,
      includeAudio: config.showAudioContent ?? true,
    }),
    [
      blockedPubkeys,
      config.blossomServers,
      presetContent.nsfwPubkeys,
      config.reportedEventIds,
      config.showYouTubeContent,
      config.showAudioContent,
    ]
  )
}
