import { Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ZapNotification } from '../types/notification'
import { UserAvatar } from '@nostube/widgets/components/UserAvatar'
import { formatAgo, getDateLocale } from '../lib/date-locale'
import { useProfile } from '@nostube/widgets/hooks/useProfile'
import { formatSats } from '@nostube/core/zap-utils'
import { NotificationRow } from './NotificationRow'

interface ZapNotificationItemProps {
  notification: ZapNotification
  onClick: (notification: ZapNotification) => void
}

export function ZapNotificationItem({ notification, onClick }: ZapNotificationItemProps) {
  const { t, i18n } = useTranslation()
  const profile = useProfile({ pubkey: notification.zapperPubkey })

  // eslint-disable-next-line @typescript-eslint/no-deprecated -- old kind 0 events still carry displayName
  const displayName = profile?.displayName || profile?.name || notification.zapperPubkey.slice(0, 8)

  const relativeTime = formatAgo(notification.timestamp, getDateLocale(i18n.language))

  return (
    <NotificationRow
      onClick={() => onClick(notification)}
      read={notification.read}
      relativeTime={relativeTime}
      leading={
        <UserAvatar
          picture={profile?.picture}
          pubkey={notification.zapperPubkey}
          name={displayName}
          className="h-8 w-8 shrink-0"
        />
      }
    >
      <p className="text-sm">
        <span className="font-medium">{displayName}</span>{' '}
        {t('notifications.zappedYourVideo', { amount: formatSats(notification.amount) })}
        <Zap className="inline-block h-3.5 w-3.5 ml-1 text-yellow-500 fill-yellow-500" />
      </p>

      {notification.videoTitle && (
        <p className="text-sm text-muted-foreground truncate mt-0.5">{notification.videoTitle}</p>
      )}

      {notification.comment && (
        <p className="text-sm text-muted-foreground truncate mt-0.5 italic">
          "{notification.comment}"
        </p>
      )}
    </NotificationRow>
  )
}
