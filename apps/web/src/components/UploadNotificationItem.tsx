import { useTranslation } from 'react-i18next'
import { CheckCircle2, AlertCircle, Upload, Video } from 'lucide-react'
import type { UploadNotification } from '../types/notification'
import { formatAgo, getDateLocale } from '../lib/date-locale'
import { NotificationRow } from './NotificationRow'

const iconStyles: Record<string, { Icon: typeof Video; bgColor: string; iconColor: string }> = {
  upload_complete: { Icon: Upload, bgColor: 'bg-green-500/10', iconColor: 'text-green-500' },
  transcode_complete: {
    Icon: CheckCircle2,
    bgColor: 'bg-green-500/10',
    iconColor: 'text-green-500',
  },
  upload_error: { Icon: AlertCircle, bgColor: 'bg-red-500/10', iconColor: 'text-red-500' },
  transcode_error: { Icon: AlertCircle, bgColor: 'bg-red-500/10', iconColor: 'text-red-500' },
}

interface UploadNotificationItemProps {
  notification: UploadNotification
  onClick: (notification: UploadNotification) => void
}

export function UploadNotificationItem({ notification, onClick }: UploadNotificationItemProps) {
  const { t, i18n } = useTranslation()

  const relativeTime = formatAgo(notification.timestamp, getDateLocale(i18n.language))

  const style = Object.prototype.hasOwnProperty.call(iconStyles, notification.type)
    ? iconStyles[notification.type]
    : undefined
  const { Icon, bgColor, iconColor } = style ?? {
    Icon: Video,
    bgColor: 'bg-muted',
    iconColor: 'text-muted-foreground',
  }

  // Get message based on notification type
  const getMessage = () => {
    switch (notification.type) {
      case 'upload_complete':
        return t('notifications.uploadComplete', 'Upload complete')
      case 'transcode_complete':
        return notification.resolution
          ? t('notifications.transcodeCompleteResolution', {
              defaultValue: '{{resolution}} transcode complete',
              resolution: notification.resolution,
            })
          : t('notifications.transcodeComplete', 'Transcode complete')
      case 'upload_error':
        return t('notifications.uploadError', 'Upload failed')
      case 'transcode_error':
        return t('notifications.transcodeError', 'Transcode failed')
      default:
        return ''
    }
  }

  return (
    <NotificationRow
      onClick={() => onClick(notification)}
      read={notification.read}
      relativeTime={relativeTime}
      leading={
        <div
          className={`h-8 w-8 shrink-0 rounded-full ${bgColor} flex items-center justify-center ${iconColor}`}
        >
          <Icon className="h-4 w-4" />
        </div>
      }
    >
      <p className="text-sm font-medium">{getMessage()}</p>

      {notification.videoTitle && (
        <p className="text-sm text-muted-foreground truncate mt-0.5">{notification.videoTitle}</p>
      )}

      {notification.errorMessage && (
        <p className="text-xs text-red-500 mt-0.5 line-clamp-2">{notification.errorMessage}</p>
      )}
    </NotificationRow>
  )
}
