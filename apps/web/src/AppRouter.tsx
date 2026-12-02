import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ScrollToTop } from '@/components/ScrollToTop'
import { RelayBrowsingProvider } from '@/contexts/RelayBrowsingContext'
import { MainLayout } from '@/components/MainLayout'
import { PageLoader } from '@/components/PageLoader'
import {
  AdminPageLoader,
  AuthorPageLoader,
  GlobalPlaylistsPageLoader,
  HashtagPageLoader,
  HistoryPageLoader,
  LibraryPageLoader,
  LikedVideosPageLoader,
  Mp4DebugPageLoader,
  NotFoundLoader,
  SearchPageLoader,
  ShortsFeedPageLoader,
  ShortsVideoPageLoader,
  SinglePlaylistPageLoader,
  SubscriptionsPageLoader,
  UploadPageLoader,
  VideoNotesPageLoader,
  VideoPageLoader,
  SettingsMenuLoader,
  SettingsContentLoader,
} from '@/components/page-loaders'
import { nip19 } from 'nostr-tools'
import { getInstanceConfig } from '@nostube/core/instance-config'

// Instance build: `/` is the start page (the profile of `startPage.creator`) and search is
// off (see isSearchOff in src/lib/search-client.ts).
const instance = getInstanceConfig()
const startCreator = instance?.startPage?.creator

// Keeps each page's own prop types, so `<LiveStreamPage chatOnly />` still type-checks.
function named<K extends string, P>(loader: () => Promise<Record<K, ComponentType<P>>>, key: K) {
  return lazy(() => loader().then(module => ({ default: module[key] })))
}

function page(element: ReactNode, Fallback: ComponentType | null = PageLoader) {
  return <Suspense fallback={Fallback ? <Fallback /> : null}>{element}</Suspense>
}

const HomePage = named(() => import('./pages/HomePage'), 'HomePage')
const ShortsPage = named(() => import('./pages/ShortsPage'), 'ShortsPage')
const ShortsVideoPage = named(() => import('./pages/shorts'), 'ShortsVideoPage')
const SubscriptionsPage = named(() => import('./pages/SubscriptionsPage'), 'SubscriptionsPage')
const LikedVideosPage = named(() => import('./pages/LikedVideosPage'), 'LikedVideosPage')
const VideoPage = named(() => import('./pages/VideoPage'), 'VideoPage')
const LivePage = named(() => import('./pages/LivePage'), 'LivePage')
const LiveStreamPage = named(() => import('./pages/LiveStreamPage'), 'LiveStreamPage')
const DesktopPlayerPage = named(() => import('./pages/DesktopPlayerPage'), 'DesktopPlayerPage')
const DesktopAuthPage = named(() => import('./pages/DesktopAuthPage'), 'DesktopAuthPage')
const AuthorPage = named(() => import('./pages/AuthorPage'), 'AuthorPage')
const HashtagPage = named(() => import('./pages/HashtagPage'), 'HashtagPage')
const CategoryPage = named(() => import('./pages/CategoryPage'), 'CategoryPage')
const SearchPage = named(() => import('./pages/SearchPage'), 'SearchPage')
const HistoryPage = named(() => import('./pages/HistoryPage'), 'HistoryPage')
const LibraryPage = named(() => import('./pages/LibraryPage'), 'LibraryPage')
const VideoNotesPage = named(() => import('./pages/VideoNotesPage'), 'VideoNotesPage')
const UploadPage = named(() => import('./pages/UploadPage'), 'UploadPage')
const PlaylistPage = lazy(() => import('./pages/GlobalPlaylistsPage'))
const SinglePlaylistPage = lazy(() => import('./pages/SinglePlaylistPage'))
const SettingsLayout = named(() => import('./pages/settings/SettingsLayout'), 'SettingsLayout')
const CategorySettingsPage = named(
  () => import('./pages/settings/CategorySettingsPage'),
  'CategorySettingsPage'
)
const AdminPage = named(() => import('./pages/AdminPage'), 'AdminPage')
const Mp4DebugPage = named(() => import('./pages/Mp4DebugPage'), 'Mp4DebugPage')
const NostrHandlerPage = named(() => import('./pages/NostrHandlerPage'), 'NostrHandlerPage')
const NotFound = lazy(() => import('./pages/NotFound'))

