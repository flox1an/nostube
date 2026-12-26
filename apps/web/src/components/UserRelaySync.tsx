import { useEffect, useRef } from 'react'
import { invalidatePublicationSession } from '@nostube/widgets/publication'
import { useAppContext } from '@/hooks/useAppContext'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { normalizeRelayUrl } from '@/lib/utils'

/**
 * Normalizes and deduplicates the local Video Feed Relay list (`config.relays`), and
 * invalidates the in-memory outgoing delivery tracker on account switch or logout.
 *
 * By cross-client spec (RELAY_OUTBOX_SPEC.md §1), Video Feed Relays stay strictly
 * separate from the user's public NIP-65 `kind 10002` Inbox/Outbox list and local
 * Private Relays. Syncing or editing `kind 10002` never mutates `config.relays`.
 */
export function UserRelaySync() {
  const { updateConfig } = useAppContext()
  const { user } = useCurrentUser()
  const prevPubkeyRef = useRef<string | undefined>(user?.pubkey)

  useEffect(() => {
    if (prevPubkeyRef.current !== user?.pubkey) {
      prevPubkeyRef.current = user?.pubkey
      invalidatePublicationSession()
    }
  }, [user?.pubkey])

  useEffect(() => {
    updateConfig(currentConfig => {
      const existingRelays = currentConfig.relays || []
      const dedupedRelays: typeof existingRelays = []
      const seenUrls = new Set<string>()
      let changed = false

      for (const relay of existingRelays) {
        const normalizedUrl = normalizeRelayUrl(relay.url)
        if (!normalizedUrl) {
          changed = true
          continue
        }

        if (relay.url !== normalizedUrl) {
          changed = true
        }

        if (seenUrls.has(normalizedUrl)) {
          changed = true
          continue
        }

        dedupedRelays.push(
          relay.url === normalizedUrl
            ? relay
            : {
                ...relay,
                url: normalizedUrl,
              }
        )
        seenUrls.add(normalizedUrl)
      }

      if (!changed) {
        return currentConfig
      }

      return {
        ...currentConfig,
        relays: dedupedRelays,
      }
    })
  }, [updateConfig])

  return null
}
