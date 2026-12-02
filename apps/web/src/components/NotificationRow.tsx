import type { ReactNode } from 'react'

interface NotificationRowProps {
  read: boolean
  onClick: () => void
  leading: ReactNode
  relativeTime: string
  children: ReactNode
}

export function NotificationRow({
  read,
  onClick,
  leading,
  relativeTime,
  children,
}: NotificationRowProps) {
  return (
    <button
      onClick={onClick}
      className={`w-full text-left px-4 py-3 hover:bg-muted/50 transition-colors ${
        read ? 'opacity-60' : ''
      }`}
    >
      <div className="flex gap-3">
        {leading}
        <div className="flex-1 min-w-0">
          {children}
          <p className="text-xs text-muted-foreground mt-1">{relativeTime}</p>
        </div>
      </div>
    </button>
  )
}
