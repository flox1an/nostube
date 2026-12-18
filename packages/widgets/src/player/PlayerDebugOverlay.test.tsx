import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlayerDebugOverlay } from './PlayerDebugOverlay'

const baseEngine = {
  mode: 'native' as const,
  error: null,
  loading: false,
  qualityOptions: [],
  selectedQuality: undefined,
  activeQualityLabel: null,
}

const fakeVideo = (overrides: Record<string, unknown> = {}) => {
  const video = document.createElement('video')
  for (const [key, value] of Object.entries(overrides)) {
    Object.defineProperty(video, key, { configurable: true, writable: true, value })
  }
  return video
}

const rowValue = (label: string) => screen.getByText(label).nextElementSibling?.textContent

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('PlayerDebugOverlay', () => {
  it('shows what the media element and playback engine report', () => {
    const video = fakeVideo({
      currentTime: 60,
      duration: 120,
      videoWidth: 1920,
      videoHeight: 1080,
      clientWidth: 640,
      clientHeight: 360,
      buffered: {
        length: 2,
        start: (index: number) => [0, 50][index] ?? 0,
        end: (index: number) => [30, 100][index] ?? 0,
      },
      getVideoPlaybackQuality: () => ({
        creationTime: 0,
        totalVideoFrames: 240,
        droppedVideoFrames: 4,
        corruptedVideoFrames: 0,
      }),
      volume: 0.5,
      muted: true,
      playbackRate: 1.5,
      paused: true,
      readyState: 3,
      currentSrc: 'https://cdn.example/play.mp4',
    })

    render(
      <PlayerDebugOverlay
        video={video}
        engine={{
          ...baseEngine,
          mode: 'hls',
          selectedQuality: 1,
          qualityOptions: [
            { id: 0, label: '1080p' },
            { id: 1, label: '720p' },
          ],
          activeQualityLabel: '720p (auto)',
        }}
        bufferedPercentage={35}
        sourceUrl="https://cdn.example/video.mp4"
        sourceCount={3}
        eventId="event-123"
        onClose={vi.fn()}
      />
    )

    expect(rowValue('Event')).toBe('event-123')
    expect(rowValue('Engine')).toBe('hls')
    expect(rowValue('Quality')).toBe('720p (auto) / 720p')
    expect(rowValue('Video')).toBe('1920×1080 @ 640×360')
    expect(rowValue('Time')).toBe('60.00 / 120.00 s')
    expect(rowValue('Buffer')).toBe('40.0 s ahead (35%)')
    expect(rowValue('Frames')).toBe('4 dropped / 240')
    expect(rowValue('Volume')).toBe('50% (muted)')
    expect(rowValue('Rate')).toBe('1.5x')
    expect(rowValue('State')).toBe('paused · readyState 3')
    expect(rowValue('Sources')).toBe('3')
    expect(rowValue('Source')).toBe('https://cdn.example/play.mp4')
  })

  it('falls back to placeholders without a video or selected quality', () => {
    render(
      <PlayerDebugOverlay
        video={null}
        engine={{
          ...baseEngine,
          mode: 'native',
          loading: true,
          error: 'configured source failed',
        }}
        bufferedPercentage={0}
        sourceUrl="https://cdn.example/fallback.mp4"
        sourceCount={1}
        onClose={vi.fn()}
      />
    )

    expect(rowValue('Engine')).toBe('native (loading)')
    expect(rowValue('Quality')).toBe('— / —')
    expect(rowValue('Video')).toBe('—')
    expect(rowValue('Time')).toBe('—')
    expect(rowValue('Buffer')).toBe('—')
    expect(rowValue('Frames')).toBe('—')
    expect(rowValue('Volume')).toBe('—')
    expect(rowValue('Rate')).toBe('—')
    expect(rowValue('State')).toBe('—')
    expect(rowValue('Source')).toBe('https://cdn.example/fallback.mp4')
    expect(rowValue('Error')).toBe('configured source failed')
  })

  it('refreshes the snapshot while mounted', () => {
    vi.useFakeTimers()
    const video = fakeVideo({
      currentTime: 10,
      duration: 100,
      currentSrc: 'https://cdn.example/a.mp4',
    })

    render(
      <PlayerDebugOverlay
        video={video}
        engine={baseEngine}
        bufferedPercentage={0}
        sourceUrl="https://cdn.example/a.mp4"
        sourceCount={1}
        onClose={vi.fn()}
      />
    )

    expect(rowValue('Time')).toBe('10.00 / 100.00 s')
    Object.defineProperty(video, 'currentTime', { configurable: true, value: 25 })
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(rowValue('Time')).toBe('25.00 / 100.00 s')
  })

  it('calls onClose from the close button', () => {
    const onClose = vi.fn()
    render(
      <PlayerDebugOverlay
        video={null}
        engine={baseEngine}
        bufferedPercentage={0}
        sourceUrl={null}
        sourceCount={0}
        onClose={onClose}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close debug information' }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
