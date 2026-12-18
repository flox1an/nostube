import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VolumeControl } from './VolumeControl'

vi.mock('../components/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('../components/kbd', () => ({
  Kbd: ({ children }: { children: React.ReactNode }) => <kbd>{children}</kbd>,
}))

const renderControl = (overrides: Partial<Parameters<typeof VolumeControl>[0]> = {}) => {
  const onVolumeChange = vi.fn()
  const onToggleMute = vi.fn()
  const view = render(
    <VolumeControl
      volume={0.8}
      isMuted={false}
      onVolumeChange={onVolumeChange}
      onToggleMute={onToggleMute}
      {...overrides}
    />
  )
  return { ...view, onVolumeChange, onToggleMute }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('VolumeControl', () => {
  it('toggles mute from the icon button and reflects volume in the slider', () => {
    const { onToggleMute, rerender } = renderControl()
    const button = screen.getByRole('button')
    const muteLabel = button.getAttribute('aria-label')
    fireEvent.click(button)
    expect(onToggleMute).toHaveBeenCalledOnce()

    const slider = screen.getByRole('slider')
    expect(slider).toHaveAttribute('aria-valuenow', '80')
    expect(slider).toHaveAttribute('aria-valuetext', '80%')

    rerender(<VolumeControl volume={0.8} isMuted onVolumeChange={vi.fn()} onToggleMute={vi.fn()} />)
    expect(screen.getByRole('button').getAttribute('aria-label')).not.toBe(muteLabel)
  })

  it('changes volume with keyboard controls and step sizes', () => {
    const { onVolumeChange } = renderControl()
    const slider = screen.getByRole('slider')

    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(onVolumeChange.mock.lastCall?.[0]).toBeCloseTo(0.85)
    fireEvent.keyDown(slider, { key: 'ArrowUp', shiftKey: true })
    expect(onVolumeChange.mock.lastCall?.[0]).toBeCloseTo(0.9)
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(onVolumeChange.mock.lastCall?.[0]).toBeCloseTo(0.75)
    fireEvent.keyDown(slider, { key: 'ArrowDown', shiftKey: true })
    expect(onVolumeChange.mock.lastCall?.[0]).toBeCloseTo(0.7)
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(onVolumeChange).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(slider, { key: 'End' })
    expect(onVolumeChange).toHaveBeenLastCalledWith(1)

    const calls = onVolumeChange.mock.calls.length
    fireEvent.keyDown(slider, { key: 'Enter' })
    expect(onVolumeChange).toHaveBeenCalledTimes(calls)
  })

  it('clamps keyboard volume changes at 0 and 1', () => {
    const { onVolumeChange, rerender } = renderControl({ volume: 0.98 })
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' })
    expect(onVolumeChange).toHaveBeenLastCalledWith(1)

    rerender(
      <VolumeControl
        volume={0.02}
        isMuted={false}
        onVolumeChange={onVolumeChange}
        onToggleMute={vi.fn()}
      />
    )
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowLeft' })
    expect(onVolumeChange).toHaveBeenLastCalledWith(0)
  })

  it('drags the slider with global mouse events and clamps to the track', () => {
    const { onVolumeChange } = renderControl()
    const slider = screen.getByRole('slider')
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      width: 200,
      right: 300,
      top: 0,
      bottom: 20,
      height: 20,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    })

    fireEvent.mouseDown(slider, { clientX: 150 })
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.25)
    fireEvent.mouseMove(window, { clientX: 250 })
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.75)
    fireEvent.mouseMove(window, { clientX: 500 })
    expect(onVolumeChange).toHaveBeenLastCalledWith(1)

    fireEvent.mouseUp(window)
    onVolumeChange.mockClear()
    fireEvent.mouseMove(window, { clientX: 150 })
    expect(onVolumeChange).not.toHaveBeenCalled()
  })

  it('expands on hover and collapses after leaving; manages focus state', () => {
    vi.useFakeTimers()
    const { container } = renderControl()
    const root = container.firstElementChild as HTMLElement
    const collapsible = root.querySelector('.overflow-hidden') as HTMLElement
    const slider = screen.getByRole('slider')

    expect(collapsible).toHaveClass('w-0')
    fireEvent.mouseEnter(root)
    expect(collapsible).toHaveClass('w-20')

    fireEvent.mouseLeave(root)
    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(collapsible).toHaveClass('w-20')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(collapsible).toHaveClass('w-0')

    fireEvent.focus(slider)
    expect(collapsible).toHaveClass('w-20')
    fireEvent.blur(slider, { relatedTarget: slider })
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(collapsible).toHaveClass('w-20')

    fireEvent.blur(slider, { relatedTarget: document.body })
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(collapsible).toHaveClass('w-0')
  })
})
