import { buildReactionTags } from '@nostube/core/reactions'
import { useTranslation } from 'react-i18next'
import {
  useCurrentUser,
  useNostrPublish,
  useEventStats,
  useUserReactionStatus,
  useProfile,
  useDialogState,
} from '@/hooks'
import { useInteractionRelays } from '@/hooks/useUserRelays'
import { useEventStore } from 'applesauce-react/hooks'
import { nowInSecs } from '@/lib/utils'
import { ReactionsDialog } from '@/components/ReactionsDialog'
import { AuthDialog } from '@/components/auth/AuthDialog'

export interface UseVideoReactionsOptions {
  eventId: string
  kind: number
  authorPubkey: string
  relays?: string[]
  /** d-tag for addressable events (kinds 34235, 34236) */
  identifier?: string
}

/**
 * Up/downvote state and publishing for one video. `dialogs` (reactions list, guest sign-in)
 * must be rendered by the caller.
 */
export function useVideoReactions({
  eventId,
  kind,
  authorPubkey,
  relays = [],
  identifier,
}: UseVideoReactionsOptions) {
  const { t } = useTranslation()
  const { user } = useCurrentUser()
  const eventStore = useEventStore()
  const interactionRelays = useInteractionRelays()
  const { publish, isPending } = useNostrPublish()

  const isOwnContent = user?.pubkey === authorPubkey

  const authorProfile = useProfile({ pubkey: authorPubkey })
  const hasLightningAddress = Boolean(authorProfile?.lud16 || authorProfile?.lud06)

  const { upvoteCount, downvoteCount, reactions } = useEventStats({
    eventId,
    authorPubkey,
    kind,
    relays,
    identifier,
  })

  const { hasUpvoted, hasDownvoted } = useUserReactionStatus(reactions, user?.pubkey)
  const hasReacted = hasUpvoted || hasDownvoted

  const reactionsDialog = useDialogState()
  const authDialog = useDialogState<'upvote' | 'downvote'>()
  const totalReactions = upvoteCount + downvoteCount

  const openReactions = () => {
    if (totalReactions > 0) reactionsDialog.openDialog()
  }

  const react = async (content: '+' | '-') => {
    if (!user) {
      authDialog.openWith(content === '+' ? 'upvote' : 'downvote')
      return
    }
    if (hasReacted) return

    const videoEvent = eventStore.getEvent(eventId)
    const tags = buildReactionTags(
      { id: eventId, pubkey: authorPubkey, kind, identifier },
      videoEvent
    )

    try {
      const signedEvent = await publish({
        event: { kind: 7, created_at: nowInSecs(), content, tags },
        relays: await interactionRelays(authorPubkey, videoEvent),
      })
      // Instant feedback: the store updates the counts.
      eventStore.add(signedEvent)
    } catch (error) {
      console.error(`Failed to publish ${content === '+' ? 'upvote' : 'downvote'}:`, error)
    }
  }

  const dialogs = (
    <>
      <ReactionsDialog
        open={reactionsDialog.open}
        onOpenChange={reactionsDialog.setOpen}
        reactions={reactions}
      />
      <AuthDialog
        isOpen={authDialog.open}
        onClose={authDialog.closeDialog}
        onLogin={authDialog.closeDialog}
        description={t(`auth.context.${authDialog.data ?? 'upvote'}`)}
      />
    </>
  )

  return {
    user,
    isOwnContent,
    hasLightningAddress,
    upvoteCount,
    downvoteCount,
    totalReactions,
    hasUpvoted,
    hasDownvoted,
    hasReacted,
    isPending,
    upvote: () => react('+'),
    downvote: () => react('-'),
    openReactions,
    dialogs,
  }
}
