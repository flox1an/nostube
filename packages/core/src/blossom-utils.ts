import type { NostrEvent } from 'nostr-tools'

/**
 * Encode a Nostr auth event as standard Base64 for the Blossom Authorization header.
 * BUD-01 / NIP-98 use plain Base64 (with + / and = padding) — not Base64url.
 */
export function encodeAuthToken(event: NostrEvent): string {
  return btoa(JSON.stringify(event))
}

/**
 * Extract the domain name from a server URL for BUD-11 server tags.
 * Returns lowercase hostname only (e.g., "cdn.example.com"), not a full URL.
 */
export function extractServerDomain(serverUrl: string): string {
  try {
    return new URL(serverUrl).hostname.toLowerCase()
  } catch {
    return serverUrl
      .replace(/^https?:\/\//, '')
      .replace(/[:/].*$/, '')
      .toLowerCase()
  }
}

/**
 * Format bytes to human-readable size (MB or GB)
 */
export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes === 0) return 'size unknown'
  const mb = bytes / (1024 * 1024)
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`
  }
  const gb = mb / 1024
  return `${gb.toFixed(2)} GB`
}

/**
 * Normalize a server URL to a consistent format (remove trailing slash, remove path, preserve port)
 */
export function normalizeServerUrl(url: string): string {
  try {
    const urlObj = new URL(url)
    // Normalize: protocol + lowercase host (with port) - no trailing slash, no path
    return `${urlObj.protocol}//${urlObj.host.toLowerCase()}`
  } catch {
    // Fallback: just remove trailing slash
    return url.replace(/\/$/, '')
  }
}
