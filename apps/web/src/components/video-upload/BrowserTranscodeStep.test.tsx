import { render, screen, fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserTranscodeStep } from './BrowserTranscodeStep'
import type { TranscodeSourceMeta, ResolutionOption } from '@nostube/core/video-transcode'

vi.mock('./TranscodeVariantPicker', () => ({
  TranscodeVariantPicker: () => <div data-testid="variant-picker" />,
}))

const sourceMeta: TranscodeSourceMeta = {
  width: 1920,
  height: 1080,
  duration: 60,
  sizeMB: 200,
  bitrateMbps: 5,
  videoCodec: 'avc1',
  mimeType: 'video/mp4',
}

const availableResolutionOptions: ResolutionOption[] = [
  { height: 1080, suggestedCodec: 'avc' },
  { height: 720, suggestedCodec: 'avc' },
  { height: 480, suggestedCodec: 'avc' },
]

const mocks = vi.hoisted(() => ({ useVideoTranscode: vi.fn() }))
vi.mock('@/hooks/useVideoTranscode', () => ({ useVideoTranscode: mocks.useVideoTranscode }))

function mockWaitingState() {
  mocks.useVideoTranscode.mockReturnValue({
    status: 'waiting',
    sourceMeta,
    availableResolutionOptions,
    variantProgress: [],
    error: null,
    supported: true,
    analyze: vi.fn(),
    startTranscode: vi.fn(),
    cancel: vi.fn(),
  })
}

const file = new File(['x'], 'video.mp4', { type: 'video/mp4' })

describe('BrowserTranscodeStep recommended-defaults flow', () => {
  it('shows a concise recommended summary and lets the creator proceed without opening Advanced settings', () => {
    mockWaitingState()
    const onStartBackground = vi.fn().mockResolvedValue(undefined)

    render(
      <BrowserTranscodeStep
        file={file}
        onStartBackground={onStartBackground}
        onComplete={vi.fn()}
        onSkip={vi.fn()}
      />
    )

    // Recommended summary is visible up front.
    expect(screen.getByText(/MP4/i)).toBeInTheDocument()
    expect(screen.getByText(/Balanced quality/i)).toBeInTheDocument()

    // Advanced controls are not shown until the disclosure is opened.
    expect(screen.queryByText('Output format')).not.toBeInTheDocument()
    expect(screen.queryByText('Quality preset')).not.toBeInTheDocument()

    // The primary action is reachable immediately.
    fireEvent.click(screen.getByRole('button', { name: /optimise & upload/i }))
    expect(onStartBackground).toHaveBeenCalledOnce()
  })

  it('reveals format, resolution and quality controls behind Advanced video settings', () => {
    mockWaitingState()

    render(
      <BrowserTranscodeStep
        file={file}
        onStartBackground={vi.fn().mockResolvedValue(undefined)}
        onComplete={vi.fn()}
        onSkip={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /advanced video settings/i }))

    expect(screen.getByText('Output format')).toBeInTheDocument()
    expect(screen.getByText('Quality preset')).toBeInTheDocument()
    expect(screen.getByText('Resolutions')).toBeInTheDocument()
  })
})

describe('custom video settings', () => {
  const key = 'nostube_transcode_preferences'
  afterEach(() => localStorage.removeItem(key))

  function openSettings(format: string) {
    mockWaitingState()
    localStorage.setItem(
      key,
      JSON.stringify({
        format,
        heights: [2160, 1080, 480],
        quality: 'compact',
        keepOriginal: false,
      })
    )
    const start = vi.fn().mockResolvedValue(undefined)
    const skip = vi.fn()
    render(
      <BrowserTranscodeStep
        manual
        file={file}
        onStartBackground={start}
        onComplete={vi.fn()}
        onSkip={skip}
      />
    )
    expect(screen.getByText('Output format')).toBeInTheDocument()
    expect(start).not.toHaveBeenCalled()
    expect(skip).not.toHaveBeenCalled()
    return start
  }

  it('waits for confirmation and keeps unavailable preferences for larger sources', () => {
    const start = openSettings('mp4')
    expect(screen.getByText('Compact')).toHaveAttribute('data-state', 'on')
    fireEvent.click(screen.getByRole('button', { name: /optimise & upload/i }))
    expect(start.mock.calls[0][0]).toMatchObject([{ targetHeight: 1080 }, { targetHeight: 480 }])
    expect(JSON.parse(localStorage.getItem(key)!).heights).toEqual([2160, 1080, 480])
  })

  it('offers the HLS source once and lets users forget the settings', () => {
    const start = openSettings('hls')
    expect(screen.getAllByText(/1080p/)).toHaveLength(1)
    fireEvent.click(screen.getByRole('checkbox', { name: /remember settings/i }))
    fireEvent.click(screen.getByRole('button', { name: /generate hls & upload/i }))
    expect(start.mock.calls[0][0]).toMatchObject([
      { targetHeight: 1080, passthrough: true },
      { targetHeight: 480 },
    ])
    expect(JSON.parse(localStorage.getItem(key)!)).toBeNull()
  })
})
