import { TrustBadgeDisplay } from '@/components/TrustBadge'
import { useTrustScores } from '@/hooks/useTrustScore'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { use$, useEventStore } from 'applesauce-react/hooks'
import { kinds, type NostrEvent } from 'nostr-tools'
import { getDisplayName } from 'applesauce-core/helpers/profile'
import type { LiveStream } from '@nostube/core/live-stream'
import { buildChatRows, zapRecipients } from '@nostube/core/live-zaps'
import type { ZapReceipt } from '@nostube/core/lnurl-pay'
import { formatSats } from '@nostube/core/zap-utils'
import { genUserName } from '@nostube/core/gen-user-name'
import { Button } from '@nostube/widgets/components/button'
import { useProfile } from '@nostube/widgets/hooks/useProfile'
import { useIsMobile } from '@nostube/widgets/hooks/useIsMobile'
import { useZapEndpoints } from '@/hooks/useZapEndpoints'
import { useBlockedPubkeys } from '@/hooks/useReportedPubkeys'
import { useMutedPubkeys, resolveMutedPubkeys } from '@/hooks/useMutedPubkeys'
import { buildProfileUrl, buildProfileUrlFromPubkey } from '@/lib/nprofile'
import { cn } from '@/lib/utils'
import { useLiveChat } from '@/hooks/useLiveChat'
import { LiveChatComposer } from './LiveChatComposer'
import { LiveChatSettings } from './LiveChatSettings'
import {
  normalizeChatAppearance,
  DEFAULT_CHAT_APPEARANCE,
  MOBILE_CHAT_APPEARANCE,
  type ChatAppearance,
} from './chat-appearance'
import { useLocalStorage } from '@/hooks/useLocalStorage'
import { useFollowSetContext } from '@/contexts/FollowSetContext'
import { ChatContent } from './ChatContent'
import { formatChatTime } from './chat-time'

const LARGE_ZAP_SATS = 5000

function ChatMessage({
  event,
  appearance,
  relays,
  trust,
  host,
  viewer,
  followed,
}: {
  event: NostrEvent
  appearance: ChatAppearance
  relays: string[]
  trust: number | null | undefined
  host: string
  viewer?: string
  followed: ReadonlySet<string>
}) {
  const profile = useProfile({ pubkey: event.pubkey })
  const name = getDisplayName(profile, genUserName(event.pubkey))
  const profilePath = buildProfileUrl(event.pubkey, event, relays)

  return (
    <li
      className="px-2 py-1 leading-relaxed wrap-anywhere hover:bg-accent/40"
      data-live-chat-row="chat"
      data-event-id={event.id}
    >
      {appearance.timestamps && (
        <time
          dateTime={new Date(event.created_at * 1000).toISOString()}
          className="mr-1 inline-block w-[5ch] whitespace-nowrap text-[0.8em] text-muted-foreground tabular-nums"
        >
          {formatChatTime(event.created_at)}
        </time>
      )}
      {appearance.showTrust && (
        <TrustBadgeDisplay
          pubkey={event.pubkey}
          score={trust}
          compact
          className="mr-0.5 align-[-1px]"
        />
      )}
      <Link
        to={profilePath}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'font-semibold hover:underline',
          appearance.coloredNames &&
            [
              'text-violet-700 dark:text-violet-300',
              'text-emerald-700 dark:text-emerald-300',
              'text-sky-700 dark:text-sky-300',
              'text-rose-700 dark:text-rose-300',
              'text-orange-700 dark:text-orange-300',
              'text-fuchsia-700 dark:text-fuchsia-300',
            ][parseInt(event.pubkey.slice(0, 2), 16) % 6]
        )}
      >
        {name}
      </Link>
      <span aria-hidden="true" className="text-muted-foreground">
        :{' '}
      </span>
      <ChatContent
        content={event.content}
        author={event.pubkey}
        host={host}
        viewer={viewer}
        followed={followed}
        score={trust}
        images={appearance.images}
        emojiTags={event.tags}
      />
    </li>
  )
}

