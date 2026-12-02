/** Width / height from a NIP-71 `dim` value such as "1080x1920", or null. */
export function dimensionsToAspectRatio(dimensions?: string): number | null {
  if (!dimensions) return null
  const match = /^(\d+)x(\d+)$/i.exec(dimensions.trim())
  if (!match) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  return width / height
}

const APP_HEIGHT = 'var(--app-height, 100dvh)'

/** Widest a short may grow at full height: 9:16 for portrait or unknown, wider for square and landscape. */
export function maxWidthForAspectRatio(aspectRatio: number | null): string {
  if (aspectRatio === null || aspectRatio < 0.9) return `calc(${APP_HEIGHT} * 9 / 16)`
  if (aspectRatio <= 1.1) return `calc(${APP_HEIGHT} * 0.85)`
  return `calc(${APP_HEIGHT} * 0.95)`
}
