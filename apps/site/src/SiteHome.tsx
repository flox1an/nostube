import { useContext, useEffect, useRef } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useMatch } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AccountsContext, AccountsProvider } from 'applesauce-react/providers'
import type { AccountManager } from 'applesauce-accounts'
import type { NostubeClient } from '@nostube/core/client'
import { SITE_PAGES, type InstanceConfig } from '@nostube/core/instance-config'
import { cn } from '@nostube/widgets/cn'
import { InstanceProviders } from '@nostube/widgets/instance-providers'
import { restoreAccountsToManager } from '@nostube/widgets/hooks/useAccountPersistence'
import { InstallBanner } from '@nostube/widgets/components/InstallHint'
import { OfflineBanner } from '@nostube/widgets/components/OfflineBanner'
import { Skeleton } from '@nostube/widgets/components/skeleton'
import { PublicationStatusButton } from '@nostube/widgets/components/PublicationStatus'
import { ExtensionAccountNotice } from '@nostube/widgets/components/ExtensionAccountNotice'
import { AuthArea } from './AuthArea'
import { Breadcrumb } from './Breadcrumb'
import { GridPage, SearchBox, SearchPage } from './GridPage'
import { HomePage } from './HomePage'
import { SiteFooter, SitePage } from './SitePage'
import { SiteDonate } from './SiteDonate'
import { VideoView } from './VideoView'
import { useAgeGate } from './use-age-gate'
import { useCreatorProfile } from './use-creator-profile'
import { useVideoById } from './use-video-by-id'

export interface SiteHomeProps {
  client: NostubeClient
  config: InstanceConfig
  accountManager: AccountManager
}

/** The creator's site: the header, then the video grid or one video, each at its own URL. */
export function SiteHome({ client, config, accountManager }: SiteHomeProps) {
  return (
    <InstanceProviders client={client} config={config}>
      <AccountsProvider manager={accountManager}>
        <ExtensionAccountNotice />
        <Site client={client} config={config} />
        {/* For the offline banner's "Back online". */}
        <Toaster theme="system" />
      </AccountsProvider>
    </InstanceProviders>
  )
}

/** Restores persisted visitor accounts once on mount. */
function AccountRestoreInit() {
  const manager = useContext(AccountsContext)
  const hasRestored = useRef(false)
  useEffect(() => {
    if (hasRestored.current || !manager) return
    hasRestored.current = true
    restoreAccountsToManager(manager).catch(error => {
      console.error('[Site] Failed to restore accounts:', error)
    })
  }, [manager])
  return null
}

function Site({ client, config }: { client: NostubeClient; config: InstanceConfig }) {
  const profile = useCreatorProfile(client, config)
  const gate = useAgeGate()
  // The banner would push a video below the fold. On a video page the header is a breadcrumb
  // (site › video) instead of the logo, title and tagline; sign-in and search stay everywhere.
  const videoMatch = useMatch('/v/:id')
  const onVideoPage = videoMatch !== null
  const lookup = useVideoById(videoMatch?.params.id, config)
  const search = config.search.mode === 'local'
  // A new page shows its own query in the box (empty outside `/search`).
  const { key: pageKey } = useLocation()
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-3 sm:space-y-6 sm:py-6">
      <AccountRestoreInit />
      {!onVideoPage && config.site.banner && (
        // Edge to edge on a phone, like the grid below it.
        <img
          src={config.site.banner}
          alt=""
          className="-mx-4 aspect-[3/1] w-[calc(100%+2rem)] max-w-none object-cover sm:mx-0 sm:aspect-[5/1] sm:w-full sm:rounded-lg"
        />
      )}
      <header
        className={cn(
          'relative flex justify-between gap-4',
          onVideoPage ? 'items-center' : 'items-start'
        )}
      >
        {onVideoPage ? (
          <Breadcrumb
            title={config.title}
            logo={config.site.logo}
            picture={profile?.picture}
            current={
              lookup.status === 'found' ? (
                lookup.video.title
              ) : lookup.status === 'loading' ? (
                <Skeleton className="inline-block h-4 w-40 align-middle" />
              ) : undefined
            }
          />
        ) : (
          <Link to="/" className="flex min-w-0 items-center gap-4">
            {config.site.logo ? (
              <img
                src={config.site.logo}
                alt=""
                className="h-16 w-auto max-w-[40vw] shrink-0 object-contain sm:max-w-xs"
              />
            ) : profile?.picture ? (
              <img
                src={profile.picture}
                alt=""
                className="h-16 w-16 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-muted text-2xl font-semibold text-muted-foreground"
              >
                {[...config.title][0]?.toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <h1 className="break-words text-xl font-semibold sm:text-2xl">{config.title}</h1>
              {config.site.tagline && (
                <p className="text-sm text-muted-foreground">{config.site.tagline}</p>
              )}
            </div>
          </Link>
        )}
        <div className="flex shrink-0 items-center gap-1">
          {search && <SearchBox key={pageKey} />}
          {config.startPage && <SiteDonate pubkey={config.startPage.creator} config={config} />}
          <PublicationStatusButton />
          <AuthArea client={client} relays={config.interactionRelays} />
        </div>
      </header>
      {/* Edge to edge on a phone; gone (no gap) when neither shows. The install banner, like
          the site banner, stays off video pages (the footer still offers installing). */}
      <div className="-mx-4 empty:hidden sm:mx-0">
        <OfflineBanner />
        {!onVideoPage && <InstallBanner />}
      </div>
      <Routes>
        <Route path="/" element={<HomePage config={config} gate={gate} />} />
        <Route path="/t/:tag" element={<GridPage config={config} gate={gate} />} />
        {search && <Route path="/search" element={<SearchPage config={config} gate={gate} />} />}
        <Route
          path="/v/:id"
          element={
            <VideoView config={config} gate={gate} authorName={profile?.name} lookup={lookup} />
          }
        />
        {SITE_PAGES.map(page => (
          <Route key={page} path={`/${page}`} element={<SitePage config={config} page={page} />} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <SiteFooter config={config} />
    </div>
  )
}
