import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAppContext, useSelectedPreset } from '@/hooks'
import { Input } from '@nostube/widgets/components/input'
import { Label } from '@nostube/widgets/components/label'
import { Button } from '@nostube/widgets/components/button'
import { ScrollArea } from '@nostube/widgets/components/scroll-area'
import { Badge } from '@nostube/widgets/components/badge'
import { XIcon, Cog, LoaderIcon, ChevronDown, ChevronRight, LockKeyhole } from 'lucide-react'
import { normalizeRelayUrl } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from '@nostube/widgets/components/dropdown-menu'
import { toast } from '@/hooks/useToast'
import { type RelayTag, type CachingServer } from '@nostube/core'
import {
  nip65ListsEqual,
  normalizePrivateRelayUrl,
  normalizePublicRelayUrl,
  type Nip65RelayConfig,
} from '@nostube/core/outbox-router'
import { ViewTrackingSettingsSection } from './ViewTrackingSettingsSection'
import { BlossomServersSection } from './BlossomServersSection'
import { usePrivateRelays } from '@/contexts/PrivateRelaysContext'
import { useUserRelaysContext } from '@/contexts/UserRelaysContext'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { SEARCH_SERVICE_URL } from '@/lib/search-client'
import { normalizeBrowseRelay, relaySource } from '@/lib/relay-browsing'
import { BrowseButton, BrowseSourcesSettings } from './BrowseSourcesSettings'
import { deriveServerName, withHttpsScheme } from '@/lib/blossom-servers'

// ─── Helpers ────────────────────────────────────────

function normalizeCachingServers(servers: unknown): CachingServer[] {
  if (!Array.isArray(servers)) return []
  return servers
    .filter(
      (server): server is { url?: unknown; name?: unknown } =>
        typeof server === 'object' && server !== null
    )
    .map(server => {
      const url = typeof server.url === 'string' ? withHttpsScheme(server.url) : ''
      const name =
        typeof server.name === 'string' && server.name.trim().length > 0
          ? server.name
          : deriveServerName(url)
      return { url, name }
    })
    .filter(server => server.url.length > 0)
}

// ─── Collapsible Section ────────────────────────────

