import langs from 'langs'

/**
 * Detects and filters out corrupted relay URLs that may contain:
 * - Multiple URLs concatenated together
 * - URL-encoded spaces (%20)
 * - Non-relay text mixed in (e.g., "avatar")
 *
 * Returns an array with the valid relay URL, or an empty array if corrupted.
 */
export function sanitizeRelayUrl(url: string): string[] {
  const trimmed = url.trim()
  if (!trimmed) return []

  // Check for corruption patterns:
  // - Multiple wss:// or ws:// protocols (concatenated URLs)
  // - URL-encoded spaces (%20)
  // - Whitespace in the URL
  // - Suspicious keywords like "avatar"
  const wssCount = (trimmed.match(/wss:\/\//g) || []).length
  const wsCount = (trimmed.match(/ws:\/\//g) || []).length
  const hasMultipleProtocols = wssCount > 1 || wsCount > 1 || wssCount + wsCount > 1
  const hasCorruptionPatterns =
    trimmed.includes('%20') || trimmed.includes('avatar') || /\s/.test(trimmed)

  // If the URL shows signs of corruption, ignore it completely
  if (hasMultipleProtocols || hasCorruptionPatterns) {
    return [] // Corrupted - ignore
  }

  // Normal relay URL - normalize and return
  return [normalizeRelayUrl(trimmed)]
}

/**
 * Normalizes a relay URL:
 * - Removes trailing slashes
 * - Ensures wss:// protocol (adds if missing)
 * - Trims whitespace
 */
export function normalizeRelayUrl(url: string): string {
  const trimmed = url.trim()
  if (!trimmed) return trimmed

  // Add protocol if missing
  let normalized = trimmed
  if (!normalized.includes('://')) {
    normalized = `wss://${normalized}`
  }

  // Remove trailing slashes
  normalized = normalized.replace(/\/+$/, '')

  return normalized
}

/**
 * Combines multiple relay arrays with normalization and deduplication.
 * First arrays have priority (will appear first in the result).
 * URLs are normalized (trailing slashes removed, wss:// ensured) before deduplication.
 */
export function combineRelays(relayArrays: string[][]): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const relayArray of relayArrays) {
    for (const relay of relayArray) {
      const normalized = normalizeRelayUrl(relay)
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized)
        result.push(normalized)
      }
    }
  }

  return result
}

export function nowInSecs() {
  return Math.floor(Date.now() / 1000)
}

export const formatBlobUrl = (url: string) => {
  return url.replace('https://', '').replace('http://', '').replace(/\/.*$/, '')
}

export function buildAdvancedMimeType(
  baseMimetype: string | undefined,
  videoCodec?: string,
  audioCodec?: string
): string {
  const mimeType = baseMimetype || 'video/mp4'
  if (/codecs\s*=/.test(mimeType)) return mimeType
  const clean = mimeType.replace(/;\s*$/, '').trim()
  const codecs = [videoCodec, audioCodec].filter(Boolean)
  return codecs.length ? `${clean}; codecs="${codecs.join(',')}"` : clean
}

/**
 * Maps a BCP-47/ISO language code (e.g. 'en', 'en-US', 'fr', 'de-DE') to a human-readable language name.
 * Falls back to the code itself if not found.
 * Examples:
 *   'en' => 'English'
 *   'en-US' => 'English (United States)'
 *   'fr' => 'French'
 *   'de-DE' => 'German (Germany)'
 */
export function getLanguageLabel(lang: string): string {
  if (!lang) return ''
  // Split language and region
  const [language, region] = lang.split(/[-_]/)
  const entry =
    langs.where('1', language) ||
    langs.where('2', language) ||
    langs.where('2T', language) ||
    langs.where('2B', language) ||
    langs.where('3', language)
  if (!entry) return lang
  let label = entry.name
  if (region) {
    const code = region.toUpperCase()
    let regionName = code
    try {
      regionName = new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code
    } catch {
      // Fall back to the region code when DisplayNames is unavailable or rejects it.
    }
    label += ` (${regionName})`
  }
  return label
}

/**
 * Add file extension to URL based on MIME type if missing
 * This is needed for image proxies that detect file type from extension
 */
export function ensureFileExtension(url: string, mimeType?: string): string {
  if (!url || !mimeType) return url

  // Check if URL already has an extension
  const urlObj = new URL(url)
  const pathname = urlObj.pathname
  const hasExtension = /\.\w+$/.test(pathname)

  if (hasExtension) return url

  // Map MIME types to extensions
  const extensionMap: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
  }

  const extension = extensionMap[mimeType.toLowerCase()]
  if (!extension) return url

  // Append extension to the pathname
  urlObj.pathname += extension
  return urlObj.toString()
}

function bigIntHash(str: string): string {
  let hash = BigInt(0)
  for (let i = 0; i < str.length; i++) {
    hash = (hash << BigInt(5)) - hash + BigInt(str.charCodeAt(i))
    hash &= BigInt('0xFFFFFFFFFFFFFFFF') // simulate 64-bit unsigned
  }
  return hash.toString(16) // hex string
}

export function hashObjectBigInt(obj: object): string {
  const json = JSON.stringify(obj, Object.keys(obj).sort())
  return bigIntHash(json)
}
