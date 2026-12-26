import { createContext, type ReactNode, useCallback, useContext, useMemo } from 'react'
import { useEventStore } from 'applesauce-react/hooks'
import { publishRelays } from '@nostube/widgets/publish-relays'
import {
  buildNip65Tags,
  nip65InboxUrls,
  nip65OutboxUrls,
  ownListPublishRelays,
  parseNip65RelayConfigs,
  type Nip65RelayConfig,
} from '@nostube/core/outbox-router'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useAppContext } from '@/hooks/useAppContext'
import { useUserRelays as useUserRelayList, type UserRelayInfo } from '@/hooks/useUserRelays'
import { METADATA_RELAYS } from '@/constants/relays'
import { relayPool } from '@/nostr/core'
import { nowInSecs } from '@/lib/utils'

interface UserRelaysContextValue {
  /** Synced NIP-65 `kind 10002` relay entries for the signed-in user (null when signed out / none yet). */
  relays: UserRelayInfo[] | null
  /** Convenience non-null array of synced NIP-65 entries for Settings UI. */
  ownNip65Relays: Nip65RelayConfig[]
  readRelays: string[] | null
  writeRelays: string[] | null
  isLoading: boolean
  canPublish: boolean
  /**
   * Builds and publishes a `kind 10002` NIP-65 relay list to old + new Outbox/Inbox,
   * configured write relays, and metadata relays (never exposing local Private Relays).
   */
  publishNip65Relays: (nextRelays: readonly Nip65RelayConfig[]) => Promise<Nip65RelayConfig[]>
}

const UserRelaysContext = createContext<UserRelaysContextValue>({
  relays: null,
  ownNip65Relays: [],
  readRelays: null,
  writeRelays: null,
  isLoading: false,
  canPublish: false,
  publishNip65Relays: async () => {
    throw new Error('UserRelaysProvider is not mounted')
  },
})

interface UserRelaysProviderProps {
  children: ReactNode
}

/**
 * Provides the logged-in user's relays (from their NIP-65 `kind 10002` list) to the component tree.
 * Kept strictly separate from local Video Feed Relays (`config.relays`) and Private Relays.
 */
export function UserRelaysProvider({ children }: UserRelaysProviderProps) {
  const { user } = useCurrentUser()
  const { config } = useAppContext()
  const eventStore = useEventStore()
  const { data: relayList, isLoading } = useUserRelayList(user?.pubkey)

  const publishNip65Relays = useCallback(
    async (nextRelays: readonly Nip65RelayConfig[]): Promise<Nip65RelayConfig[]> => {
      if (!user?.signer) {
        throw new Error('Sign in with a signing account to publish your NIP-65 relay list')
      }

      const tags = buildNip65Tags(nextRelays)
      const normalized = parseNip65RelayConfigs(tags)
      if (normalized.length === 0) {
        throw new Error('Add at least one valid public wss:// relay before publishing NIP-65')
      }

      const existingEvent = eventStore.getReplaceable(10002, user.pubkey)
      const previousConfigs = parseNip65RelayConfigs(existingEvent)
      const previousRelays = previousConfigs.map(r => r.url)
      const newOutbox = nip65OutboxUrls(normalized)
      const newInbox = nip65InboxUrls(normalized)
      const configuredWriteRelays = config.relays
        .filter(r => r.tags.includes('write'))
        .map(r => r.url)

      // Never publish or leak local Private Relays in public kind 10002.
      const targets = ownListPublishRelays({
        ownOutbox: [...newOutbox, ...newInbox],
        previousRelays,
        configuredWriteRelays,
        metadataRelays: METADATA_RELAYS,
      })

      const template = {
        kind: 10002,
        created_at: Math.max(nowInSecs(), (existingEvent?.created_at ?? 0) + 1),
        tags,
        content: '',
      }

      const signed = await user.signer.signEvent(template)
      await publishRelays({
        pool: relayPool,
        event: signed,
        relays: targets,
        label: 'NIP-65 relay list',
      })
      eventStore.add(signed)
      return normalized
    },
    [config.relays, eventStore, user]
  )

  const value = useMemo<UserRelaysContextValue>(() => {
    const canPublish = Boolean(user?.signer)
    if (!user || !relayList || relayList.length === 0) {
      return {
        relays: null,
        ownNip65Relays: [],
        readRelays: null,
        writeRelays: null,
        isLoading: Boolean(user && isLoading),
        canPublish,
        publishNip65Relays,
      }
    }

    const readRelays = nip65InboxUrls(relayList)
    const writeRelays = nip65OutboxUrls(relayList)

    return {
      relays: relayList,
      ownNip65Relays: relayList,
      readRelays: readRelays.length > 0 ? readRelays : null,
      writeRelays: writeRelays.length > 0 ? writeRelays : null,
      isLoading,
      canPublish,
      publishNip65Relays,
    }
  }, [isLoading, publishNip65Relays, relayList, user])

  return <UserRelaysContext.Provider value={value}>{children}</UserRelaysContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUserRelaysContext(): UserRelaysContextValue {
  return useContext(UserRelaysContext)
}
