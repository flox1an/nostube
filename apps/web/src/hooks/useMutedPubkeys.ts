import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { use$, useEventStore } from 'applesauce-react/hooks'
import { getPublicMutedThings } from 'applesauce-common/helpers'
import { publishRelays } from '@nostube/widgets/publish-relays'
import {
  EMPTY_MUTE_ENTRIES,
  isLegacyNip04Ciphertext,
  mergeMuteEntries,
  MUTE_LIST_KIND,
  parseMuteTags,
  parsePrivateMuteTags,
  removeFromPrivateMuteTags,
  type MuteEntries,
} from '@nostube/core/mute-list'
import { nip65InboxUrls, nip65OutboxUrls, privateListRelays } from '@nostube/core/outbox-router'
import { kinds, type NostrEvent } from 'nostr-tools'
import { useCurrentUser } from './useCurrentUser'
import { useAppContext } from './useAppContext'
import { useUserRelaysContext } from '@/contexts/UserRelaysContext'
import { METADATA_RELAYS } from '@/constants/relays'
import { relayPool } from '@/nostr/core'
import { nowInSecs } from '@/lib/utils'

const STORAGE_PREFIX = 'nostube_muted_pubkeys'
const MUTED_PUBKEYS_CHANGED_EVENT = 'nostube:muted-pubkeys-changed'
const EMPTY: string[] = []

function getStorageKey(pubkey: string | undefined) {
  return pubkey ? `${STORAGE_PREFIX}:${pubkey}` : `${STORAGE_PREFIX}:anonymous`
}

function readMutedPubkeys(key: string): string[] {
  try {
    const value = localStorage.getItem(key)
    if (!value) return []
    const parsed = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((pubkey): pubkey is string => typeof pubkey === 'string')
      : []
  } catch (error) {
    console.warn(`Failed to load ${key} from localStorage:`, error)
    return []
  }
}

function writeMutedPubkeys(key: string, pubkeys: string[]) {
  localStorage.setItem(key, JSON.stringify(pubkeys))
  window.dispatchEvent(
    new CustomEvent(MUTED_PUBKEYS_CHANGED_EVENT, {
      detail: { key, pubkeys },
    })
  )
}

/**
 * The muted pubkeys a surface should hide: the published NIP-51 list (public + optionally
 * decrypted private entries) plus any local mutes made before switching to kind 10000 (or
 * while signed out).
 */
export function resolveMutedPubkeys(
  muteList: NostrEvent | undefined,
  localPubkeys: string[],
  privatePubkeys: readonly string[] = EMPTY
): string[] {
  const published = muteList ? Array.from(getPublicMutedThings(muteList).pubkeys) : EMPTY
  if (published.length === 0 && privatePubkeys.length === 0) return localPubkeys
  if (localPubkeys.length === 0 && privatePubkeys.length === 0) return published
  return Array.from(
    new Set([
      ...published.map(p => p.toLowerCase()),
      ...privatePubkeys.map(p => p.toLowerCase()),
      ...localPubkeys.map(p => p.toLowerCase()),
    ])
  )
}

async function decryptMuteContent(
  signer: NonNullable<ReturnType<typeof useCurrentUser>['user']>['signer'],
  ownPubkey: string,
  content: string
): Promise<string[][]> {
  if (!content.trim()) return []

  let plaintext: string
  if (isLegacyNip04Ciphertext(content)) {
    if (!signer.nip04?.decrypt) return []
    plaintext = await signer.nip04.decrypt(ownPubkey, content)
  } else {
    if (!signer.nip44?.decrypt) return []
    plaintext = await signer.nip44.decrypt(ownPubkey, content)
  }

  return parsePrivateMuteTags(plaintext)
}

/**
 * Mute list for the current user (NIP-51 `kind 10000`, public + encrypted private entries).
 * Public and private entries stay separated in memory so updates never leak private entries
 * into public `tags`. Private content is cached by ciphertext to avoid redundant decryption.
 * Syncs and publishes with Private Relays prioritized ahead of public relays.
 */