function ZapMessage({
  zap,
  appearance,
  relays,
  host,
  viewer,
  followed,
  trust,
}: {
  zap: ZapReceipt
  appearance: ChatAppearance
  relays: string[]
  host: string
  viewer?: string
  followed: ReadonlySet<string>
  trust?: number | null
}) {
  const { t } = useTranslation()
  const profile = useProfile(zap.sender ? { pubkey: zap.sender } : undefined)
  const sats = zap.sats
  const large = sats >= LARGE_ZAP_SATS
  const name = zap.sender
    ? getDisplayName(profile, genUserName(zap.sender))
    : t('liveChat.anonymous', 'Anonymous')

  return (
    <li className="py-1.5" data-live-chat-row="zap" data-event-id={zap.id} data-zap-sats={sats}>
      <div
        className={cn(
          'rounded-xl border px-3 py-2',
          large ? 'border-amber-500/70 bg-amber-500/20' : 'border-amber-500/30 bg-amber-500/10'
        )}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {zap.sender ? (
            <Link
              to={buildProfileUrlFromPubkey(zap.sender, relays)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 font-semibold wrap-anywhere hover:underline"
            >
              <span className="truncate">{name}</span>
            </Link>
          ) : (
            <span className="truncate font-medium">{name}</span>
          )}
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 font-semibold text-amber-700 dark:text-amber-300',
              large && 'text-base'
            )}
          >
            <Zap className="h-4 w-4 fill-current" aria-hidden />
            {t('liveChat.zapAmount', {
              defaultValue: 'zapped {{amount}} sats',
              amount: formatSats(sats),
            })}
          </span>
        </div>
        {appearance.timestamps && (
          <time
            dateTime={new Date(zap.createdAt * 1000).toISOString()}
            className="text-[0.8em] text-muted-foreground"
          >
            {formatChatTime(zap.createdAt)}
          </time>
        )}
        {zap.comment && (
          <div className="mt-1">
            <ChatContent
              content={zap.comment}
              author={zap.sender}
              host={host}
              viewer={viewer}
              followed={followed}
              score={trust}
              images={appearance.images}
            />
          </div>
        )}
      </div>
    </li>
  )
}

