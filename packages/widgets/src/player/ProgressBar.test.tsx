import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProgressBar } from './ProgressBar'

const renderProgressBar = (seekIndicator?: { delta: number; active: boolean }) =>
  render(
    <ProgressBar
      currentTime={20}
      duration={100}
      bufferedPercentage={20}
      onSeek={vi.fn()}
      seekIndicator={seekIndicator}
      showTimelineMarkers={false}
    />
  )

describe('ProgressBar seek indicator', () => {
  it('shows the running seek total as a signed pill while active', () => {
    const { rerender } = renderProgressBar({ delta: 10, active: true })
    let pillLabel = screen.getByText('+10')
    expect(pillLabel).toHaveClass('opacity-100')

    rerender(
      <ProgressBar
        currentTime={20}
        duration={100}
        bufferedPercentage={20}
        onSeek={vi.fn()}
        seekIndicator={{ delta: -5, active: true }}
        showTimelineMarkers={false}
      />
    )
    pillLabel = screen.getByText('-5')
    expect(pillLabel).toHaveClass('opacity-100')
  })

  it('hides the pill once the seek total is no longer active', () => {
    const { container } = renderProgressBar({ delta: 10, active: false })

    expect(container.querySelector('.tabular-nums')).toHaveClass('opacity-0')
  })
})
