import { memo, useEffect, useState } from 'react'
import type { PlaybackEngine } from './engines/types'

interface PlayerDebugOverlayProps {
  video: HTMLMediaElement | null
  engine: Pick<
    PlaybackEngine,
    'mode' | 'error' | 'loading' | 'qualityOptions' | 'selectedQuality' | 'activeQualityLabel'
  >
  bufferedPercentage: number
  sourceUrl: string | null
  sourceCount: number
  eventId?: string
  onClose: () => void
}

interface VideoSnapshot {
  currentTime: number
  duration: number
  videoWidth: number
  videoHeight: number
  displayWidth: number
  displayHeight: number
  bufferedAhead: number
  droppedFrames: number | null
  totalFrames: number | null
  volume: number
  muted: boolean
  playbackRate: number
  paused: boolean
  readyState: number
  currentSrc: string
}

function readSnapshot(video: HTMLMediaElement | null): VideoSnapshot | null {
  if (!video) return null
  const quality =
    'getVideoPlaybackQuality' in video
      ? (video as HTMLVideoElement).getVideoPlaybackQuality()
      : null
  let bufferedAhead = 0
  for (let i = 0; i < video.buffered.length; i++) {
    if (
      video.buffered.start(i) <= video.currentTime &&
      video.buffered.end(i) >= video.currentTime
    ) {
      bufferedAhead = Math.max(0, video.buffered.end(i) - video.currentTime)
      break
    }
  }
  return {
    currentTime: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    videoWidth: 'videoWidth' in video ? (video as HTMLVideoElement).videoWidth : 0,
    videoHeight: 'videoHeight' in video ? (video as HTMLVideoElement).videoHeight : 0,
    displayWidth: video.clientWidth,
    displayHeight: video.clientHeight,
    bufferedAhead,
    droppedFrames: quality?.droppedVideoFrames ?? null,
    totalFrames: quality?.totalVideoFrames ?? null,
    volume: video.volume,
    muted: video.muted,
    playbackRate: video.playbackRate,
    paused: video.paused,
    readyState: video.readyState,
    currentSrc: video.currentSrc || video.src || '',
  }
}

/**
 * Player diagnostics overlay, toggled with D. Shows what the media element and playback engine
 * actually report, so a bug report can quote it instead of guessing.
 */
export const PlayerDebugOverlay = memo(function PlayerDebugOverlay({
  video,
  engine,
  bufferedPercentage,
  sourceUrl,
  sourceCount,
  eventId,
  onClose,
}: PlayerDebugOverlayProps) {
  const [snapshot, setSnapshot] = useState<VideoSnapshot | null>(() => readSnapshot(video))

  useEffect(() => {
    const update = () => setSnapshot(readSnapshot(video))
    update()
    const interval = window.setInterval(update, 500)
    return () => window.clearInterval(interval)
  }, [video])

  const selectedLabel =
    engine.selectedQuality === undefined
      ? '—'
      : (engine.qualityOptions.find(option => option.id === engine.selectedQuality)?.label ??
        String(engine.selectedQuality))
  const activeQuality = engine.activeQualityLabel ?? selectedLabel
  const source = snapshot?.currentSrc || sourceUrl || '—'
  const viewport =
    typeof window !== 'undefined'
      ? `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`
      : '—'

  const rows: [string, string][] = [
    ['Event', eventId ?? '—'],
    ['Engine', `${engine.mode}${engine.loading ? ' (loading)' : ''}`],
    ['Quality', `${activeQuality} / ${selectedLabel}`],
    [
      'Video',
      snapshot
        ? `${snapshot.videoWidth}×${snapshot.videoHeight} @ ${snapshot.displayWidth}×${snapshot.displayHeight}`
        : '—',
    ],
    [
      'Time',
      snapshot ? `${snapshot.currentTime.toFixed(2)} / ${snapshot.duration.toFixed(2)} s` : '—',
    ],
    [
      'Buffer',
      snapshot
        ? `${snapshot.bufferedAhead.toFixed(1)} s ahead (${bufferedPercentage.toFixed(0)}%)`
        : '—',
    ],
    [
      'Frames',
      snapshot && snapshot.totalFrames !== null
        ? `${snapshot.droppedFrames ?? 0} dropped / ${snapshot.totalFrames}`
        : '—',
    ],
    [
      'Volume',
      snapshot ? `${Math.round(snapshot.volume * 100)}%${snapshot.muted ? ' (muted)' : ''}` : '—',
    ],
    ['Rate', snapshot ? `${snapshot.playbackRate}x` : '—'],
    [
      'State',
      snapshot
        ? `${snapshot.paused ? 'paused' : 'playing'} · readyState ${snapshot.readyState}`
        : '—',
    ],
    ['Sources', String(sourceCount)],
    ['Source', source],
    ...(engine.error ? ([['Error', engine.error]] as [string, string][]) : []),
    ['Viewport', viewport],
  ]

  return (
    <div
      className="absolute top-3 left-3 z-40 max-h-[calc(100%-1.5rem)] w-[min(26rem,calc(100%-1.5rem))] overflow-auto rounded-lg bg-black/80 p-3 font-mono text-[11px] leading-[1.5] text-white shadow-lg backdrop-blur-sm"
      role="dialog"
      aria-label="Player debug information"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="font-semibold">Debug</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close debug information"
          className="rounded px-1.5 leading-none text-white/70 hover:bg-white/10 hover:text-white"
        >
          ×
        </button>
      </div>
      <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-0.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-white/60">{label}</dt>
            <dd className="break-all whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
})