function CollapsibleSection({
  id,
  title,
  description,
  defaultOpen = false,
  children,
}: {
  id: string
  title: string
  description?: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const contentId = `${id}-settings-section`

  const [prevDefaultOpen, setPrevDefaultOpen] = useState(defaultOpen)
  if (prevDefaultOpen !== defaultOpen) {
    setPrevDefaultOpen(defaultOpen)
    setOpen(defaultOpen)
  }

  return (
    <div id={id} className="border rounded-lg overflow-hidden">
      <button
        type="button"
        className="flex items-center justify-between w-full px-4 py-3 text-left hover:bg-muted/50 transition-colors"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={contentId}
      >
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
      </button>
      {open && (
        <div id={contentId} className="px-4 pb-4 space-y-3">
          {children}
        </div>
      )}
    </div>
  )
}

// ─── Relay connection status dot ────────────────────

function RelayStatusDot({ url }: { url: string }) {
  const { pool } = useAppContext()
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    if (!pool || !url) return
    const sub = pool.relay(url).connected$.subscribe(setConnected)
    return () => sub.unsubscribe()
  }, [pool, url])

  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${
        connected ? 'bg-green-500' : 'bg-muted-foreground/40'
      }`}
      title={connected ? 'Connected' : 'Disconnected'}
      aria-label={connected ? 'Connected' : 'Disconnected'}
    />
  )
}

// ─── 1. Video Feed Relays (local only) ───────────────

function RelaysSubSection() {
  const { t } = useTranslation()
  const { config, updateConfig } = useAppContext()
  const { presetContent } = useSelectedPreset()
  const [newRelayUrl, setNewRelayUrl] = useState('')
  const [addError, setAddError] = useState<string | null>(null)

  const handleAddRelay = () => {
    if (!newRelayUrl.trim()) return
    let url: string
    try {
      url = normalizeBrowseRelay(newRelayUrl)
    } catch (cause) {
      setAddError(cause instanceof Error ? cause.message : String(cause))
      return
    }
    if (config.relays.some(r => normalizeRelayUrl(r.url) === url)) {
      setAddError(
        t('settings.relays.alreadyAdded', { defaultValue: 'This relay is already in the list.' })
      )
      return
    }
    updateConfig(currentConfig => {
      const relays = currentConfig.relays || []
      if (relays.some(r => normalizeRelayUrl(r.url) === url)) return currentConfig
      return {
        ...currentConfig,
        relays: [
          ...relays,
          {
            url,
            name: url.replace(/^wss?:\/\//, ''),
            tags: ['read', 'write'] as RelayTag[],
          },
        ],
      }
    })
    setNewRelayUrl('')
    setAddError(null)
  }

  const handleRemoveRelay = (urlToRemove: string) => {
    updateConfig(currentConfig => ({
      ...currentConfig,
      relays: currentConfig.relays.filter(r => r.url !== urlToRemove),
    }))
  }

  const handleResetRelays = () => {
    updateConfig(currentConfig => ({
      ...currentConfig,
      relays: presetContent.defaultRelays.map(url => ({
        url,
        name: url.replace(/^wss:\/\//, '').replace(/\/$/, ''),
        tags: ['read', 'write'] as RelayTag[],
      })),
    }))
  }

  const handleToggleTag = (relayUrl: string, tag: RelayTag) => {
    updateConfig(currentConfig => ({
      ...currentConfig,
      relays: currentConfig.relays.map(r =>
        r.url === relayUrl
          ? { ...r, tags: r.tags.includes(tag) ? r.tags.filter(t => t !== tag) : [...r.tags, tag] }
          : r
      ),
    }))
  }

  const availableTags: RelayTag[] = ['read', 'write']

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t('settings.relays.deviceNote', {
          defaultValue:
            'Custom relays used to load your video feeds. Separate from your personal NIP-65 Inbox/Outbox list and Private Relays.',
        })}
      </p>
      {config.relays.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('settings.relays.noRelays')}</p>
      ) : (
        <ScrollArea className="w-full rounded-md border p-3">
          <ul className="space-y-1.5">
            {config.relays.map(relay => (
              <li key={relay.url} className="flex items-center justify-between text-sm gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <RelayStatusDot url={relay.url} />
                  <span className="truncate">{relay.name || relay.url}</span>
                  <div className="flex gap-1 shrink-0">
                    {(relay.tags || []).map(tag => (
                      <Badge
                        key={tag}
                        variant={tag === 'write' ? 'default' : 'outline'}
                        className="text-[10px] px-1.5 py-0"
                      >
                        {t(`settings.relays.${tag}`)}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <BrowseButton
                    name={relay.name || relay.url}
                    source={() => relaySource(relay.url)}
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label={`${t('settings.relays.editTags')}: ${relay.name || relay.url}`}
                      >
                        <Cog className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {availableTags.map(tag => (
                        <DropdownMenuCheckboxItem
                          key={tag}
                          checked={(relay.tags || []).includes(tag)}
                          onCheckedChange={() => handleToggleTag(relay.url, tag)}
                        >
                          {t(`settings.relays.${tag}`)}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => handleRemoveRelay(relay.url)}
                    aria-label={t('settings.relays.removeServer', {
                      server: relay.name || relay.url,
                      defaultValue: 'Remove {{server}}',
                    })}
                  >
                    <XIcon className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="add-relay-url">
          {t('settings.relays.addLabel', { defaultValue: 'Relay URL' })}
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="add-relay-url"
            placeholder={t('settings.relays.addPlaceholder')}
            value={newRelayUrl}
            onChange={e => {
              setNewRelayUrl(e.target.value)
              setAddError(null)
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') handleAddRelay()
            }}
            aria-invalid={addError ? true : undefined}
            aria-describedby={addError ? 'add-relay-url-error' : undefined}
            className="flex-1"
          />
          <Button
            onClick={handleAddRelay}
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={!newRelayUrl.trim()}
          >
            {t('settings.relays.addReadWrite', { defaultValue: 'Add' })}
          </Button>
        </div>
        {addError && (
          <p id="add-relay-url-error" role="alert" className="text-sm text-destructive">
            {addError}
          </p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={handleResetRelays}>
        {t('settings.relays.resetButton')}
      </Button>
    </>
  )
}

// ─── 2. Inbox & Outbox Relays (NIP-65 kind 10002) ────

function Nip65RelaysSubSection() {
  const { user } = useCurrentUser()
  const { ownNip65Relays, isLoading, canPublish, publishNip65Relays } = useUserRelaysContext()
  const [draft, setDraft] = useState<Nip65RelayConfig[]>(ownNip65Relays)
  const [syncedKey, setSyncedKey] = useState(() => JSON.stringify(ownNip65Relays))
  const [newRelayUrl, setNewRelayUrl] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [isPublishing, setIsPublishing] = useState(false)

  const currentSyncedKey = JSON.stringify(ownNip65Relays)
  if (currentSyncedKey !== syncedKey) {
    setSyncedKey(currentSyncedKey)
    setDraft(ownNip65Relays)
  }

  const isDirty = !nip65ListsEqual(draft, ownNip65Relays)
  const canSave = canPublish && draft.length > 0 && isDirty && !isPublishing

  const handleToggleFlag = (url: string, flag: 'read' | 'write') => {
    setDraft(prev =>
      prev.map(entry => {
        if (entry.url !== url) return entry
        const next = { ...entry, [flag]: !entry[flag] }
        // Prevent unchecking both Inbox and Outbox on the same row.
        if (!next.read && !next.write) return entry
        return next
      })
    )
  }

  const handleAddRelay = () => {
    const normalized = normalizePublicRelayUrl(newRelayUrl)
    if (!normalized) {
      setAddError('Enter a valid public wss:// relay URL (loopback addresses are excluded).')
      return
    }
    if (draft.some(r => r.url === normalized)) {
      setAddError('This relay is already in your NIP-65 list.')
      return
    }
    setDraft(prev => [...prev, { url: normalized, read: true, write: true }])
    setNewRelayUrl('')
    setAddError(null)
  }

  const handleRemoveRelay = (url: string) => {
    setDraft(prev => prev.filter(r => r.url !== url))
  }

  const handlePublish = async () => {
    setIsPublishing(true)
    try {
      const saved = await publishNip65Relays(draft)
      setDraft(saved)
      toast({ title: 'NIP-65 relay list published' })
    } catch (cause) {
      toast({
        title: 'Could not publish NIP-65 relay list',
        description: cause instanceof Error ? cause.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setIsPublishing(false)
    }
  }

  if (!user) {
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to view, edit, and publish your personal NIP-65 Inbox &amp; Outbox relay list.
      </p>
    )
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        Outbox: where you publish videos, comments &amp; updates. Inbox: where others send replies,
        mentions &amp; zaps to you.
      </p>

      {isLoading && draft.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderIcon className="h-4 w-4 animate-spin" />
          Loading NIP-65 relay list…
        </div>
      ) : draft.length === 0 ? (
        <p className="text-sm text-muted-foreground">No NIP-65 relays configured yet.</p>
      ) : (
        <ScrollArea className="w-full rounded-md border p-3">
          <ul className="space-y-2">
            {draft.map(relay => (
              <li key={relay.url} className="flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <RelayStatusDot url={relay.url} />
                  <span className="truncate">{relay.url}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    type="button"
                    variant={relay.read ? 'default' : 'outline'}
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => handleToggleFlag(relay.url, 'read')}
                    aria-pressed={relay.read}
                  >
                    Inbox
                  </Button>
                  <Button
                    type="button"
                    variant={relay.write ? 'default' : 'outline'}
                    size="sm"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => handleToggleFlag(relay.url, 'write')}
                    aria-pressed={relay.write}
                  >
                    Outbox
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => handleRemoveRelay(relay.url)}
                    aria-label={`Remove ${relay.url}`}
                  >
                    <XIcon className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="add-nip65-relay-url">Relay URL (wss://)</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="add-nip65-relay-url"
            placeholder="wss://relay.example.com"
            value={newRelayUrl}
            onChange={e => {
              setNewRelayUrl(e.target.value)
              setAddError(null)
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') handleAddRelay()
            }}
            className="flex-1"
          />
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            disabled={!newRelayUrl.trim()}
            onClick={handleAddRelay}
          >
            Add
          </Button>
        </div>
        {addError && (
          <p role="alert" className="text-sm text-destructive">
            {addError}
          </p>
        )}
      </div>

      <Button size="sm" disabled={!canSave} onClick={() => void handlePublish()}>
        {isPublishing && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
        Save &amp; publish NIP-65
      </Button>
    </>
  )
}

// ─── 3. Private Relays (local only) ──────────────────

function LocalPrivateRelaysSubSection() {
  const { config, updateConfig } = useAppContext()
  const [newRelayUrl, setNewRelayUrl] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const privateRelays = config.privateRelays ?? []

  const handleAddRelay = () => {
    const normalized = normalizePrivateRelayUrl(newRelayUrl)
    if (!normalized) {
      setAddError('Use wss:// or a local loopback ws://127.0.0.1 / ws://localhost URL.')
      return
    }
    if (privateRelays.includes(normalized)) {
      setAddError('This private relay is already in the list.')
      return
    }
    updateConfig(currentConfig => ({
      ...currentConfig,
      privateRelays: [...(currentConfig.privateRelays ?? []), normalized],
    }))
    setNewRelayUrl('')
    setAddError(null)
  }

  const handleRemoveRelay = (urlToRemove: string) => {
    updateConfig(currentConfig => ({
      ...currentConfig,
      privateRelays: (currentConfig.privateRelays ?? []).filter(url => url !== urlToRemove),
    }))
  }

  return (
    <>
      <div className="rounded-md border border-blue-500/40 bg-blue-500/10 p-3">
        <div className="flex gap-2">
          <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <p className="text-sm text-muted-foreground">
            Never published in your public NIP-65 list. Stores private encrypted lists (e.g. private
            mute list) and personal backups. Supports wss:// or local ws://127.0.0.1 relays.
          </p>
        </div>
      </div>

      {privateRelays.length === 0 ? (
        <p className="text-sm text-muted-foreground">No private relays configured.</p>
      ) : (
        <ScrollArea className="w-full rounded-md border p-3">
          <ul className="space-y-1.5">
            {privateRelays.map(relay => (
              <li key={relay} className="flex items-center justify-between gap-2 text-sm">
                <div className="flex items-center gap-2 min-w-0">
                  <RelayStatusDot url={relay} />
                  <span className="truncate">{relay}</span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => handleRemoveRelay(relay)}
                  aria-label={`Remove ${relay}`}
                >
                  <XIcon className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="add-local-private-relay-url">Private Relay URL</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="add-local-private-relay-url"
            placeholder="ws://127.0.0.1:4869 or wss://private.example"
            value={newRelayUrl}
            onChange={e => {
              setNewRelayUrl(e.target.value)
              setAddError(null)
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') handleAddRelay()
            }}
            className="flex-1"
          />
          <Button
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={!newRelayUrl.trim()}
            onClick={handleAddRelay}
          >
            Add
          </Button>
        </div>
        {addError && (
          <p role="alert" className="text-sm text-destructive">
            {addError}
          </p>
        )}
      </div>
    </>
  )
}

// ─── Private relays ──────────────────────────────────

function PrivateRelaysSubSection() {
  const { relays, isLoading, error, canConfigure, statuses, configure } = usePrivateRelays()
  const [newRelayUrl, setNewRelayUrl] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  const save = async (nextRelays: string[]) => {
    setIsSaving(true)
    try {
      await configure(nextRelays)
      setNewRelayUrl('')
    } catch (cause) {
      toast({
        title: 'Could not update private relays',
        description: cause instanceof Error ? cause.message : 'Unknown error',
        variant: 'destructive',
      })
    } finally {
      setIsSaving(false)
    }
  }

  const handleAddRelay = async () => {
    const normalized = normalizeRelayUrl(newRelayUrl)
    try {
      const parsed = new URL(normalized)
      if (
        (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') ||
        relays.includes(normalized)
      ) {
        return
      }
    } catch {
      return
    }

    await save([...relays, normalized])
  }

  return (
    <>
      <div className="rounded-md border border-blue-500/40 bg-blue-500/10 p-3">
        <div className="flex gap-2">
          <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <p className="text-sm text-muted-foreground">
            Private playlists and upload drafts are published only to these relays. The relay list
            is NIP-44 encrypted and advertised as kind 10013 on your NIP-65 write relays. There is
            no public-relay fallback.
          </p>
        </div>
      </div>

      {!canConfigure && (
        <p className="text-sm text-yellow-600 dark:text-yellow-400">
          A NIP-44 capable signer and a published NIP-65 write relay list are required.
        </p>
      )}

      {error && <p className="text-sm text-destructive">{error.message}</p>}

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderIcon className="h-4 w-4 animate-spin" />
          Loading private relay list…
        </div>
      ) : relays.length === 0 ? (
        <p className="text-sm text-muted-foreground">No private relays configured.</p>
      ) : (
        <ScrollArea className="w-full rounded-md border p-3">
          <ul className="space-y-1.5">
            {relays.map(relay => (
              <li key={relay} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate">{relay}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={statuses[relay] === 'authenticated' ? 'default' : 'outline'}>
                    {statuses[relay] ?? 'disconnected'}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    disabled={isSaving}
                    onClick={() => void save(relays.filter(candidate => candidate !== relay))}
                    aria-label={`Remove ${relay}`}
                  >
                    <XIcon className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}

      <div className="flex gap-2">
        <Input
          placeholder="wss://private-relay.example"
          value={newRelayUrl}
          disabled={!canConfigure || isSaving}
          onChange={event => setNewRelayUrl(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') void handleAddRelay()
          }}
        />
        <Button
          size="sm"
          disabled={!canConfigure || isSaving || !newRelayUrl.trim()}
          onClick={() => void handleAddRelay()}
        >
          {isSaving && <LoaderIcon className="mr-2 h-4 w-4 animate-spin" />}
          Add
        </Button>
      </div>
    </>
  )
}

// ─── Caching / Streaming ────────────────────────────

type ServerStatus = 'checking' | 'online' | 'offline'

function useServerStatus(urls: string[]) {
  const [statuses, setStatuses] = useState<Record<string, ServerStatus>>({})
  const controllersRef = useRef<Map<string, AbortController>>(new Map())

  const checkServer = useCallback((url: string) => {
    controllersRef.current.get(url)?.abort()
    const controller = new AbortController()
    controllersRef.current.set(url, controller)
    setStatuses(prev => ({ ...prev, [url]: 'checking' }))
    const timeout = setTimeout(() => controller.abort(), 5000)
    fetch(url, { method: 'HEAD', signal: controller.signal, redirect: 'manual' })
      .then(res => {
        clearTimeout(timeout)
        setStatuses(prev => ({ ...prev, [url]: res.status < 400 ? 'online' : 'offline' }))
      })
      .catch(() => {
        clearTimeout(timeout)
        setStatuses(prev => ({ ...prev, [url]: 'offline' }))
      })
      .finally(() => controllersRef.current.delete(url))
  }, [])

  const urlsKey = useMemo(() => urls.join(','), [urls])

  useEffect(() => {
    urls.forEach(checkServer)
    const controllers = controllersRef.current
    return () => {
      controllers.forEach(c => c.abort())
      controllers.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlsKey, checkServer])

  return statuses
}

function StatusDot({ status }: { status: ServerStatus | undefined }) {
  if (!status || status === 'checking') {
    return <LoaderIcon className="h-3 w-3 animate-spin text-muted-foreground" />
  }
  if (status === 'online') {
    return <span className="inline-block h-2.5 w-2.5 rounded-full bg-green-500" />
  }
  return <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500" />
}

function CachingSubSection() {
  const { t } = useTranslation()
  const { config, updateConfig } = useAppContext()
  const { presetContent } = useSelectedPreset()
  const [newServerUrl, setNewServerUrl] = useState('http://127.0.0.1:24242')
  const cachingServers = useMemo(
    () => normalizeCachingServers(config.cachingServers),
    [config.cachingServers]
  )
  const serverUrls = useMemo(() => cachingServers.map(s => s.url), [cachingServers])
  const serverStatuses = useServerStatus(serverUrls)

  useEffect(() => {
    const current = config.cachingServers
    if (!Array.isArray(current)) return
    const normalized = normalizeCachingServers(current)
    if (JSON.stringify(current) !== JSON.stringify(normalized)) {
      updateConfig(currentConfig => ({ ...currentConfig, cachingServers: normalized }))
    }
  }, [config.cachingServers, updateConfig])

  const handleAddServer = () => {
    if (newServerUrl.trim()) {
      const normalizedUrl = withHttpsScheme(newServerUrl.trim())
      updateConfig(currentConfig => {
        const servers = normalizeCachingServers(currentConfig.cachingServers)
        if (servers.some(s => s.url === normalizedUrl)) return currentConfig
        return {
          ...currentConfig,
          cachingServers: [
            ...servers,
            { url: normalizedUrl, name: deriveServerName(normalizedUrl) },
          ],
        }
      })
      setNewServerUrl('')
    }
  }

  const handleRemoveServer = (urlToRemove: string) => {
    updateConfig(currentConfig => ({
      ...currentConfig,
      cachingServers: normalizeCachingServers(currentConfig.cachingServers).filter(
        s => s.url !== urlToRemove
      ),
    }))
  }

  const handleResetServers = () => {
    updateConfig(currentConfig => {
      const servers: CachingServer[] = []
      if (presetContent.defaultBlossomProxy) {
        servers.push({
          url: presetContent.defaultBlossomProxy,
          name: deriveServerName(presetContent.defaultBlossomProxy),
        })
      }
      return { ...currentConfig, cachingServers: servers }
    })
  }

  return (
    <>
      <div className="text-xs text-muted-foreground space-y-1">
        <p>{t('settings.caching.description')}</p>
        <ul className="list-disc list-inside ml-1">
          <li>{t('settings.caching.useCase1')}</li>
          <li>{t('settings.caching.useCase2')}</li>
        </ul>
      </div>
      {cachingServers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('settings.caching.noServers')}</p>
      ) : (
        <ScrollArea className="w-full rounded-md border p-3">
          <ul className="space-y-1.5">
            {cachingServers.map(server => (
              <li key={server.url} className="flex items-center justify-between text-sm gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <StatusDot status={serverStatuses[server.url]} />
                  <span className="truncate">{server.name || server.url}</span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => handleRemoveServer(server.url)}
                  aria-label={t('settings.caching.removeServer', {
                    server: server.name || server.url,
                    defaultValue: 'Remove {{server}}',
                  })}
                >
                  <XIcon className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      <div className="flex gap-2">
        <Input
          placeholder={t('settings.caching.addPlaceholder')}
          value={newServerUrl}
          onChange={e => setNewServerUrl(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') handleAddServer()
          }}
          className="flex-1"
        />
        <Button onClick={handleAddServer} size="sm">
          {t('settings.caching.addButton')}
        </Button>
      </div>
      <Button variant="outline" size="sm" onClick={handleResetServers}>
        {t('settings.caching.resetButton')}
      </Button>
    </>
  )
}

// ─── Service endpoints ───────────────────────────────

/** Browser-local overrides for nostube's search API and imgproxy thumbnail presets. */
export function ServiceEndpointsSubSection() {
  const { t } = useTranslation()
  const { config, updateConfig } = useAppContext()

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="search-service-url" className="font-medium">
          {t('settings.general.searchServiceUrl', { defaultValue: 'Search Service URL' })}
        </Label>
        <Input
          id="search-service-url"
          type="url"
          placeholder={SEARCH_SERVICE_URL}
          value={config.searchServiceUrl || ''}
          onChange={event => {
            const value = event.target.value
            updateConfig(c => ({ ...c, searchServiceUrl: value.trim() || undefined }))
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t('settings.general.searchServiceUrlDescription', {
            defaultValue:
              'Base URL of the external video search API. Leave empty to use the default.',
          })}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="imgproxy-base-url" className="font-medium">
          {t('settings.general.imgproxyBaseUrl', { defaultValue: 'Image Proxy URL' })}
        </Label>
        <Input
          id="imgproxy-base-url"
          type="url"
          placeholder="https://imgproxy.nostu.be"
          value={config.imgproxyBaseUrl ?? ''}
          onChange={event => {
            // Trailing slashes are stripped where the URL is used (getImgproxyBaseUrl);
            // stripping per keystroke would make "//" impossible to type.
            const value = event.target.value
            updateConfig(c => ({ ...c, imgproxyBaseUrl: value.trim() || undefined }))
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t('settings.general.imgproxyBaseUrlDescription', {
            defaultValue:
              'Base URL for image and video thumbnail presets. Leave empty to use the Nostube default.',
          })}
        </p>
      </div>
    </>
  )
}

// ─── Main Section ────────────────────────────────────

export function NetworkSettingsSection() {
  const { t } = useTranslation()
  const { config } = useAppContext()
  const { ownNip65Relays } = useUserRelaysContext()
  const location = useLocation()
  const activeSection = location.hash.replace('#', '')
  const privateRelayCount = config.privateRelays?.length ?? 0

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {t('settings.network.description', {
          defaultValue:
            'Configure your Nostr network connections, video hosting, and streaming servers.',
        })}
      </p>

      <CollapsibleSection
        id="relays"
        title={`Video Feed Relays (${config.relays.length})`}
        description="Custom relays used to load your video feeds. Separate from your personal NIP-65 Inbox/Outbox list."
        defaultOpen={!activeSection || activeSection === 'relays'}
      >
        <RelaysSubSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="nip65-relays"
        title={`Inbox & Outbox Relays (NIP-65) (${ownNip65Relays.length})`}
        description="Outbox: where you publish videos, comments & updates. Inbox: where others send replies, mentions & zaps to you."
        defaultOpen={activeSection === 'nip65-relays'}
      >
        <Nip65RelaysSubSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="private-relays"
        title={`Private Relays (${privateRelayCount})`}
        description="Never published in your public NIP-65 list. Stores private encrypted lists and personal backups."
        defaultOpen={activeSection === 'private-relays'}
      >
        <LocalPrivateRelaysSubSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="browse-sources"
        title={t('settings.browseSources.title', { defaultValue: 'Browse sources' })}
        description={t('settings.browseSources.description', {
          defaultValue: 'Relays and relay sets to explore, without changing your default relays.',
        })}
        defaultOpen={activeSection === 'browse-sources'}
      >
        <BrowseSourcesSettings />
      </CollapsibleSection>

      <CollapsibleSection
        id="private-playlist-relays"
        title="Private playlist relays (NIP-44 kind 10013)"
        description="Encrypted relay list for private playlists and upload drafts."
        defaultOpen={activeSection === 'private-playlist-relays'}
      >
        <PrivateRelaysSubSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="blossom"
        title={t('settings.blossom.title')}
        description={t('settings.blossom.description')}
        defaultOpen={activeSection === 'blossom'}
      >
        <BlossomServersSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="caching"
        title={t('settings.caching.title')}
        defaultOpen={activeSection === 'caching'}
      >
        <CachingSubSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="view-tracking-relays"
        title="View-sharing relays"
        description="Advanced protocol detail — the on/off preference moved to Settings → Privacy and data."
        defaultOpen={activeSection === 'view-tracking-relays'}
      >
        <ViewTrackingSettingsSection />
      </CollapsibleSection>

      <CollapsibleSection
        id="services"
        title={t('settings.network.services', { defaultValue: 'Service endpoints' })}
        description={t('settings.network.servicesDescription', {
          defaultValue: 'Search API and image proxy used by this browser.',
        })}
        defaultOpen={activeSection === 'services'}
      >
        <ServiceEndpointsSubSection />
      </CollapsibleSection>
    </div>
  )
}
