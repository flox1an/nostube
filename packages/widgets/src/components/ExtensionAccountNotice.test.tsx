import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AccountsProvider } from 'applesauce-react'
import { AccountManager } from 'applesauce-accounts'
import { ExtensionAccount, PrivateKeyAccount } from 'applesauce-accounts/accounts'
import { ExtensionSigner, PrivateKeySigner } from 'applesauce-signers'
import { loadActiveAccount } from '../hooks/useAccountPersistence'
import { createDefer } from 'applesauce-core/promise'
import { ExtensionAccountNotice } from './ExtensionAccountNotice'

const original = 'a'.repeat(64)
const other = 'b'.repeat(64)

function setup() {
  const getPublicKey = vi.fn().mockResolvedValue(original)
  Object.defineProperty(window, 'nostr', {
    configurable: true,
    value: { getPublicKey, signEvent: vi.fn() },
  })
  const manager = new AccountManager()
  const account = new ExtensionAccount(original, new ExtensionSigner())
  manager.addAccount(account)
  manager.setActive(account)
  render(
    <AccountsProvider manager={manager}>
      <ExtensionAccountNotice />
    </AccountsProvider>
  )
  return { manager, getPublicKey }
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'nostr')
  localStorage.clear()
})

it('checks an uncached extension key on returning to the tab, and switches only on explicit sign-in', async () => {
  const { manager, getPublicKey } = setup()
  expect(getPublicKey).not.toHaveBeenCalled() // Restoring a page must not trigger a permission prompt.
  getPublicKey.mockResolvedValue(other)
  fireEvent.focus(window)
  expect(await screen.findByRole('alert')).toHaveTextContent('Your signer is using another account')
  expect(manager.active?.pubkey).toBe(original)
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with the extension account' }))
  await waitFor(() => expect(manager.active?.pubkey).toBe(other))
  expect(loadActiveAccount()).toBe(other)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('shows a signing mismatch immediately and clears it when the signer switches back', async () => {
  const { manager } = setup()
  fireEvent(
    window,
    new CustomEvent('nostube:extension-key-changed', {
      detail: { expectedPubkey: original, actualPubkey: other },
    })
  )
  expect(screen.getByRole('alert')).toBeInTheDocument()
  fireEvent.focus(window)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(manager.active?.pubkey).toBe(original)
})

it('keeps the original account if re-login is refused', async () => {
  const { manager, getPublicKey } = setup()
  getPublicKey.mockResolvedValue(other)
  fireEvent.focus(window)
  await screen.findByRole('alert')
  getPublicKey.mockRejectedValue(new Error('Permission denied'))
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with the extension account' }))
  expect(await screen.findByText('Permission denied')).toBeInTheDocument()
  expect(manager.active?.pubkey).toBe(original)
  expect(screen.getByRole('button', { name: 'Sign in with the extension account' })).toBeEnabled()
})

it('ignores a stale key check after switching to a local-key account', async () => {
  const { manager, getPublicKey } = setup()
  const pending = createDefer<string>()
  getPublicKey.mockReturnValue(pending)
  fireEvent.focus(window)
  await act(async () => {
    const local = new PrivateKeyAccount(other, new PrivateKeySigner(new Uint8Array(32).fill(1)))
    manager.addAccount(local)
    manager.setActive(local)
  })
  await act(async () => pending.resolve(other))
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.focus(window)
  expect(getPublicKey).toHaveBeenCalledTimes(1)
})

it('does not erase a signing mismatch with an older focus-check result', async () => {
  const { getPublicKey } = setup()
  const pending = createDefer<string>()
  getPublicKey.mockReturnValue(pending)
  fireEvent.focus(window)
  fireEvent(
    window,
    new CustomEvent('nostube:extension-key-changed', {
      detail: { expectedPubkey: original, actualPubkey: other },
    })
  )
  await act(async () => pending.resolve(original))
  expect(screen.getByRole('alert')).toBeInTheDocument()
})
