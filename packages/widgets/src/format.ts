import { formatTimestamp } from '@nostube/core/format-utils'

/** 125 -> "2:05", 3725 -> "1:02:05". */
export function formatDuration(totalSeconds: number): string {
  return formatTimestamp(Math.max(0, totalSeconds))
}

export function formatDate(unixSeconds: number, locale?: string): string {
  return new Date(unixSeconds * 1000).toLocaleDateString(locale, { dateStyle: 'medium' })
}
