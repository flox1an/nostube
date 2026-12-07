import { useEffect, useState } from 'react'
import { ExtensionAccount } from 'applesauce-accounts/accounts'
import { useActiveAccount } from 'applesauce-react/hooks'
import { useTranslation } from 'react-i18next'
import { nip19 } from 'nostr-tools'
import type { WindowNostr } from 'nostr-tools/nip07'
import { useLoginActions } from '../hooks/useLoginActions'
import { Button } from './button'

/** No background polling or permission prompt at boot; the active account never changes implicitly. */
export function ExtensionAccountNotice() {
  const account = useActiveAccount()
  return account instanceof ExtensionAccount ? (
    <AccountNotice key={account.id} account={account} />
  ) : null
}

function AccountNotice({ account }: { account: ExtensionAccount }) {
  const { t } = useTranslation()
  const login = useLoginActions()
  const [differentKey, setDifferentKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    let checking = false
    let revision = 0
    const check = () => {
      const nostr = (window as Window & { nostr?: WindowNostr }).nostr
      if (checking || document.visibilityState === 'hidden' || !nostr) return
      checking = true
      const startedAt = revision
      // ExtensionSigner.getPublicKey caches its first answer; ask the extension itself.
      void nostr
        .getPublicKey()
        .then(key => {
          if (live && startedAt === revision && /^[a-f0-9]{64}$/.test(key)) {
            setDifferentKey(key === account.pubkey ? null : key)
          }
        })
        .catch(() => {
          // A locked signer or denied permission is not evidence of an account change.
        })
        .finally(() => {
          checking = false
        })
    }
    const onMismatch = (event: Event) => {
      const detail = (event as CustomEvent<{ expectedPubkey: string; actualPubkey: string }>).detail
      if (detail?.expectedPubkey === account.pubkey && /^[a-f0-9]{64}$/.test(detail.actualPubkey)) {
        revision++
        setDifferentKey(detail.actualPubkey === account.pubkey ? null : detail.actualPubkey)
      }
    }
    window.addEventListener('focus', check)
    window.addEventListener('accountChanged', check)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('nostube:extension-key-changed', onMismatch)
    return () => {
      live = false
      window.removeEventListener('focus', check)
      window.removeEventListener('accountChanged', check)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('nostube:extension-key-changed', onMismatch)
    }
  }, [account])

  if (!differentKey) return null

  const signIn = async () => {
    setBusy(true)
    setError(null)
    try {
      await login.extension()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const shortKey = (key: string) => {
    const npub = nip19.npubEncode(key)
    return `${npub.slice(0, 12)}…${npub.slice(-8)}`
  }

  return (
    <aside
      role="alert"
      className="fixed inset-x-4 top-20 z-50 mx-auto max-w-xl rounded-lg border bg-background p-4 text-foreground shadow-lg"
    >
      <h2 className="font-semibold">{t('auth.extensionAccount.title')}</h2>
      <p className="mt-1 text-sm">{t('auth.extensionAccount.description')}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt>{t('auth.extensionAccount.current')}</dt>
        <dd className="min-w-0 break-all" title={nip19.npubEncode(account.pubkey)}>
          {shortKey(account.pubkey)}
        </dd>
        <dt>{t('auth.extensionAccount.extension')}</dt>
        <dd className="min-w-0 break-all" title={nip19.npubEncode(differentKey)}>
          {shortKey(differentKey)}
        </dd>
      </dl>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          size="sm"
          className="h-auto min-h-11 whitespace-normal"
          disabled={busy}
          onClick={() => void signIn()}
        >
          {busy ? t('auth.login.loggingIn') : t('auth.extensionAccount.signIn')}
        </Button>
      </div>
    </aside>
  )
}
