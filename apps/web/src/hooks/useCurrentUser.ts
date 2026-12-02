import { useActiveAccount } from 'applesauce-react/hooks'
import { useProfile } from '@nostube/widgets/hooks/useProfile'

export function useCurrentUser() {
  const activeAccount = useActiveAccount()

  // Create a user object compatible with the existing interface
  const user = activeAccount
    ? {
        pubkey: activeAccount.pubkey,
        signer: activeAccount.signer,
      }
    : undefined

  const author = useProfile(user?.pubkey ? { pubkey: user.pubkey } : undefined)

  return {
    user,
    ...author,
  }
}
