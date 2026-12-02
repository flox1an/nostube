import { useTranslation } from 'react-i18next'
import type { VideoNotification } from '../types/notification'
import { UserAvatar } from '@nostube/widgets/components/UserAvatar'
import { formatAgo, getDateLocale } from '../lib/date-locale'
import { useProfile } from '@nostube/widgets/hooks/useProfile'
import { NotificationRow } from './NotificationRow'

interface NotificationItemProps {
  notification: VideoNotification
  onClick: (notification: VideoNotification) => void
}

export function NotificationItem({ notification, onClick }: NotificationItemProps) {
  const { t, i18n } = useTranslation()
  const profile = useProfile({ pubkey: notification.commenterPubkey })

  const displayName =
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- old kind 0 events still carry displayName
    profile?.displayName || profile?.name || notification.commenterPubkey.slice(0, 8)

  const relativeTime = formatAgo(notification.timestamp, getDateLocale(i18n.language))

  return (
    <NotificationRow
      onClick={() => onClick(notification)}
      read={notification.read}
      relativeTime={relativeTime}
      leading={
        <UserAvatar
          picture={profile?.picture}
          pubkey={notification.commenterPubkey}
          name={displayName}
          className="h-8 w-8 shrink-0"
        />
      }
    >
      <p className="text-sm">
        <span className="font-medium">{displayName}</span>{' '}
        {notification.isReplyToComment
          ? t('notifications.repliedToYourComment')
          : t('notifications.commentedOnYourVideo')}
      </p>

      {notification.videoTitle && (
        <p className="text-sm text-muted-foreground truncate mt-0.5">{notification.videoTitle}</p>
      )}
    </NotificationRow>
  )
}