export function useMutedPubkeys() {
  const { user } = useCurrentUser()
  const { config } = useAppContext()
  const { ownNip65Relays } = useUserRelaysContext()
  const pubkey = user?.pubkey
  const signer = user?.signer
  const eventStore = useEventStore()

  const storageKey = useMemo(() => getStorageKey(pubkey), [pubkey])
  const [localPubkeys, setLocalPubkeys] = useState<string[]>(() => readMutedPubkeys(storageKey))
  const [privateTags, setPrivateTags] = useState<string[][]>([])
  const lastCiphertextRef = useRef<string | null>(null)

  const [loadedKey, setLoadedKey] = useState(storageKey)
  if (loadedKey !== storageKey) {
    setLoadedKey(storageKey)
    setLocalPubkeys(readMutedPubkeys(storageKey))
    setPrivateTags([])
  }

  useEffect(() => {
    lastCiphertextRef.current = null
  }, [storageKey])

  useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === storageKey) {
        setLocalPubkeys(readMutedPubkeys(storageKey))
      }
    }

    const handleMutedPubkeysChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; pubkeys: string[] }>).detail
      if (detail?.key === storageKey) {
        setLocalPubkeys(detail.pubkeys)
      }
    }

    window.addEventListener('storage', handleStorageChange)
    window.addEventListener(MUTED_PUBKEYS_CHANGED_EVENT, handleMutedPubkeysChange)
    return () => {
      window.removeEventListener('storage', handleStorageChange)
      window.removeEventListener(MUTED_PUBKEYS_CHANGED_EVENT, handleMutedPubkeysChange)
    }
  }, [storageKey])

  // Target relays for private list sync/publish: Private Relays first!
  const targetRelays = useMemo(
    () =>
      privateListRelays({
        privateRelays: config.privateRelays,
        ownOutbox: nip65OutboxUrls(ownNip65Relays),
        ownInbox: nip65InboxUrls(ownNip65Relays),
        configuredReadRelays: config.relays.filter(r => r.tags.includes('read')).map(r => r.url),
        configuredWriteRelays: config.relays.filter(r => r.tags.includes('write')).map(r => r.url),
        metadataRelays: METADATA_RELAYS,
      }),
    [config.privateRelays, config.relays, ownNip65Relays]
  )

  // Sync kind 10000 immediately against private relays + public relays (including when a private relay is added).
  const targetRelaysKey = targetRelays.join(',')
  useEffect(() => {
    if (!pubkey || !targetRelaysKey) return
    const sub = relayPool
      .request(targetRelays, { kinds: [MUTE_LIST_KIND], authors: [pubkey], limit: 1 })
      .subscribe({
        next: event => eventStore.add(event),
        error: () => {
          // Graceful fallback: keep whatever is already in the store.
        },
      })
    return () => sub.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pubkey, targetRelaysKey, eventStore])

  const muteList = use$(
    () => (pubkey ? eventStore.replaceable(kinds.Mutelist, pubkey) : undefined),
    [pubkey, eventStore]
  )

  // Decrypt private mute content when ciphertext changes; fall back gracefully to public-only.
  useEffect(() => {
    if (!pubkey || !signer || !muteList) return
    const content = muteList.content ?? ''
    if (content === lastCiphertextRef.current) return

    let cancelled = false
    if (!content.trim()) {
      lastCiphertextRef.current = content
      void Promise.resolve().then(() => {
        if (!cancelled) setPrivateTags([])
      })
      return () => {
        cancelled = true
      }
    }

    decryptMuteContent(signer, pubkey, content)
      .then(tags => {
        if (cancelled) return
        lastCiphertextRef.current = content
        setPrivateTags(tags)
      })
      .catch(err => {
        if (cancelled) return
        console.warn('[useMutedPubkeys] Failed to decrypt private mute list:', err)
        // Leave lastCiphertextRef unchanged only if transient? Cache to avoid nagging external signers.
        lastCiphertextRef.current = content
      })

    return () => {
      cancelled = true
    }
  }, [muteList, pubkey, signer])

  const publicEntries = useMemo<MuteEntries>(
    () => (muteList ? parseMuteTags(muteList.tags) : EMPTY_MUTE_ENTRIES),
    [muteList]
  )

  const privateEntries = useMemo<MuteEntries>(
    () => (privateTags.length > 0 ? parseMuteTags(privateTags) : EMPTY_MUTE_ENTRIES),
    [privateTags]
  )

  const muteEntries = useMemo<MuteEntries>(
    () => mergeMuteEntries(publicEntries, privateEntries),
    [publicEntries, privateEntries]
  )

  const mutedPubkeys = useMemo(
    () => resolveMutedPubkeys(muteList, localPubkeys, Array.from(privateEntries.pubkeys)),
    [muteList, localPubkeys, privateEntries.pubkeys]
  )

  const publishMuteList = useCallback(
    async (tags: string[][], content: string) => {
      if (!pubkey || !signer) throw new Error('Signer is required to update mute list')
      const template = {
        kind: MUTE_LIST_KIND,
        created_at: Math.max(nowInSecs(), (muteList?.created_at ?? 0) + 1),
        tags: tags.map(t => [...t]),
        content,
      }
      const signed = await signer.signEvent(template)
      eventStore.add(signed)
      await publishRelays({
        pool: relayPool,
        event: signed,
        relays: targetRelays,
        label: 'Mute list',
      })
    },
    [eventStore, muteList?.created_at, pubkey, signer, targetRelays]
  )

  const mutePubkey = useCallback(
    async (target: string) => {
      const normalized = target.trim().toLowerCase()
      const local = readMutedPubkeys(storageKey)

      if (!pubkey || !signer) {
        if (!local.includes(normalized)) writeMutedPubkeys(storageKey, [...local, normalized])
        return
      }

      const toAdd = [normalized, ...local.map(p => p.toLowerCase())].filter(
        (p, i, arr) =>
          arr.indexOf(p) === i && !publicEntries.pubkeys.has(p) && !privateEntries.pubkeys.has(p)
      )

      if (toAdd.length === 0) {
        if (local.length > 0) writeMutedPubkeys(storageKey, [])
        return
      }

      // Keep event.content (encrypted private entries) strictly untouched on mute.
      const nextTags = [...(muteList?.tags ?? []).map(t => [...t]), ...toAdd.map(p => ['p', p])]
      await publishMuteList(nextTags, muteList?.content ?? '')
      if (local.length > 0) writeMutedPubkeys(storageKey, [])
    },
    [
      muteList?.content,
      muteList?.tags,
      privateEntries.pubkeys,
      pubkey,
      publicEntries.pubkeys,
      publishMuteList,
      signer,
      storageKey,
    ]
  )

  const unmutePubkey = useCallback(
    async (target: string) => {
      const normalized = target.trim().toLowerCase()
      const local = readMutedPubkeys(storageKey)
      if (local.some(p => p.toLowerCase() === normalized)) {
        writeMutedPubkeys(
          storageKey,
          local.filter(p => p.toLowerCase() !== normalized)
        )
      }

      if (!pubkey || !signer) return

      const nextPublicTags = (muteList?.tags ?? [])
        .filter(tag => !(tag[0] === 'p' && tag[1]?.toLowerCase() === normalized))
        .map(tag => [...tag])
      const publicChanged = nextPublicTags.length !== (muteList?.tags ?? []).length

      let nextContent = muteList?.content ?? ''
      let nextPrivateTags = privateTags
      let privateChanged = false

      if (privateTags.length > 0 && privateEntries.pubkeys.has(normalized)) {
        const result = removeFromPrivateMuteTags(privateTags, 'p', normalized)
        if (result.changed) {
          privateChanged = true
          nextPrivateTags = result.tags
          if (result.tags.length === 0) {
            nextContent = ''
          } else if (signer.nip44?.encrypt) {
            nextContent = await signer.nip44.encrypt(pubkey, JSON.stringify(result.tags))
          }
        }
      }

      if (!publicChanged && !privateChanged) return

      await publishMuteList(nextPublicTags, nextContent)
      if (privateChanged) {
        lastCiphertextRef.current = nextContent
        setPrivateTags(nextPrivateTags)
      }
    },
    [
      muteList?.content,
      muteList?.tags,
      privateEntries.pubkeys,
      privateTags,
      pubkey,
      publishMuteList,
      signer,
      storageKey,
    ]
  )

  return { mutedPubkeys, muteEntries, mutePubkey, unmutePubkey } as const
}
