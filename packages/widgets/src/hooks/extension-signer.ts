import { ExtensionMissingError, ExtensionSigner } from 'applesauce-signers'
import { verifyEvent, type EventTemplate, type NostrEvent, type VerifiedEvent } from 'nostr-tools'
import type { WindowNostr } from 'nostr-tools/nip07'
import i18next from 'i18next'

function checkPubkey(expectedPubkey: string, actualPubkey: string): void {
  if (actualPubkey === expectedPubkey) return
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('nostube:extension-key-changed', {
        detail: { expectedPubkey, actualPubkey },
      })
    )
  }
  throw new Error(
    i18next.t('auth.extensionAccount.changedError', {
      defaultValue:
        'The browser extension is using a different account. Switch back in your signer or sign in again in Nostube.',
    })
  )
}

export class AccountExtensionSigner extends ExtensionSigner {
  constructor(private readonly expectedPubkey: string) {
    super({
      verifyEvent: (event: NostrEvent): event is VerifiedEvent => {
        checkPubkey(expectedPubkey, event.pubkey)
        // Extension-provided verification symbols must not bypass signature verification.
        const { kind, created_at, tags, content, pubkey, id, sig } = event
        return verifyEvent(
          JSON.parse(
            JSON.stringify({ kind, created_at, tags, content, pubkey, id, sig })
          ) as NostrEvent
        )
      },
    })
  }

  override async signEvent(template: EventTemplate): Promise<VerifiedEvent> {
    const nostr = (window as Window & { nostr?: WindowNostr }).nostr
    if (!nostr) throw new ExtensionMissingError('Signer extension missing')
    checkPubkey(this.expectedPubkey, await nostr.getPublicKey())
    return super.signEvent(template)
  }
}
