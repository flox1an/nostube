import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import type { VideoEvent } from '@nostube/core/video-event'

/**
 * How the shorts player continues once the deck runs low: `null` ends with the deck (a
 * creator's, hashtag's or search's shorts), `{}` continues with the whole shorts feed (opened by
 * link), `{ until }` continues with feed shorts published before that time (opened from the
 * Home or Shorts grid).
 */
type ShortsDeckExtend = { until?: number } | null

interface ShortsFeedStore {
  videos: VideoEvent[]
  currentIndex: number
  extend: ShortsDeckExtend
  /** Replace the deck; it ends with these videos unless `extend` says otherwise. */
  setVideos: (videos: VideoEvent[], startIndex?: number, extend?: ShortsDeckExtend) => void
  setCurrentIndex: (index: number) => void
  /** Add videos to the end of the deck, skipping ones already in it. */
  appendVideos: (videos: VideoEvent[]) => void
}

export const useShortsFeedStore = create<ShortsFeedStore>()(
  immer(set => ({
    videos: [],
    currentIndex: 0,
    extend: null,

    setVideos: (videos, startIndex = 0, extend = null) => {
      set(state => {
        state.videos = videos
        state.currentIndex = Math.max(0, Math.min(startIndex, videos.length - 1))
        state.extend = extend
      })
    },

    setCurrentIndex: index => {
      set(state => {
        const maxIndex = Math.max(0, state.videos.length - 1)
        state.currentIndex = Math.max(0, Math.min(index, maxIndex))
      })
    },

    appendVideos: newVideos => {
      set(state => {
        const existingIds = new Set(state.videos.map(v => v.id))
        state.videos.push(...newVideos.filter(v => !existingIds.has(v.id)))
      })
    },
  }))
)