function ServerAdmin() {
  const location = useLocation()
  useEffect(() => {
    window.location.replace(location.pathname + location.search + location.hash)
  }, [location])
  return null
}

export function AppRouter() {
  return (
    <BrowserRouter useTransitions={false}>
      <RelayBrowsingProvider>
        <ScrollToTop />
        <Routes>
          {/* Live viewing is public-Nostr discovery; server instances never register it. */}
          {!instance && (
            <Route path="/live/:naddr/chat" element={page(<LiveStreamPage chatOnly />)} />
          )}
          <Route path="/" element={<MainLayout />}>
            <Route
              index
              element={
                startCreator ? (
                  <Navigate to={`/p/${nip19.npubEncode(startCreator)}`} replace />
                ) : (
                  page(<HomePage />)
                )
              }
            />
            <Route path="/explore" element={<Navigate to="/" replace />} />
            {!instance && (
              <>
                <Route path="/live" element={page(<LivePage />)} />
                <Route path="/live/:naddr" element={page(<LiveStreamPage />, VideoPageLoader)} />
              </>
            )}
            <Route path="/shorts" element={page(<ShortsPage />, ShortsFeedPageLoader)} />
            <Route
              path="/subscriptions"
              element={page(<SubscriptionsPage />, SubscriptionsPageLoader)}
            />
            <Route
              path="/liked-videos"
              element={page(<LikedVideosPage />, LikedVideosPageLoader)}
            />
            <Route path="/v/:nevent" element={page(<VideoPage />, VideoPageLoader)} />
            {[
              '/author/:nprofile',
              '/author/:nprofile/:tab',
              '/p/:nprofile',
              '/p/:nprofile/:tab',
            ].map(path => (
              <Route key={path} path={path} element={page(<AuthorPage />, AuthorPageLoader)} />
            ))}
            <Route path="/tag/:tag" element={page(<HashtagPage />, HashtagPageLoader)} />
            <Route path="/category/:category" element={page(<CategoryPage />)} />
            <Route
              path="/search"
              element={
                instance ? <Navigate to="/" replace /> : page(<SearchPage />, SearchPageLoader)
              }
            />
            <Route path="/history" element={page(<HistoryPage />, HistoryPageLoader)} />
            <Route path="/library" element={page(<LibraryPage />, LibraryPageLoader)} />
            <Route path="/video-notes" element={page(<VideoNotesPage />, VideoNotesPageLoader)} />
            <Route path="/upload" element={page(<UploadPage />, UploadPageLoader)} />
            <Route path="/playlists" element={page(<PlaylistPage />, GlobalPlaylistsPageLoader)} />
            <Route
              path="/playlist/:nip19"
              element={page(<SinglePlaylistPage />, SinglePlaylistPageLoader)}
            />
            <Route path="/settings" element={page(<SettingsLayout />, SettingsMenuLoader)}>
              <Route
                path=":category"
                element={page(<CategorySettingsPage />, SettingsContentLoader)}
              />
            </Route>
            <Route
              path={instance ? '/admin/*' : '/admin'}
              element={instance ? <ServerAdmin /> : page(<AdminPage />, AdminPageLoader)}
            />
            <Route path="/mp4-debug" element={page(<Mp4DebugPage />, Mp4DebugPageLoader)} />
            <Route path="/nostr-handler" element={page(<NostrHandlerPage />, null)} />
            {/* NIP-89 handler URL `https://nostu.be/<nip19>`: redirects by kind. Static routes win. */}
            <Route path="/:nip19" element={page(<NostrHandlerPage />, null)} />
          </Route>
          <Route
            path="/desktop/player/:nevent"
            element={page(<DesktopPlayerPage />, VideoPageLoader)}
          />
          <Route path="/desktop/auth" element={page(<DesktopAuthPage />)} />
          <Route path="/short/:nevent" element={page(<ShortsVideoPage />, ShortsVideoPageLoader)} />
          <Route path="*" element={page(<NotFound />, NotFoundLoader)} />
        </Routes>
      </RelayBrowsingProvider>
    </BrowserRouter>
  )
}
