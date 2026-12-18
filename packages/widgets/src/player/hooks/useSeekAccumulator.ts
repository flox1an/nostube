import { useState, useCallback, useRef, useEffect } from 'react'

interface UseSeekAccumulatorProps {
  onSeek: (deltaSeconds: number) => void
  stepSize?: number
  /** How long the accumulated total stays on screen after the last seek. */
  displayMs?: number
}

interface UseSeekAccumulatorResult {
  /** Seek immediately and add the step to the accumulated total (positive = forward) */
  addSeek: (direction: 'forward' | 'backward', customStepSize?: number) => void
  /** Current accumulated seek time (for display) */
  accumulatedTime: number
  /** Whether the total is still shown */
  isAccumulating: boolean
}

/**
 * Seeks immediately on every call, like YouTube's arrow keys: the video jumps right away while the
 * progress bar total ("+5", "+10", …) counts up and clears once the presses stop.
 */
export function useSeekAccumulator({
  onSeek,
  stepSize = 5,
  displayMs = 1000,
}: UseSeekAccumulatorProps): UseSeekAccumulatorResult {
  const [accumulatedTime, setAccumulatedTime] = useState(0)
  const [isAccumulating, setIsAccumulating] = useState(false)

  const displayTimeoutRef = useRef<number | null>(null)
  const accumulatedRef = useRef(0)
  const onSeekRef = useRef(onSeek)

  useEffect(() => {
    onSeekRef.current = onSeek
  }, [onSeek])

  const clearDisplayTimeout = useCallback(() => {
    if (displayTimeoutRef.current !== null) {
      clearTimeout(displayTimeoutRef.current)
      displayTimeoutRef.current = null
    }
  }, [])

  const addSeek = useCallback(
    (dir: 'forward' | 'backward', customStepSize?: number) => {
      const step = customStepSize ?? stepSize
      const delta = dir === 'forward' ? step : -step
      onSeekRef.current(delta)
      accumulatedRef.current += delta

      setAccumulatedTime(accumulatedRef.current)
      setIsAccumulating(true)

      clearDisplayTimeout()
      displayTimeoutRef.current = window.setTimeout(() => {
        displayTimeoutRef.current = null
        accumulatedRef.current = 0
        setAccumulatedTime(0)
        setIsAccumulating(false)
      }, displayMs)
    },
    [stepSize, displayMs, clearDisplayTimeout]
  )

  useEffect(() => clearDisplayTimeout, [clearDisplayTimeout])

  return {
    addSeek,
    accumulatedTime,
    isAccumulating,
  }
}
