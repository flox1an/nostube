import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSeekAccumulator } from './useSeekAccumulator'

const press = (fn: () => void) => act(async () => fn())
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))

describe('useSeekAccumulator', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('seeks on every press immediately and counts the total until the presses stop', async () => {
    const onSeek = vi.fn()
    const { result } = renderHook(() =>
      useSeekAccumulator({ onSeek, stepSize: 5, displayMs: 1000 })
    )

    await press(() => result.current.addSeek('forward'))
    await press(() => result.current.addSeek('forward'))
    expect(onSeek.mock.calls).toEqual([[5], [5]])
    expect(result.current).toMatchObject({ accumulatedTime: 10, isAccumulating: true })

    await press(() => result.current.addSeek('backward', 10))
    expect(onSeek.mock.calls).toEqual([[5], [5], [-10]])
    expect(result.current.accumulatedTime).toBe(0)

    await wait(999)
    expect(result.current.isAccumulating).toBe(true)
    await wait(1)
    expect(result.current).toMatchObject({ accumulatedTime: 0, isAccumulating: false })
  })

  it('restarts the display window on each press', async () => {
    const onSeek = vi.fn()
    const { result } = renderHook(() => useSeekAccumulator({ onSeek, displayMs: 1000 }))

    await press(() => result.current.addSeek('forward'))
    await wait(800)
    await press(() => result.current.addSeek('forward'))
    await wait(800)
    expect(result.current).toMatchObject({ accumulatedTime: 10, isAccumulating: true })
    await wait(200)
    expect(result.current).toMatchObject({ accumulatedTime: 0, isAccumulating: false })
  })
})
