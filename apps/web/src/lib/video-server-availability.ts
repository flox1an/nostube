import type { BlossomServer } from '@nostube/core'
import { extractBlossomHash } from '@nostube/core/video-event'
import { normalizeServerUrl } from '@nostube/core/blossom-utils'

type ServerStatus = 'unknown' | 'checking' | 'available' | 'unavailable' | 'error'

export interface ServerInfo {
  url: string
  name: string
  source: 'video-url' | 'config' | 'user'
}

export interface ServerAvailability extends ServerInfo {
  status: ServerStatus
  statusCode?: number
  contentLength?: number
  redirected?: boolean
  lastChecked?: number
}

export function extractServerList(
  videoUrls: string[],
  configServers?: BlossomServer[],
  userServers?: string[]
): ServerInfo[] {
  const serverMap = new Map<string, ServerInfo>()

  for (const url of videoUrls) {
    if (url.includes('?origin=') || url.includes('?xs=')) continue
    try {
      const urlObj = new URL(url)
      const { sha256 } = extractBlossomHash(url)
      if (sha256) {
        const normalized = normalizeServerUrl(urlObj.origin)
        if (!serverMap.has(normalized)) {
          serverMap.set(normalized, {
            url: normalized,
            name: new URL(normalized).hostname,
            source: 'video-url',
          })
        }
      }
    } catch {
      // Invalid URL, skip
    }
  }

  if (userServers && userServers.length > 0) {
    for (const serverUrl of userServers) {
      const normalized = normalizeServerUrl(serverUrl)
      if (!serverMap.has(normalized)) {
        serverMap.set(normalized, {
          url: normalized,
          name: new URL(normalized).hostname,
          source: 'user',
        })
      }
    }
  }

  if (configServers && configServers.length > 0) {
    for (const server of configServers) {
      const normalized = normalizeServerUrl(server.url)
      if (!serverMap.has(normalized)) {
        serverMap.set(normalized, {
          url: normalized,
          name: server.name || new URL(normalized).hostname,
          source: 'config',
        })
      }
    }
  }

  return Array.from(serverMap.values()).sort((a, b) => {
    if (a.source === 'video-url' && b.source !== 'video-url') return -1
    if (a.source !== 'video-url' && b.source === 'video-url') return 1
    return a.name.localeCompare(b.name)
  })
}

export async function checkBlossomServer(
  serverUrl: string,
  sha256: string,
  ext: string,
  includeRedirected = false
): Promise<Omit<ServerAvailability, 'url' | 'name' | 'source'>> {
  const normalizedUrl = normalizeServerUrl(serverUrl)
  const fileUrl = `${normalizedUrl}/${sha256}.${ext}`

  try {
    const response = await fetch(fileUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(5000),
    })
    const contentLength = response.headers.get('content-length')
    return {
      status: response.ok ? 'available' : 'unavailable',
      statusCode: response.status,
      contentLength: contentLength ? parseInt(contentLength) : undefined,
      ...(includeRedirected ? { redirected: response.redirected } : {}),
      lastChecked: Date.now(),
    }
  } catch {
    return { status: 'error', lastChecked: Date.now() }
  }
}
