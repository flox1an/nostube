import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useControlsVisibility } from './useControlsVisibility'

describe('useControlsVisibility', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('keeps controls visible while paused or seeking and hides them after playback starts', () => {
    const { result } = renderHook(() =>
      useControlsVisibility({ isPlaying: false, hideDelay: 1000 })
    )
    expect(result.current.isVisible).toBe(true)

    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(result.current.isVisible).toBe(true)

    const { result: playing, rerender } = renderHook(
      ({ isPlaying, isSeeking = false }) =>
        useControlsVisibility({ isPlaying, isSeeking, hideDelay: 1000 }),
      { initialProps: { isPlaying: true, isSeeking: false } }
    )

    act(() => {
      vi.advanceTimersByTime(0)
    })
    expect(playing.current.isVisible).toBe(true)
    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(playing.current.isVisible).toBe(true)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(playing.current.isVisible).toBe(false)

    rerender({ isPlaying: true, isSeeking: true })
    act(() => {
      vi.advanceTimersByTime(0)
    })
    expect(playing.current.isVisible).toBe(true)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(playing.current.isVisible).toBe(true)

    rerender({ isPlaying: true, isSeeking: false })
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(playing.current.isVisible).toBe(false)

    rerender({ isPlaying: false, isSeeking: false })
    act(() => {
      vi.advanceTimersByTime(0)
    })
    expect(playing.current.isVisible).toBe(true)
  })

  it('shows controls on interaction and hides them again after the delay', () => {
    const { result } = renderHook(() => useControlsVisibility({ isPlaying: true, hideDelay: 2000 }))

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(result.current.isVisible).toBe(false)

    act(() => result.current.showControls())
    expect(result.current.isVisible).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(result.current.isVisible).toBe(true)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current.isVisible).toBe(false)
  })
})