/** NIP-53 chat: kind 1311 messages plus NIP-57-verified zaps, with a composer for signed-in users. */
export function LiveChat({ stream }: { stream: LiveStream }) {
  const { events, isLoading, error, relays, loadOlder } = useLiveChat(stream)
  // Only the viewer's changes are stored; the rest follows the device's defaults.
  const [storedAppearance, setAppearance] = useLocalStorage<Partial<ChatAppearance>>(
    'nostube:live-chat-appearance',
    {}
  )
  const appearance = normalizeChatAppearance(
    storedAppearance,
    useIsMobile() ? MOBILE_CHAT_APPEARANCE : DEFAULT_CHAT_APPEARANCE
  )
  const { t } = useTranslation()
  const blocked = useBlockedPubkeys()
  const { mutedPubkeys } = useMutedPubkeys()
  const eventStore = useEventStore()
  // The streamer's NIP-51 mute list; the store's loader fetches it when missing.
  const hostMuteList = use$(
    () => eventStore.replaceable(kinds.Mutelist, stream.hostPubkey),
    [eventStore, stream.hostPubkey]
  )
  const { user } = useCurrentUser()
  const { followedPubkeys } = useFollowSetContext()
  const followed = useMemo(() => new Set(followedPubkeys), [followedPubkeys])
  const hidden = useMemo(() => {
    const set = new Set(Object.keys(blocked ?? {}))
    if (appearance.hideMuted) {
      for (const pubkey of mutedPubkeys) set.add(pubkey)
      for (const pubkey of resolveMutedPubkeys(hostMuteList, [])) set.add(pubkey)
    }
    return set
  }, [blocked, mutedPubkeys, hostMuteList, appearance.hideMuted])
  // Resolve recipients' LNURL endpoints only once a zap receipt shows up.
  const hasZaps = useMemo(() => events.some(event => event.kind === kinds.Zap), [events])
  const recipients = useMemo(() => (hasZaps ? zapRecipients(stream) : []), [hasZaps, stream])
  const endpoints = useZapEndpoints(recipients)
  const chatRows = useMemo(
    () => buildChatRows(events, stream, endpoints),
    [events, stream, endpoints]
  )
  const chatAuthors = useMemo(
    () =>
      [
        ...new Set(
          chatRows.flatMap(row =>
            row.type === 'chat' ? [row.event.pubkey] : row.zap.sender ? [row.zap.sender] : []
          )
        ),
      ].filter(pubkey => pubkey !== user?.pubkey),
    [chatRows, user?.pubkey]
  )
  const trustScores = useTrustScores(
    appearance.showTrust || appearance.minTrust > 0 || appearance.images === 'trusted'
      ? chatAuthors
      : []
  )
  // Unscored accounts stay visible; the streamer and the viewer are never filtered by trust.
  const trustHidden = (pubkey: string) => {
    if (appearance.minTrust === 0 || pubkey === stream.hostPubkey || pubkey === user?.pubkey)
      return false
    const score = trustScores.get(pubkey)
    return typeof score === 'number' && score < appearance.minTrust
  }
  const rows = useMemo(
    () =>
      chatRows.filter(row =>
        row.type === 'chat'
          ? !hidden.has(row.event.pubkey) && !trustHidden(row.event.pubkey)
          : !row.zap.sender || !hidden.has(row.zap.sender)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- trustHidden reads trustScores/minTrust
    [chatRows, stream.hostPubkey, hidden, trustScores, appearance.minTrust, user?.pubkey]
  )
  // Who wrote last comes first in the `@` suggestions.
  const participants = useMemo(
    () => [
      ...new Set(rows.flatMap(row => (row.type === 'chat' ? [row.event.pubkey] : [])).reverse()),
    ],
    [rows]
  )

  // Follow new messages only while the reader is at the bottom. When older messages are
  // prepended, keep the reader on the message they were looking at.
  const listRef = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(true)
  const lastLayout = useRef<{ firstKey?: string; height: number }>({ height: 0 })
  const firstKey = rows[0]?.type === 'chat' ? rows[0].event.id : rows[0]?.zap.bolt11
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const last = lastLayout.current
    if (pinned) list.scrollTop = list.scrollHeight
    else if (last.firstKey !== undefined && firstKey !== last.firstKey)
      list.scrollTop += list.scrollHeight - last.height
    lastLayout.current = { firstKey, height: list.scrollHeight }
  }, [rows, pinned, firstKey])
  // A list too short to scroll never fires onScroll; keep paging until it overflows or ends.
  useEffect(() => {
    const list = listRef.current
    if (list && list.scrollHeight <= list.clientHeight) loadOlder()
  }, [rows, loadOlder])
  // The list shrinks when the composer grows (or the viewport changes); stay on the latest.
  useEffect(() => {
    const list = listRef.current
    if (!pinned || !list) return
    const observer = new ResizeObserver(() => {
      list.scrollTop = list.scrollHeight
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [pinned])

  return (
    <section className="flex h-full min-h-0 flex-col" data-live-chat>
      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          role="log"
          aria-label={t('liveChat.messages', 'Chat messages')}
          tabIndex={0}
          className="h-full overflow-y-auto py-1 [overflow-anchor:none]"
          style={{ fontSize: appearance.fontSize }}
          onScroll={event => {
            const list = event.currentTarget
            setPinned(list.scrollHeight - list.scrollTop - list.clientHeight < 32)
            if (list.scrollTop < 120) loadOlder()
          }}
        >
          {error && (
            <p
              role="alert"
              className="my-2 rounded-lg border px-3 py-2 text-sm text-muted-foreground"
            >
              {t('liveChat.error', 'Chat could not be loaded from relays.')}
            </p>
          )}
          {rows.length === 0 ? (
            !error && (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                {isLoading
                  ? t('liveChat.loading', 'Loading chat…')
                  : t('liveChat.empty', 'No messages yet')}
              </p>
            )
          ) : (
            <ol>
              {rows.map(row =>
                row.type === 'chat' ? (
                  <ChatMessage
                    key={row.event.id}
                    event={row.event}
                    appearance={appearance}
                    relays={relays}
                    trust={trustScores.get(row.event.pubkey)}
                    host={stream.hostPubkey}
                    viewer={user?.pubkey}
                    followed={followed}
                  />
                ) : (
                  <ZapMessage
                    key={row.zap.bolt11}
                    zap={row.zap}
                    appearance={appearance}
                    relays={relays}
                    host={stream.hostPubkey}
                    viewer={user?.pubkey}
                    followed={followed}
                    trust={row.zap.sender ? trustScores.get(row.zap.sender) : null}
                  />
                )
              )}
            </ol>
          )}
        </div>

        {!pinned && rows.length > 0 && (
          <Button
            size="sm"
            className="absolute bottom-3 left-1/2 min-h-11 -translate-x-1/2 rounded-full shadow-md"
            onClick={() => setPinned(true)}
          >
            <ArrowDown className="mr-1.5 h-4 w-4" aria-hidden />
            {t('liveChat.jumpToLatest', 'Jump to latest')}
          </Button>
        )}
      </div>
      <LiveChatComposer
        stream={stream}
        relays={relays}
        participants={participants}
        hidden={hidden}
        onSent={() => setPinned(true)}
        settings={
          <LiveChatSettings naddr={stream.naddr} appearance={appearance} onChange={setAppearance} />
        }
      />
    </section>
  )
}
