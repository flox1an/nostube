import { useContext } from 'react'
import { AccountsContext } from 'applesauce-react'
import {
  ExtensionAccount,
  NostrConnectAccount,
  PrivateKeyAccount,
} from 'applesauce-accounts/accounts'
import { ExtensionSigner, NostrConnectSigner, PrivateKeySigner } from 'applesauce-signers'
import { nip19 } from 'nostr-tools'
import { saveAccountToStorage, saveActiveAccount } from './useAccountPersistence'
import { isNip05, resolveNip05ToBunkerUri } from '@nostube/core/nip05-bunker'
import { allowSignerRelays } from '@nostube/core/instance-config'
import { decryptNcryptsec } from '@nostube/core/nip49'
import { connectBunker, nostrConnectClient } from '@nostube/core/nostr-connect-client'
import { AccountExtensionSigner } from './extension-signer'

// NOTE: This file should not be edited except for adding new login methods.

export function useLoginActions() {
  const accountManager = useContext(AccountsContext)

  if (!accountManager) {
    throw new Error('useLoginActions must be used within AccountsProvider')
  }

  return {
    // Login with a Nostr secret key
    async nsec(_nsec: string): Promise<void> {
      try {
        // Validate and decode nsec
        if (!_nsec.trim()) {
          throw new Error('Nsec cannot be empty')
        }

        let decodedKey: Uint8Array
        try {
          const decoded = nip19.decode(_nsec)
          if (decoded.type !== 'nsec') {
            throw new Error('Invalid nsec format')
          }
          decodedKey = decoded.data
        } catch {
          throw new Error('Failed to decode nsec. Please check the format.')
        }

        const signer = new PrivateKeySigner(decodedKey)
        const pubkey = await signer.getPublicKey()
        const account = new PrivateKeyAccount(pubkey, signer)

        accountManager.addAccount(account)
        accountManager.setActive(account)

        // Persist account metadata in localStorage and key only for this tab session
        saveAccountToStorage(account, 'nsec', _nsec)
        saveActiveAccount(pubkey)
      } catch (error) {
        console.error('Nsec login failed:', error)
        throw error
      }
    },
    // Login with a NIP-49 password-protected secret key
    async ncryptsec(_ncryptsec: string, password: string): Promise<void> {
      try {
        if (!_ncryptsec.trim()) {
          throw new Error('Encrypted key cannot be empty')
        }

        const { privateKey, nsec } = await decryptNcryptsec(_ncryptsec, password)
        const signer = new PrivateKeySigner(privateKey)
        const pubkey = await signer.getPublicKey()
        const account = new PrivateKeyAccount(pubkey, signer)

        accountManager.addAccount(account)
        accountManager.setActive(account)

        saveAccountToStorage(account, 'nsec', nsec)
        saveActiveAccount(pubkey)
      } catch (error) {
        console.error('Encrypted key login failed:', error)
        throw error
      }
    },
    // Login with a NIP-46 "bunker://" URI or NIP-05 address (user@domain)
    async bunker(
      _input: string,
      options?: {
        onAuth?: (url: string) => Promise<void>
        /** Name the remote signer shows for this client; defaults to nostube. */
        clientName?: string
      }
    ): Promise<void> {
      try {
        if (!_input.trim()) {
          throw new Error('Bunker URI cannot be empty')
        }

        let bunkerUri: string

        if (isNip05(_input)) {
          // Resolve NIP-05 address to bunker URI
          const result = await resolveNip05ToBunkerUri(_input)
          bunkerUri = result.bunkerUri
        } else if (_input.startsWith('bunker://')) {
          bunkerUri = _input
        } else {
          throw new Error('Enter a bunker:// URI or NIP-05 address (user@domain)')
        }

        // Bunker relays live in the URI, not in the instance config; without this the
        // instance relay allowlist would drop them and the login would wait forever.
        allowSignerRelays(NostrConnectSigner.parseBunkerURI(bunkerUri).relays)

        const signer = await connectBunker(bunkerUri, nostrConnectClient(options?.clientName), {
          onAuth: options?.onAuth,
        })
        const pubkey = await signer.getPublicKey()
        const account = new NostrConnectAccount(pubkey, signer)

        accountManager.addAccount(account)
        accountManager.setActive(account)

        // Persist account with bunker URI
        saveAccountToStorage(account, 'bunker', bunkerUri)
        saveActiveAccount(pubkey)
      } catch (error) {
        console.error('Bunker login failed:', error)
        throw error
      }
    },
    // Login with a NIP-07 browser extension
    async extension(): Promise<void> {
      try {
        if (!('nostr' in window) || !window.nostr) {
          throw new Error('Nostr extension not found. Please install a NIP-07 extension.')
        }

        const pubkey = await new ExtensionSigner().getPublicKey()
        const account = new ExtensionAccount(pubkey, new AccountExtensionSigner(pubkey))

        accountManager.addAccount(account)
        accountManager.setActive(account)

        // Persist extension account
        saveAccountToStorage(account, 'extension')
        saveActiveAccount(pubkey)
      } catch (error) {
        console.error('Extension login failed:', error)
        throw error
      }
    },
    async logout(): Promise<void> {
      accountManager.clearActive()
      saveActiveAccount(null)
    },
  }
}
