import { useEffect, useRef, useState, type RefObject } from 'react'
import { cn } from '@/lib/utils'

/**
 * Thin playback bar at the bottom of the shorts deck; drag on it to seek. The fill is written
 * straight to the DOM every frame, so playback never re-renders React. Pointer-only: the
 * keyboard seeks with the arrow keys (ShortsVideoPage).
 */
export function ShortProgressBar({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }) {
  const fillRef = useRef<HTMLDivElement>(null)
  const [scrubbing, setScrubbing] = useState(false)

  useEffect(() => {
    let frame = 0
    const tick = () => {
      const video = videoRef.current
      const fill = fillRef.current
      if (video && fill) {
        const progress = video.duration > 0 ? video.currentTime / video.duration : 0
        fill.style.transform = `scaleX(${progress})`
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [videoRef])

  const seek = (event: React.PointerEvent<HTMLDivElement>) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(video.duration)) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1)
    video.currentTime = ratio * video.duration
  }

  return (
    <div
      aria-hidden="true"
      data-no-drag
      className="flex h-5 w-full cursor-pointer touch-none items-end"
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
        setScrubbing(true)
        seek(event)
      }}
      onPointerMove={event => {
        if (scrubbing) seek(event)
      }}
      onPointerUp={() => setScrubbing(false)}
      onPointerCancel={() => setScrubbing(false)}
    >
      <div className={cn('w-full bg-white/30 transition-[height]', scrubbing ? 'h-1.5' : 'h-0.5')}>
        <div
          ref={fillRef}
          className="h-full origin-left bg-white"
          style={{ transform: 'scaleX(0)' }}
        />
      </div>
    </div>
  )
}
