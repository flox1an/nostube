# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.115] - 2026-12-26

### Added

- Live chat can show linked images and animated GIFs. By default, images from trusted authors load automatically; other images require a click. Chat settings also offer always-on and off modes.
- Separated relay management into three distinct roles: local Video Feed Relays, editable & publishable NIP-65 Inbox & Outbox relays (`kind 10002`), and local Private Relays (supports `wss://` and loopback `ws://127.0.0.1` / `ws://localhost`).
- Pure `OutboxRouter` and NIP-65 codec in `@nostube/core/outbox-router` with 30-minute TTL caching and in-flight deduplication for author `kind 10002` lookups.
- NIP-51 private mute list decryption (NIP-44 v2 and legacy NIP-04) with ciphertext caching, separate public/private memory state, and NIP-44 re-encryption on unmute.
- Pure `DeliveryTracker` and `UnfinishedCallbacks` in `@nostube/core/delivery-tracker` with 8s per-relay send ceiling, per-relay attempt counters, 5s auto-expiry for fully confirmed items, a "Clear done" action in the Activity popover, and session invalidation on account switch/logout.

### Changed

- Syncing or editing NIP-65 `kind 10002` no longer modifies local Video Feed Relays (`config.relays`).
- Interaction relay routing (`useInteractionRelays`, `useVideoPageRelays`, `useAuthorPageRelays`) now routes through the pure `OutboxRouter` matrix.
- NIP-65 relay list (`kind 10002`) and mute list (`kind 10000`) publishes now appear with clear labels in the Activity popover.

## [0.2.114] - 2026-12-22

### Changed

- The old Tauri wrapper has been removed. The separate [Nostube Desktop](https://github.com/flox1an/nostube-desktop) app replaces it.

## [0.2.113] - 2026-12-19

### Added

- Upload page: choose video processing before selecting a file (Automatic, Upload original, Custom settings). Custom settings can be remembered on this device.
- The upload progress shows the storage destination, pending copies and per-server status; finished uploads count confirmed copies.
- `npm run dev:upload` starts a disposable local Nostube Server for end-to-end upload tests, optionally with two mirror targets.

### Changed

- MP4 conversion shows progress per resolution; HLS shows one shared progress. Failed resolutions stay visible.
- The upload progress distinguishes transfer, server confirmation and copying instead of one generic "Processing" label.
- The publishing status icon stays neutral while waiting and turns red only for failures, timeouts or partial results.
- More German translations in the upload flow.

## [0.2.112] - 2026-12-19

### Fixed

- Comments and replies on addressable videos and Shorts now include the root event ID alongside the stable video address for relays that require both.
- Likes and dislikes now look up the exact video when choosing relays. Reactions to videos and comments include relay hints when available.
- View events no longer include a made-up video address when the video has no address or its identifier is unknown.

## [0.2.111] - 2026-12-19

### Fixed

- Home and Shorts can now load more videos from faster relays while slower relays finish their previous requests. Late results still appear in the feed.

### Changed

- Video cards use smaller BlurHash placeholders to reduce work while scrolling. Thumbnail resolution is unchanged.
- The local event cache batches deletion requests and avoids duplicate lookups.

## [0.2.110] - 2026-12-18

### Changed

- Dependencies upgraded to the latest minor and patch releases, plus Hono 5 for the web app's Node server and `@html-eslint` 0.70. `jsdom` stays on 31.2.0 because 31.3.0 breaks reading Blobs in Vitest 5.1, and `@tanstack/react-virtual` stays on 3.15.3 until 3.15.4's dependency is downloadable from npm.

## [0.2.109] - 2026-12-18

### Added

- Pressing `D` in the player toggles a debug overlay with engine, quality, video resolution, buffer, dropped frames, volume, playback rate, state, sources and the current media URL. `Escape` or the close button hides it. It works in the web app, the embed and the standalone site.
- The player follows YouTube's keyboard shortcuts more closely: `C` toggles captions, `↑`/`↓` change volume by 5%, `Home`/`End` jump to start or end, `,`/`.` step frames while paused, `<`/`>` change playback speed, `Ctrl`/`Option` with `←`/`→` jumps chapters, and `Shift+N`/`Shift+P` go to the next or previous playlist video.
- Player shortcuts are documented in the web app docs and the embed docs.

### Fixed

- `T` toggled theater mode twice on the video page and appeared to do nothing; it now toggles once.
- `,` and `.` stepped frames instead of jumping between playlist videos; playlist navigation moved to `Shift+N` and `Shift+P`.
- `Shift+P` opened picture-in-picture instead of going to the previous playlist video; plain `P` stays picture-in-picture.

## [0.2.108] - 2026-12-18

### Changed

- Seeking with the arrow keys or a double tap now jumps immediately on every press, like YouTube. The big seek numbers on the left and right are gone; the playhead in the progress bar grows into a pill showing the running total (`+10`, `+15`, `-5`) and fades back to the dot after a second. The same player change applies to the web app, the embed and the standalone site.

## [0.2.107] - 2026-12-15

### Changed

- The thumbnail zoom on hover is subtler: 2% instead of 5%.

## [0.2.106] - 2026-12-15

### Fixed

- `package-lock.json` lists `@emnapi/core` and `@emnapi/runtime` again, so `npm ci` succeeds on Linux. Since 0.2.102 every CI install failed, which stopped the desktop releases and left nostu.be on the 0.2.100 build (thumbnails there still lift on hover instead of zooming the image).

## [0.2.105] - 2026-12-15

### Changed

- The app loads about half as much code before the first page appears (617 KB instead of 1,116 KB gzip). The trust score client and its bundled scores, the Cashu wallet library, the MP4 parser used by uploads and every interface language except English and the visitor's own now load only when they are needed.

## [0.2.104] - 2026-12-15

### Fixed

- The default relays `relay.nostu.be`, `relay.divine.video`, `relay.primal.net` and `nos.lol` support publishing as well as reading, so new visitors can select them when publishing videos. Saved relay settings and self-hosted instance relay policies are unchanged.
- Publishing a video when one relay is offline is clearer. Once a relay confirms, the status and the publish button read "Published — waiting for more relays…" instead of a plain "Publishing…" for up to 30 seconds. A partly confirmed or failed publication opens the publishing status by itself, with each relay's error and the retry, so the details no longer hide behind the navbar icon.
- When no relay confirms a video, the upload page now says so: the video and thumbnail are uploaded and kept in the draft, only publishing failed. Before, the button just turned back to "Publish Video".

## [0.2.103] - 2026-12-13

### Fixed

- Scrolling the home feed is lighter on the CPU. Timeline pages carry every deletion request of the relay's time window, and each one cost a signature check even though almost none concern a loaded video. A deletion is now held until an event it can delete (same author, not newer than the deletion) is in the store, and only then verified. Deletions that cannot delete anything cost nothing.
- A copy of an event the store already holds (the same event from a second relay) is no longer verified again.

## [0.2.102] - 2026-12-11

### Security

- Event titles and descriptions containing `$'`, `` $` `` or `$&` no longer expand into copies of the page in the server-rendered link previews of the web app (`injectMeta` now uses function replacers).
- The server's site and studio pages send a Content-Security-Policy: scripts only from the server's own origin (plus the Cast sender on the site), no inline scripts, no plugins, no foreign frames, forms or base URLs. Injected markup cannot run script even if some text were ever rendered unescaped.
- The authorization address a remote signer (NIP-46) sends is opened only when it is http(s), for bunker login, QR login and restored sessions alike.
- The embed's `color` parameter must be six hex digits and the YouTube player renders only a real 11-character video id; anything else falls back to the default or shows no frame.
- Fixed the `cross-spawn` advisory in the build tooling.

## [0.2.101] - 2026-12-11

### Changed

- Video thumbnails keep their frame still on hover: only the image inside zooms a few pixels, and the outline still turns violet. Respects reduced motion.
- Dependencies upgraded to the latest minor and patch releases (npm and Cargo).

## [0.2.100] - 2026-12-07

### Fixed

- NIP-07 accounts now check the extension's current key before signing and verify the returned key and signature even when callers use the signer directly. A key change during approval or an invalid signature blocks the event before it can be published or used for upload authorization.
- Returning to the browser tab checks for an extension account change and offers explicit re-login; Nostube never switches accounts automatically. The same warning is available on creator sites and in the studio.
- Paginated video lists keep their loading spinner and message visible until relay queries finish, including background prefetching and author Videos/Shorts tabs, instead of hiding them as soon as the first event arrives.

## [0.2.99] - 2026-12-02

### Changed

- Leaner code, same behaviour: shared helpers for lazy routes and page titles, one suggestion item, one notification row, one IndexedDB wrapper, one people-search implementation and one server-availability check; the server shares its atomic file writes, no-cache responses, HTML escaping and admin error handling.
- Dependencies upgraded to the latest minor and patch releases (npm and Cargo).

### Removed

- Dead code: the unused legacy settings routes and pages, `NoteContent`, unused Blossom size helpers and login methods in `useCurrentUser`, and cross-tab notification listeners that never fired.

## [0.2.98] - 2026-12-01

### Fixed

- Tag pages hide videos by preset NSFW and blocked authors when the NSFW setting is "Hide"; results added by the search service skipped that filter.
- Videos tagged `#nsfw`, `#porn`, `#xxx` or `#hentai` count as NSFW even without a content-warning tag: they are hidden, or blurred and gated behind a warning, per the NSFW setting.

## [0.2.97] - 2026-11-27

### Changed

- Stricter static checks: TypeScript runs with `strict` everywhere, ESLint checks promises (no unhandled or misused ones), deprecated APIs and React hook rules, CI also checks formatting, dead code (knip), rustfmt and clippy, and the Node server and Vite config are type-checked. Fixes that fell out of it: a few effects that returned on some paths only, unawaited promises now marked, and a recursive untyped helper in the URL validator.
- Several "reset when X changes" effects now derive or reset their state while rendering (login dialog, tag input, image cascade, dismissed alerts, live chat, muted list, follow set, global search box, thumbnail preview, onboarding steps, notifications), which saves a redundant render and a frame of stale state.
- Browser transcoding passes its target bitrate through mediabunny's `Quality` instead of the deprecated `bitrate` option; the resulting encoder settings are the same.

### Removed

- Unused components, hooks and exports (for example the sidebar, chart, carousel, drawer and form primitives, the wallet connect dialog and the old video-upload sub-components) and 37 unused dependencies from the web app.

## [0.2.95] - 2026-11-25

### Added

- Feeds on phones keep their header row to one line: the relay source and the trust filter fold into a filter popover next to the source picker, together with the per-day grouping switch where the feed has one. Desktop keeps the buttons in the row.
- A feed that shows nothing says why and offers a way out: when the trust filter hides every video, its toggle is right there; when a custom relay source is empty, one action returns to the default feed. The same actions appear in the empty state of the video grid.
- The watch page's suggestions split into "More from <creator>" — at most three videos of the same creator — and "Keep exploring" for everyone else, so one prolific creator no longer fills the whole list.
- Signed-out visitors on the upload page get a short explanation of who signs the post and where the file is stored, plus an expandable "How publishing & hosting work" section.
- The live page has a retry button when its relay query fails and an empty state with retry instead of a bare message.
- The empty public-playlists page offers a "Browse videos" button. Settings are grouped under "App" and "Nostr & network" headings, and the mobile "More" menu gains the upload entry.

### Changed

- A video without a title shows the same derived title everywhere: the first line of its description, else "Video by <author>", else "Video from <date>". Cards, the watch page heading, the player, share text, the browser tab and the shorts tab all use it; before, the watch page showed "Untitled video" for a note whose description carried the title.
- Category chips fade at both scroll edges: the left fade returns once the row is scrolled, and both fades appear in the middle, instead of only ever fading the right edge.
- Card and suggestion metadata reads better to screen readers: the author avatar is decorative, the redundant inner link is hidden, the author name truncates, and card headings follow the page's heading level.
- Sidebar labels are 11 px instead of 10 px on a slightly wider rail; the BETA badge next to the wordmark is 11 px instead of 8 px.
- Signed out, the relay source picker says "Default feed" and "Default relays (n)" instead of "My feed" and "Your read relays".
- Profiles cost far fewer relay requests. Each card used to fire its own kind-0 request to its video's relay hints and an app-wide loader fired another; now the cards that share a relay set send one batched request, and a request for the same author from the same set is not repeated for five minutes. Authors whose profiles sit only on relays outside the index are still fetched through their hints.
- Instance builds never show the trust filter toggle or its counts; the server decides which videos are shown.

### Removed

- The Red palette. A saved selection falls back to the default palette.

## [0.2.94] - 2026-11-25

### Changed

- New look: controls are drawn with thin outlines instead of grey fills. Category chips, tabs, the search field, secondary buttons, settings navigation and radio rows sit on a hairline border; the active chip, tab and navigation item are filled with a deeper, more saturated violet (white text on it at 7:1). Buttons are pills.
- Every video thumbnail (grid, suggestions, live streams) shares one frame: a hairline outline over the image that turns violet with a soft glow and a slight lift on hover. Duration, viewer count and live badges are outlined pills. Loading placeholders use the same corner radius as the loaded cards.
- The page sits on a faint fixed violet light field; the header is see-through at the top of the page and frosted once content scrolls under it. On desktop the compact sidebar is a floating rounded rail; on mobile the active bottom-nav item sits in a violet pill.
- The interface font is Instrument Sans (self-hosted); the nostube wordmark keeps the system font.

### Fixed

- Card hover glow is no longer clipped at the card edge (the cards' `contain: paint` cut it off).
- Violet text and icons in the dark theme are readable (lighter violet step, 7.9:1 instead of 2.75:1).
- The highlight on a comment opened from a link shows again; it used an `hsl()` colour that no longer resolved after the switch to oklch tokens.

## [0.2.93] - 2026-11-24

### Added

- `https://nostu.be/<nip19>` opens any `nevent`, `naddr` or `note` on the page for its kind: videos (`21`, `34235`) on `/v/`, shorts (`22`, `34236`) on `/short/`, livestreams (`30311`) on `/live/`, other kinds on njump.me; `npub`/`nprofile` open the profile. Identifiers that carry their kind redirect without a relay request. This is the URL of Nostube's NIP-89 app handler (kind `31990`, `d` = `nostube`), so clients that look up handlers can open videos, shorts and livestreams in Nostube. Root paths that are no NIP-19 identifier stay a 404.

### Fixed

- `web+nostr:` links to a livestream (`naddr` of kind `30311`) open its live page instead of njump.me.

## [0.2.92] - 2026-11-24

### Added

- AirPlay and Google Cast in the player. The control bar shows an AirPlay button in Safari and a Cast button in Chromium browsers with Google Cast, each only while a receiver is on the network and only for MP4 and HLS videos. The receiver loads the video straight from the media server, never a `blob:` URL; Google Cast tries up to two other servers with the same file if the first fails. During a Google Cast session the controls, keyboard and media keys drive the TV and a "Playing on …" screen covers the paused local video; stopping or losing the receiver continues playback here from its last position. For HLS through hls.js the player adds the playlist as a second `<source>`, so Safari can hand it to an AirPlay receiver.
- Google's Cast sender script loads only in Chromium browsers, once per page, when a castable video is shown; the CSP of the web app and embed allows its `www.gstatic.com` paths. Blocked, it leaves the Cast button hidden and playback unaffected.

## [0.2.91] - 2026-11-23

### Fixed

- The comment, share, report and mute buttons of the shorts action rail take taps again, across the whole 44 px circle. The gradient info bar spans the full width and painted after the rail with pointer events on, so it covered the rail's lower buttons; their taps went to the deck's play/pause handler instead, and tapping the speaker paused the video. The bar now passes taps through except on its links and buttons, and taps on the rail's gaps stay out of the play/pause handler.
- The reaction counts under like and dislike in shorts sit as close to their circle as the zap and comment counts. The count buttons carried `min-h-11`, a 44 px box around a 20 px line.

## [0.2.90] - 2026-11-20

### Added

- oEmbed and link previews for live streams. `/oembed?url=…/live/<naddr>` returns the 640×360 player with the stream title (`🔴` in front while live) and its image; `/live/<naddr>` pages get Open Graph tags, a Twitter player card and oEmbed discovery. Both are cached for 60 s instead of 600 s, so a changed title, image or status shows within a minute.
- The embed player (`embed.html?v=<naddr>`) plays live streams (kind `30311`): the HLS stream while live, the recording once ended, the start time while planned; same moderation as the live pages.

### Fixed

- Live streams whose service stops updating the announcement (v4v, for example) no longer show as ended after an hour while they still broadcast. A live announcement counts as live for 2 hours after its last update; from 2 to 12 hours nostube loads its playlist (once per 5 minutes per URL) and keeps it live while the playlist answers; after 12 hours it is ended (`STALE_LIVE_SECONDS`, `stale` in `@nostube/core/live-stream`). Live discovery asks for 500 announcements per relay instead of 150, because a stream that stopped updating fell behind 150 fresh announcements of other streams on busy days.

## [0.2.89] - 2026-11-20

### Added

- Live page tabs **Live now**, **Scheduled** and **Ended** for the streams of the last 24 hours (`?status=planned|ended`). Scheduled streams show their start time on the card and are sorted by the next start; ended ones by start time, newest first.
- **Edit stream** on a stream page for the account that published it: a dialog that sets the status (live, planned with a start time, ended), title, description, image, stream URLs, recording URL, hashtags and content warning, with a preview of the changed tags. It publishes a new version of the announcement that keeps every other tag (`updateLiveEvent` in `@nostube/core/live-stream`) to the stream's relays, the user's write relays and the live relays.

## [0.2.88] - 2026-11-20

### Fixed

- Opening a short from a link no longer crashes with React error #185 (maximum update depth) when signed in. `useTrustFilter` listed the `user` object of `useCurrentUser` as a memo dependency, and that object is new on every render, so `filteredVideos` changed identity each render. The shorts page re-sets its deck whenever the trusted suggestions change, which re-rendered and looped. The memo now depends on the user's pubkey (`hooks/useTrustFilter.tsx`).

## [0.2.87] - 2026-11-20

### Fixed

- The live page no longer shuffles its streams. The list followed the order of the newest announcement per stream, and streamers re-announce every few seconds or minutes with a new `created_at`, so streams kept jumping up and down. It is now sorted by the stream's `starts` time (newest first) with the stream address as a stable tiebreak (`hooks/useLiveStreams.ts`).

## [0.2.86] - 2026-11-20

### Changed

- Upload review fixes. A failed upload or conversion now reads the same everywhere: the progress rail names the cause and the server ("blossom.primal.net could not be reached") instead of "Failed to fetch", the publish checklist shows "Upload failed" instead of a spinner, and Retry also sends a file again that failed as a direct upload. The seven English `alert()` pop-ups of the upload hook are replaced by that inline message in all languages (`lib/upload-error.ts`). A failed conversion no longer leaves the upload state on "transcoding".
- The browser asks before the tab is closed or reloaded while an upload or conversion runs (`beforeunload` in `lib/active-work.ts`). The progress rail says to keep the tab open and that the signer may ask for approval, and the publish column says the signer will ask to approve publishing. **Adjust** asks before it throws away encoded progress.
- **Show all options** no longer opens every optional section; it adds relay selection and the event preview, and sections open on their own once they hold data.
- Small screens get a bar above the bottom navigation with the next missing step (video, title, thumbnail) and the publish button, because the publish column sits below the whole form there.
- Server dialog: one sentence says each checked server gets a copy, that free servers can have limits and may remove files, and that nostube stores nothing. The last checked server says why it cannot be unchecked. Publishing the list to the Nostr profile and resetting moved into a collapsed section so **Done** stays the main action. The storage card shows `host and N more` instead of a cut-off host list.
- Draft cards no longer show a dash when there is no quality yet, and the thumbnail delete button is readable on bright frames.

### Fixed

- A failed upload no longer hides behind a "Processing… 100 %" spinner. The background job's throttled progress update could fire after the job had failed and set its status back to "transcoding", so the rail never showed the error and Retry never appeared. The update now only applies while the job is still transcoding (`browser-transcode-upload-manager.ts`).

## [0.2.85] - 2026-11-19

### Fixed

- A short opened from a link or a card shows even when the suggestion list never arrives. The shorts page put the requested short into the deck only through the relay suggestion stream (relay request → store timeline → trust filter), so a stream that stayed silent or failed left the deck empty and the page said "Video not found" although the event had loaded. The requested short now enters the deck on its own and the suggestions merge into it; an error in the suggestion stream is logged and ends the stream instead of leaving it without any list. A short opened while a deck from an earlier shorts visit is still in the store is inserted into that deck when it is not part of it instead of staying hidden, and "Video not found" needs a short that really did not resolve.

## [0.2.84] - 2026-11-19

### Changed

- Applesauce 7 (all `applesauce-*` packages, from 6.2). One-shot relay loads that used `createTimelineLoader(...)()` (profiles, playlists, labels, notes, pin lists, people picker) go through `loadFromRelays` in `@nostube/core/relay-load`; v7's timeline loader pages explicit time windows instead. The relay allowlist and the https/ws gate of an instance sit in `RelayPool.filterRelays`, which both `group()` and v7's liveness-aware subscriptions pass through; the visitor identity lookup keeps its own ungated group. Behaviour now coming from applesauce: `request()` completes once relays go idle after EOSE instead of five seconds after the first one, a relay that never answers fails after 10 s, missing NIP-65 lists are asked for once more while a lookup round still finds others, a total relay failure arrives as one `RelayGroupError` with each relay's cause, and event store timelines update on the next tick.
- Dependencies: TypeScript 6.0 (`baseUrl` dropped from the web tsconfigs; TypeScript 7 waits for typescript-eslint), Vitest 5, jsdom 31, `@testing-library/jest-dom` 8 (setup imports `@testing-library/jest-dom/vitest`), `@vitejs/plugin-react` 6, `vite-plugin-pwa` 2, i18next 27 with react-i18next 18, nostr-idb 6, Capacitor 8, `@contextvm/sdk` 0.14 and current minor versions of the rest (Radix, React 19.3, Vite 8.3, Tailwind 4.3, mediabunny, nostr-tools, …).

### Fixed

- A `bunker://` login now tells the remote signer which app connects (name, URL, icon), so signer apps that read NIP-46 client metadata can label it, not only for a QR (`nostrconnect://`) pairing: the `connect` request carries the NIP-46 client metadata as its 4th param (`connectBunker` in `@nostube/core/nostr-connect-client`, used by `useLoginActions` and `useCurrentUser`). On a server instance both paths send the instance's name and, if one is uploaded, its own icon (`site.icon`) instead of nostube's. The QR and the bunker path build their metadata from the same `nostrConnectClient()`.

## [0.2.83] - 2026-11-19

### Added

- Upload server selection: each Blossom server in Settings → Network (and in the upload page's **Choose servers** dialog) has a checkbox for whether uploads go there. Unchecked servers stay in the list and in the published kind 10063 list, so media stored there is still found; uploads, DVM copies and the replace-video flow use only the checked ones (`uploadServerUrls` in `lib/blossom-servers.ts`). The last checked server cannot be unchecked, and removing it checks the first remaining one. The storage card shows e.g. `2 of 5`.

### Changed

- Server dialog (upload page **Choose servers**, Settings → Network → Video Hosting): **Done** is the dialog's primary action, adding a server is a quiet **+ Add server** that opens the address field on demand (Enter adds, Escape closes it), each row is one click target with the checkbox, unchecked servers say they are still used to find videos, and publishing to the profile and resetting sit apart below the list. Publishing is disabled while the profile already matches, and a profile without a server list gets its own hint.
- Browser transcoding writes its output straight to the browser's private file system (OPFS) in the transcode worker instead of building it in memory, so a conversion no longer needs several times its output size in RAM (`transcode-sink` in `@nostube/core`). When OPFS is unavailable (older Safari, a denied write) or the free quota cannot hold the expected output, the conversion falls back to the in-memory buffer as before. Leftover output of a conversion that never finished is removed an hour later.
- Uploads start without configuration. The upload page no longer opens with a server dialog, and nobody is asked for a "primary" or "backup" server: if the list is empty, the instance's proxy or the free defaults are filled in, and a storage card in the form names the servers that will receive the file, with **Change** next to it.
- Blossom servers are one flat list. The `initial upload` and `mirror` tags are gone from settings, the onboarding and the publish paths; the upload strategy decides which server takes the file and which ones copy it. The list can be published to the profile (kind 10063) from Settings → Network in one click, so other apps find the user's media servers.
- Upload page: the draft picker no longer comes first. The form is always on screen and existing drafts are listed below it, so a video can be dropped on arrival. The **New Upload** button is gone; the back button of the form starts a fresh draft.
- Upload: details and publishing are one page. The form stays on the left; the right column shows how the video will appear, a checklist (video processed, title, thumbnail) whose items jump to their field, and the publish button. The separate Review step is gone; `?screen=review` links open this page. A remembered **Show all options** switch (Pro mode) opens every optional section and adds relay selection and the event preview, which are hidden otherwise.
- Upload: a dropped file is handled immediately. Small files with a playable codec (under 50 MB, H.264/H.265, e.g. a phone short) are uploaded unchanged (`shouldAutoOptimise` in `@nostube/core/video-transcode`); anything else starts converting with the recommended settings (`recommendedVariants`: the default-selected heights, codec policy, highest first). The progress rail names the variants being produced and has an **Adjust** button that stops the job and opens the resolution picker with its settings expanded, so the options no longer hide behind **Cancel** and its confirmation dialog. Without WebCodecs, the settings still wait for a click.
- Upload: the "create more versions" prompt names the real quality (`720p`, `1080p`, `2K` from the short side) instead of calling any file wider than 1080 a "2K" video.
- Thumbnail: a frame can be picked for an existing thumbnail too (**Pick another frame**), and the slider has previous/next frame buttons.
- Uploads follow an upload strategy instead of sending every file to every upload server: the browser uploads to one primary server and the other configured servers (upload and mirror servers alike) copy the file from there (BUD-04 mirror). The strategy (`planUpload` in `@nostube/core/upload-plan`) takes the user's first server unless another one was measured at least twice as fast, leaves out servers whose size limit the file exceeds, and uploads directly to servers known to have no mirror endpoint. When the primary fails, the next server takes over; a server that answers a mirror with 404, 405 or 501 (or blocks it) gets the file directly. A mirror timeout or server error stays a failure with **Retry**, since the copy may still finish on the server. HLS jobs plan once per job and fall back to the next server per file.
- The browser learns per server whether it mirrors, its size limit (413) and its upload speed (`lib/server-capabilities.ts`, kept 30 days, starting from the server catalog in `lib/blossom-servers.ts`). Upload and mirror errors keep their HTTP status for this.

### Fixed

- Removing a Blossom server in settings had no effect when the server was on the profile's kind 10063 list: `BlossomServerSync` re-added it on the next render, at the end of the list. It now merges the profile list only when that list changed since the last merge (fingerprint per account in localStorage, `mergeProfileServers`), comparing URLs without trailing slashes.

- Upload: dropping a file no longer fails with "Maximum 10 items allowed" when the draft list looked empty or short. Drafts older than 30 days are hidden from the list but still filled the 10 slots; they now make room for a new draft. When all 10 slots hold visible drafts, a notice says so and the upload continues without being saved as a draft.

## [0.2.82] - 2026-11-16

### Changed

- Livestream on phones: the area above the chat shows only the player and the first title line with the live status; host, buttons, zap goal and description scroll inside it, so the chat gets the rest of the screen. The zap goal moves from above the chat into that area on narrow screens.
- Live chat appearance defaults per device: phones start at 16 px without trust badges, desktop keeps 14 px with badges. Only changed settings are stored, and **Reset appearance** returns to the device's defaults.

## [0.2.81] - 2026-11-16

### Added

- Livestream chat: `@` suggests people (streamer, recent chatters, follows, then search) and sends a picked name as a `nostr:npub…` mention with a `p` tag. `:` suggests the streamer's and your own NIP-30 custom emoji (kind `10030` lists and their `30030` sets) and Unicode emoji by name (emojibase, loaded on first use); sent emotes carry `emoji` tags. A smiley button in the field opens the emoji picker, which now has search and the custom emoji sections. Chat messages render custom emoji as inline images.
- Server: `check-local-profile.mjs --offline` checks an isolated network. The browser resolves only the instance's name, opens the site signed out, and the site, a video page and the embed must render without any external request. Service workers that attach paused are resumed before their traffic is watched, and a child target that stops answering no longer hangs the check.

### Changed

- Zap goals: a live stream without a `goal` tag now shows the host's newest open goal above the chat (before, a goal only appeared when the stream named one). Ended streams show none. Profiles no longer list zap goals.
- Server docs (HTTPS and networks): mesh addresses outside the private ranges (Yggdrasil `200::/7`) get no certificate from the local CA and belong in proxy mode; the `--offline` check is documented.

### Removed

- The Impeccable design hooks for Codex and Cursor (`.codex/hooks.json`, `.cursor/hooks.json`).

## [0.2.80] - 2026-11-14

### Fixed

- The server image no longer ships the placeholder binary: the Dockerfile touches the copied sources before the release build, so cargo stops treating them as older than the placeholder build and actually links the real server.

## [0.2.79] - 2026-11-14

### Fixed

- Live streams fall back to the stream's `thumb` tag (zap.stream and compatibles) when the `image` poster fails to load: grid cards, author suggestions and the player poster try the candidates in order. The player takes a `posterFallbacks` list for this.
- The `nak-remote-signer` skill's frontmatter parses again: its `description` is quoted, so GitHub no longer reports "mapping values are not allowed in this context" for that line.

### Changed

- `nak-remote-signer` recommends `--window` in agent harnesses such as OMP, whose terminal truncates long output and wraps a narrow-pane QR code past recognition.

## [0.2.78] - 2026-11-14

### Added

- Agent skill `nak-remote-signer` for `nak`: it resolves which signer `nak` picks up (`NOSTR_SECRET_KEY` or `~/.config/nak/signer.env`), pairs it with a NIP-46 remote signer (Amber, nsec.app, nsecBunker) through a `nostrconnect://` QR code and stores the result in a mode-600 file, then shows how to call `nak` so it signs without a key on disk. Relays in the pairing code are probed first and unresponsive ones are dropped, because `nak` waits for every relay in the bunker URL. The QR renders in 53–69 terminal columns with a quiet zone that terminal trimming cannot eat.
- `nostr-video-publisher` reference for importing from YouTube (yt-dlp setup, quality gate, metadata mapping). The skill linked it before the file existed.

### Changed

- `nostr-video-publisher` treats a working `nak` signer as a precondition and defers its setup to the `nak-remote-signer` skill instead of duplicating pairing instructions; its `nak` examples load a signer from the protected file as well as from the environment.

## [0.2.77] - 2026-11-12

### Added

- Feed toggle (layers button next to the trust filter) to turn off the one-video-per-creator-per-day grouping. It applies to the home feed, the "From creators you follow" shelf and the Subscriptions page, and is remembered per browser.

## [0.2.76] - 2026-11-12

### Changed

- Category bar order: people-centred categories (Music, Social Media, Entertainment, Photography & Art, Travel & Nature) first, Technology, Politics, Nostr and Bitcoin last.

## [0.2.75] - 2026-11-11

### Added

- NIP-75 zap goals. A livestream that names a goal (`goal` tag) shows it above the live chat with a progress bar and a zap button; an author's profile lists their three newest open goals. Progress counts only zap receipts for the goal itself, verified against the goal author's lightning address, one per paid invoice, none after `closed_at`. A goal zap carries the goal's relays and, from a stream, the stream's address, so it also appears in that stream's chat. Goals cannot be created in the app yet.

## [0.2.74] - 2026-11-11

### Fixed

- A short opened from a link with relay hints (for example from the home feed) showed "Video not found" when the video was only on the author's own relays. The short page now looks the video up on the same relays as the video page: the link's hints, the author's NIP-65 relays, your read relays and the presets.

## [0.2.73] - 2026-11-10

### Fixed

- Live stream chat showed only the newest message when the stream's `starts` time was later than most of the chat. The chat is no longer cut off by a time window: it loads the newest 100 events and fetches older pages (100 each) when you scroll to the top, keeping your scroll position. Paging stops at the start of the history or after a relay error.

## [0.2.72] - 2026-11-10

### Fixed

- Swiping to the next short in the shorts player now honours the trust filter. Suggestions loaded after opening a short directly were not trust-filtered, so untrusted authors could appear one swipe in. The opened short stays first; the list re-filters when trust scores arrive without leaving the short being watched.

### Changed

- Live players no longer show a progress/seek bar. Removed the obsolete live-edge progress pinning; recorded videos retain their seekable timeline.
- Dependencies updated within their semver ranges (npm workspaces, docs, and both Rust crates).

## [0.2.71] - 2026-11-08

### Fixed

- Continue Watching and watch history retain video relay hints across reloads, so profiles available only on those relays can load their names and avatars and video/profile links keep the relay hints. Older history entries remain readable; missing historical hints are recovered when the video is opened again with a known relay.
- Opening a video no longer decodes unused Blurhash images while processing recommendations. The watch page paints before recommendation subscriptions and cached-list processing begin, with suggestion skeletons shown in the meantime.

## [0.2.70] - 2026-11-08

### Fixed

- Live chat: trust badges line up beneath each other when timestamps are shown, with slightly tighter spacing around the badge.
- Subtitles hosted on another origin than the page (any Blossom server) now load: the player fetches the VTT and hands the track a same-origin URL, since `<track>` refuses cross-origin files on a video without `crossorigin`.

## [0.2.69] - 2026-11-07

### Fixed

- Large videos whose first frame takes longer than a few seconds (for example a big `moov` header) no longer fail with "Network error": a source whose server answers keeps playing for up to 45 seconds before the player tries the next one; servers that do not answer are still skipped after 3.5 seconds.
- Watch page on mobile: tighter reaction buttons, the more-actions menu aligned right, suggestions flush with the page gutter, and long comment author names and deep reply threads no longer overflow the screen.

## [0.2.68] - 2026-11-06

### Fixed

- Rotating a playing video to landscape fills the available viewport on mobile browsers that require a user gesture for native fullscreen.

## [0.2.67] - 2026-11-06

### Fixed

- Dark-mode primary controls and destructive buttons use readable foreground/background color pairs.
- Reaction counts have descriptive, pluralized screen-reader labels, visible keyboard focus, and at least 44px touch targets.
- Trust detail badges have 44px mobile touch targets and retain a compact 24px target on larger screens.
- Guest upvote, downvote and zap actions open contextual sign-in on watch pages, shorts, profiles, live streams and comments instead of silent controls or dead-end toasts. Signing in never automatically publishes a reaction or sends a payment.
- Shorts keyboard shortcuts defer to open dialogs and focused controls, so dismissing sign-in keeps the current video open.
- Feed categories have the full row width; the source name and trust-filter state stay visible in the scrolling feed context instead of an icon-only cluster. Shorts no longer show category links that leave Shorts.
- Selected-source details and save/copy actions expand on demand, leaving a compact relay summary and a direct return to My feed.
- Search filters explain that changes apply immediately, announce matching results among loaded videos, and keep a visible return-to-results action while options scroll.
- The first trust-filter warning uses plain-language caution and recommends keeping protection on, with that choice emphasized and focused by default.
- The default dark accent uses a deeper, more saturated violet for primary controls, links and focus rings while retaining readable dark button text.
- Comment reactions, Shorts actions and zap controls use consistent 44px mobile touch targets; guest zap labels match across watch pages, Shorts and comments.
- Interaction reads batch comments and reactions by relay, preserve event-ID and address references, and reuse successful results (including empty results) for 30 seconds.
- Author relay discovery for reactions, zaps and comments runs on the publishing action instead of each viewed video; the first action waits for the author's destinations before publishing.
- The secondary trust-filter confirmation explicitly uses the page foreground color, keeping its label readable in dark mode.

## [0.2.66] - 2026-11-06

### Fixed

- Portrait and landscape video cards also use video-level blurhashes while thumbnails load and keep the placeholder behind the thumbnail throughout its fade-in.

## [0.2.65] - 2026-11-06

### Changed

- The desktop shorts player hides the header divider, search box and upload button.
- The live chat composer vertically centers single-line text while still growing for longer messages.
- The chat appearance preview reflects the trust badge toggle.
- The startup trust baseline stores shared validator names once and expands only requested authors, preserving immediate trust filtering and complete score details.
- Feed updates reuse parsed cards even when equivalent relay hints arrive in a new array; moderation still applies immediately.
- Virtual grids begin loading preview-sized thumbnails for their three upcoming mounted rows, without racing off-screen images against full-size originals.
- Feeds with prefetching request the next page 2,400px before the end instead of 1,000px, and suppress load-more calls while that prefetch is active.

## [0.2.64] - 2026-11-06

### Changed

- Page loading placeholders appear immediately during navigation instead of leaving the previous page visible.
- Long video and shorts grids render only the rows near the screen, so feeds stay smooth on desktop and mobile as more videos load.
- Going back to a feed returns to the previous scroll position even when its videos appear a moment after the page.

## [0.2.63] - 2026-11-06

### Changed

- Shorts show their controls alongside thumbnails during swipes and align the information area with the bottom safe area.

### Fixed

- The video network error lists failed source URLs and offers a retry without reloading the page.
- The mobile header slides smoothly when scrolling, matching the bottom navigation.

## [0.2.62] - 2026-11-06

### Changed

- The mobile bottom navigation slides away while scrolling down and returns when scrolling up.

## [0.2.61] - 2026-11-06

### Changed

- The iOS home-screen icon gives the logo more space on a black background.
- The mobile shorts viewer uses a cleaner navigation bar and subtler action controls.
- Shorts prepare their next video during the swipe transition to reduce the wait before playback.

## [0.2.60] - 2026-11-06

### Changed

- Home shelves align mixed-format videos, showing portrait thumbnails without cropping.
- Live chat uses compact trust badges; the trust level remains available in the tooltip and to screen readers.

### Fixed

- Live progress uses the stream's live position instead of jumping with each new HLS segment, while retaining DVR seeking.

## [0.2.59] - 2026-11-06

### Changed

- The mobile More menu scrolls on short screens, and category selections expose their state to assistive technologies.
- Android install dialogs can show mobile app screenshots from the PWA manifest.

## [0.2.58] - 2026-11-06

### Changed

- Relay browsing (#21): explicit relay entry, shareable/reloadable sources across Home, Shorts and categories, and public NIP-51 relay sets/favourites (kinds 30002/10012). Sets preview their members before connecting. Browse sources can be saved per account on this device and managed under Network settings without changing default read/write relays, NIP-65 or DVM tracking. Settings now explains its device-local routing and validates new relay URLs. The source card is compact: the relay count toggles the member list, and its actions sit beside the title (wrapping on narrow screens).
- Videos and thumbnails from FIPS mesh hosts (`http://<npub>.fips`) are allowed by the web app and embed CSP. Thumbnails skip the public image proxy, and mesh hosts are never sent to remote caching servers as source hints. Playback requires a device on the FIPS mesh; HTTPS pages may block HTTP media as mixed content.

## [0.2.57] - 2026-11-05

### Fixed

- Trust badge tooltips now substitute the percentage in translated high- and medium-trust labels instead of showing the `{{percentage}}` placeholder.
- Live-chat author links now use `nprofile` with the message's seen relays or chat relay fallbacks; zap sender links also carry chat relay hints.
- Malformed deletion coordinates for regular events (such as kind-7 reactions) no longer reject cache writes with `Kind 7 is not replaceable`; valid ID and address deletions in the same event still apply.

## [0.2.56] - 2026-11-05

### Fixed

- Anonymous first visits can show trust-filtered videos immediately using a bundled snapshot of 2,888 real Relatr author scores. The snapshot is always stale and refreshes in the background; newer cached results take precedence and successful live results replace it, including lower scores. Existing trust thresholds remain unchanged; missing scores never receive invented defaults.
- Failed trust-service connections retry without losing queued authors or leaving unknown authors loading indefinitely. Cache freshness comparisons support Relatr's Unix-second timestamps as well as ISO timestamps.
- The PWA precaches the app chunk containing the trust snapshot, keeping the baseline available after installation. The current mobile More menu includes Live for anonymous visitors.

### Added

- `npm run trust:refresh-snapshot --workspace nostube` regenerates the bundled JSON from recent video authors and real Relatr responses without credentials.

## [0.2.55] - 2026-11-05

### Fixed

- Live chat clears and focuses the message field immediately on send rather than waiting for relay confirmations. Failed messages return to an empty field without overwriting a new draft.

### Changed

- Publication status now sits behind a navbar send icon across web, desktop, chat pop-out, creator site and Studio. The confirmed/total target ratio turns red for incomplete delivery or errors; relay details and retries open only on click, never automatically.

## [0.2.54] - 2026-11-04

### Added

- Livestreams (NIP-53): **Live** at `/live` lists streams live across Nostr; `/live/<naddr>` plays a stream (public HTTPS HLS/MP4) beside an always-visible chat. Signed-in accounts send kind 1311 messages, guests read. Below the title: follow the host, zap the stream (paid to the host) and share. Zaps appear as highlighted messages only after NIP-57 verification, each invoice once. Chat settings: pop-out window, font size, name colours, timestamps, hiding your and the streamer's muted accounts, Web of Trust badges and a minimum-trust filter. Creators who are live get a LIVE tag and a "Live now" section on their profile, a LIVE badge in header search, and their stream at the top of their videos' suggestions. Blocklists, mutes and NSFW settings apply. Server-instance builds do not include it. No hosting or presence.

### Changed

- Video-page titles now collapse to two lines on desktop as well as mobile, with an accessible expand/collapse control. Long unbroken identifiers wrap within the page, and overflow detection follows resizing; switching videos resets expansion without modifying the original title.

## [0.2.53] - 2026-11-04

### Fixed

- Video-grid hover backgrounds have their top inset back: desktop thumbnails have the same 8px border above and on both sides, including Shorts. Loading placeholders use matching spacing; mobile full-bleed grids remain edge-to-edge.

### Changed

- The official moderation preset now belongs to the Nostube admin account. Saved selections and cached copies of the retired personal preset migrate to the admin default. The web app and embed fall back to the official preset when a selected preset is unavailable and has no matching cache, without overwriting other explicit selections; the admin moderation menu follows the new owner.

## [0.2.52] - 2026-11-01

### Fixed

- Subscriptions and the home page's followed-creators shelf now find videos and shorts published only on creators' NIP-65 outbox relays. Relay-list lookups are batched and shared, with a five-minute cache; persisted lists and follow hints start requests immediately. Creators are grouped by relay, each relay is queried only for its associated authors, and pagination retains independent cursors. Configured read relays remain the fallback.

## [0.2.84] - 2026-11-19

### Changed

- Publishing feedback across web, creator site and Studio reports real per-target relay confirmations, refusals and timeouts; retry reuses the signed event and targets failures only. Blossom uploads distinguish byte transfer from server confirmation and expose mirror outcomes. Studio links video publication to event/media-scoped durable outbox status and retry. Upload footer buttons retain consistent desktop height and 44px touch targets.
- Server: in Public reach, the channel profile of the managed key carries `website`: the public instance origin with instance hosting, the nsite URL (custom domain first, otherwise `https://<npub>.<gateway>`) with nsite hosting. Private reach and LAN-only instance hosting advertise none; own-identity profiles stay unchanged.
- `wss://index.hzrd149.com` is offline and no longer queried: defaults and shared loaders omit it; the server also removes it from saved relay lists on load/save and discards its old outbox jobs.
- Server/Studio mirrors: profile/index targets receive only kinds 0, 10002 and 10063, including for old or explicit outbox jobs; invalid legacy jobs are removed. nsite manifests/deletions no longer go to indexers. Newly added mirror relays receive current stored writer events after restart, without resetting prior deliveries or forwarding tracked incoming mirror copies; old media files are not backfilled.
- Security: the compromised eMudhra intermediate CAs (CVE-2026-111943, RUSTSEC-2026-0381) are no longer trusted: the desktop app's TLS stack uses `rustls-webpki` 0.103.16, the server's `webpki-roots` 1.0.10, `rustls-webpki` 0.103.16 and the underlying `webpki-root-certs` 1.0.10, and both containers ship root stores without "emSign ECC Root CA - G3" and "AAA Certificate Services" (web image: Node 24.22.1, whose root store blocks the eight intermediates; server image: `ca-certificates` at least 20250419~deb12u2, verified at build time).
- Trust scores refresh when opening a profile or the score-details dialog, even when the cached entry is still fresh. Cached scores stay visible during the request and remain the fallback if the service fails; successful results update all score displays. Ordinary badges and lists retain their existing cache behavior.
- Studio: the login is part of the studio. Besides the password, "Log in with Nostr" opens the site's login dialog (extension, private key/`ncryptsec`, bunker, Nostr Connect QR) and logs in with the bound key through NIP-98; the server's `/admin/login` page stays as the fallback. In own identity, that Nostr account (any of these methods) now signs everything, Blossom upload authorizations included, instead of only a NIP-07 extension; without one, the studio shows "Log in with Nostr". Onboarding offers own identity without an extension, binding a login key uses the same dialog, and logging out of the studio also signs the Nostr account out in that browser (nostube-server ADR 0002, addendum).
- PWA manifest (#136, #137): real 192×192 and 512×512 icons rendered from the SVG (the old 512 icon was 400×400) plus the maskable icon; `id`, `scope`, `description`, `lang`, `categories`; app shortcuts for Upload, Shorts, Subscriptions and History.
- The service worker precaches only the app shell and the start, video and shorts pages (50 entries, 5.1 MB; was 87 entries, 6.9 MB) (#138). Other route chunks are cached on first use (cache-first, `nostube-assets`); a page whose chunk cannot load shows an error with "Try Again" instead of a blank screen.
- Share target (#146): the installed Android app accepts shared video files and opens the upload flow with the file selected (after sign-in if needed); other file types are ignored.
- `web+nostr:` protocol handler (#147): `/nostr-handler` opens video, short and profile links in the app, loads `note`/kind-less `nevent` events first to route by kind, sends other content to njump.me and shows an error for invalid links.
- Sharing uses the native share sheet where available (#143), with title and the timestamped link; the dialog stays as fallback, for the embed code and as "Share via another app".
- Install hint (#144): a dismissible banner from the second visit (Android: native install prompt, iOS: "Add to Home Screen" instructions), plus "Install app" in Settings → Appearance and the mobile More menu; hidden once installed or in standalone mode.
- Installed app: persistent storage is requested once per session in standalone mode (#140), and Settings → Storage shows whether storage is persistent. A screen wake lock is held while a transcode or upload runs (#145).
- Mobile UI: consistent page insets, typography, video cards, profile headers and guest states; outline bottom navigation and larger touch targets. Existing routes, categories, filters and sign-in methods remain available.
- Mobile search uses a scrollable filter sheet with persistent Close/Reset controls and keyboard-bounded suggestions. Sharing leads with link copying, labels its destinations, and keeps timestamped embeds in a secondary disclosure; shorts use the same share dialog.
- Authentication dialogs keep safe-area margins, with same-device signer login first on mobile and cross-device QR pairing on demand. The PWA manifest adds a separate maskable icon with logo-safe padding.
- Profile pages open from a NIP-05 address too: `/p/name@domain`, `/p/_@domain` or `/p/domain` resolve through the domain's `/.well-known/nostr.json` (its relays act as the nprofile's hints; the URL stays as typed); an address that does not resolve shows the not-found page with "Name could not be resolved". The author page header checks the profile's NIP-05 once per visit and shows a check badge (`_@domain` as `@domain`) when it names this pubkey; other places keep showing the address unverified.
- Site: the instance config carries `reach` (`private`/`public`, absent: `private`; nostube-server ADR 0012). A private instance looks up the signed-in visitor's identity only on its own relays (no public indexers, no visitor outboxes); a public one keeps the indexers and NIP-65 outboxes.
- Site: the local search sits in the header as an icon next to "Sign in" instead of a box above every page. A click opens the box (focused); an empty box folds back on blur or Escape, and the results page keeps it open with the query. On a phone the open box covers the header row.
- Studio: logo/avatar and banner selection now opens a local crop editor (position, zoom and preview). Originals up to 20 MiB never upload; confirmation produces an optimized WebP (logo: at most 256×256 and 128 KiB; banner: at most 1500×500 and 300 KiB), uploads only that crop to the instance's Blossom, and activates it immediately. Favicon uploads are unchanged. In Safari, whose canvas cannot encode WebP, the crop is a PNG (logo, keeps transparency) or JPEG (banner) instead of failing with an encode error.
- Generated video thumbnails (Studio's upload still and the frame capture in Studio and the web upload) are WebP at quality 0.75 instead of JPEG 0.85 / WebP 0.85: 32–71 % smaller in tests on real thumbnails. Where the browser cannot encode WebP (Safari's canvas returns PNG), they fall back to JPEG instead of uploading a PNG. Existing thumbnails are unchanged.
- Site: the first row of the video grid loads its thumbnails eagerly with high fetch priority (the likely Largest Contentful Paint), instead of lazily.
- oEmbed (`/oembed`) follows the approved design: video responses use a fixed 640×360 player iframe with `allow="autoplay; fullscreen"`, the full author npub, provider name "Nostube", `cache_age: 600` and `Cache-Control: public, max-age=600`; unknown or non-video URLs (other pages, invalid identifiers, playlists) now return 404 instead of 400, and playlist pages no longer advertise oEmbed discovery. Documented in `DOCKER.md`
- Site: the like button only shows for signed-in visitors (a guest cannot react). "Load more" on the video grid only shows while there can be more: once every instance relay answered a page shorter than the page size, nothing older is left, so the button is gone without a click (opt-in `endOnShortPage` of the timeline loader; other timelines keep their behaviour).
- Site and Studio: optional About, Imprint and Privacy policy pages, one text per language (`site.pages`, nostube-server ADR 0005 addendum). The site links the pages that have a text in its footer and shows the text in the visitor's language, else English; Studio → Site → Pages edits them. The privacy page has a ready-made standard text in all seven languages that describes what the site and server do with visitors' data (no cookies, no tracking, what signing in, liking, commenting and zapping send where) and follows the "Visitor profiles" setting; the imprint has to be written by the operator.
- Site: the comment skeleton no longer flashes on every playback tick (the comment request restarted whenever the page re-rendered with the playhead).
- Site and Studio now support the same seven interface languages as Nostube (English, German, French, Spanish, Russian, Chinese and Japanese), including shared player controls, authentication and upload widgets. Site follows the browser language without a visitor setting; Studio offers a browser-local operator language preference. Site video descriptions start collapsed with localized More/Less controls.
- Site video actions now include timestamped share links/embeds, parsed description chapters, signed likes with relay-acknowledged counts, and Lightning zaps with invoice QR, external-wallet and WebLN payment options. Zap totals validate provider receipts. Escape closes dialogs without leaving the video page.
- Site loads the signed-in visitor's profile from public profile indexers and their NIP-65 write relays, displays `display_name` before `name`, and uses the shared avatar fallback. Video and interaction relay scopes remain unchanged.
- The public profile indexers for the site's signed-in visitor are an instance setting (`profile_relays`, Studio → Instance → "Visitor profiles"); "Local only" keeps the lookup on the instance relays. The embed served by an instance now uses only the instance relays (no event hints, public defaults or moderation preset from public relays), and the instance build's default upload server is the instance's own Blossom (nostube-server ADR 0008).
- Studio's browser-local operator language selector is now under Server → Instance instead of the header.
- Studio adds a read-only Server → Overview dashboard with authenticated live Relay/Blossom statistics: event-kind bars, SQLite size, file/storage/quota/free-disk figures and process-local upload/download/traffic counters.
- Site authentication uses a localized, brand-neutral welcome heading at every login entry point; nostu.be keeps its own branding.
- Home is now the same global-first page for everyone: category chips, "Continue watching" and "From creators you follow" shelves, then the global latest-videos feed. Logged-in users with follows no longer get the Subscriptions feed as their home page (it stays under "Subscriptions"). The separate "Explore" nav entry is gone, and `/explore` redirects to `/`
- "Subscriptions" is hidden from the sidebar, mini sidebar and mobile bottom bar while logged out; guests have no follow list. The mobile bar shows Home · Shorts · Library · More for guests
- New users get more videos: the default read relays now include `wss://relay.nostu.be` (~15k video events from ~1.2k authors back to 2018), `wss://offchain.pub` and `wss://nostr.wine`; primal and nos.lol only hold a few dozen kind 21/34235 events each, so a fresh feed used to run dry after ~340 events. Existing users keep their saved relay list
- Shorts start with sound where the browser allows it (desktop and Android once the user has interacted with the page, e.g. by clicking a short) and only fall back to muted playback when audible autoplay is blocked (`NotAllowedError`, e.g. iOS/Safari or a cold direct link); every new short retries sound unless the user explicitly muted
- Dark theme: the video page player now has a subtle glow, and while the page is scrolled to the top the header drops its background and border so the glow reaches into it. The header's backdrop blur only kicks in once the page is scrolled (on every page). Light theme: the header gets a very light gray tint (`--sidebar`) instead of the page color
- Video page uses space more tightly: smaller title (20px on desktop) with less spacing around it, a 16px gap to the sidebar (was 24px), 12px between suggestions (was 16px), and larger 16:9 suggestion and playlist thumbnails from `xl` (192×108; 256×144 on `2xl`) with titles wrapping to three lines before truncating
- NSFW content now needs an explicit 18+ confirmation: switching the NSFW filter from "hide" to "warning" or "show" opens a "Confirm your age" dialog, and an opt-in without that confirmation (including existing saved settings) counts as "hide" (`getEffectiveNsfwFilter`)
- Direct links no longer bypass the NSFW filter: video pages and shorts now also honour a video's own `content-warning` tag and NSFW platform attributes, not just the preset's NSFW author list; hidden pages show a "Content not available" notice with links to the home page and content settings instead of a blank screen
- The embed player applies the viewer's own NSFW setting (default "hide") and the moderation preset's NSFW/blocked lists, which load in parallel with the video; flagged videos show an "Open on nostube" notice, and nothing plays if the preset can't be verified. URL parameters can't loosen this, and cross-site iframes never see the viewer's settings (browser storage partitioning)
- NSFW "warning" mode no longer dead-ends on a full-screen warning: NSFW profiles open normally with blurred video thumbnails, and NSFW video pages show a blurred poster with a "Sensitive content" overlay and a "Play video" button; `ContentSafetyGate` keeps only the `hidden`/`loading` states; "show" mode no longer suppresses autoplay for NSFW-author videos
- Unified video cards across browse pages: mobile grids use square, edge-to-edge thumbnails with approximately 1px gaps between shorts; desktop grids retain rounded thumbnails and wider spacing, while horizontal shelves retain their rounded cards. Loading skeletons follow the same layout.
- Unified category bars on Home, category pages, and Shorts with neutral selection styling and 40px-high category, relay, and trust-filter controls. A right-edge fade indicates hidden categories while keeping relay/filter controls visible; the fade disappears at the scroll end or when all categories fit.
- Header branding now keeps the application name and beta tag visible on mobile, with theme-aware text colors on regular pages and white text on transparent video headers.
- Routine dependency audit: `npm audit` reports 0 vulnerabilities (no CVEs found); bumped `@cashu/cashu-ts`, `@types/react-dom`, `eslint`, `hono`, `i18next`, `lint-staged`, `lucide-react`, `mediabunny`, `nostr-tools`, and `react-resizable-panels` to their latest in-range patch/minor versions; `@vitejs/plugin-react` (6.x) and `typescript` (7.x) major upgrades deliberately deferred
- `DraftPicker`'s delete-draft test now matches the delete button's icon via `svg.lucide-trash` instead of `svg.lucide-trash-2` — `lucide-react` 1.41.0 aliases the `Trash2` icon component to the same underlying `trash` icon as `Trash`, so its auto-generated class name changed from `lucide-trash-2` to `lucide-trash`
- Routine dependency audit: fixed a moderate `qs` DoS/array-limit-bypass advisory (transitive via `@modelcontextprotocol/sdk` → `express` → `body-parser`) with `npm audit fix`, resolving `qs` to 6.16.0; `npm audit` now reports 0 vulnerabilities; bumped `@cashu/cashu-ts`, `@types/node`, `eslint-plugin-react-refresh`, `globals`, `hls.js`, `i18next`, `lucide-react`, `mediabunny`, `nostr-tools`, `react-hook-form`, `react-i18next`, `react-router-dom`, and `typescript-eslint` to their latest in-range patch/minor versions; `@vitejs/plugin-react` (6.x) and `typescript` (7.x) major upgrades deliberately deferred
- `decryptNcryptsec` now passes an explicit unlimited length to `bech32.decodeToBytes` (matching the existing unlimited `bech32.encode` call), fixing NIP-49 `ncryptsec` decoding after `@scure/base` 2.4.0 started enforcing the default 90-character bech32 length cap on decode
- `useImageCascade` races the proxied thumbnail against its raw source: if the imgproxy preset/insecure request hasn't loaded within 900ms, the raw image is shown immediately while a hidden preloader keeps waiting for the proxied one in the background and swaps it back in once ready (already warm in the browser cache). Fixes a 2-3s skeleton-to-thumbnail delay on the home grid introduced by the unauthenticated-preset thumbnail switch, caused by per-image on-demand imgproxy transcoding with no fast bypass for slow origins or a degraded proxy
- Infinite scroll paging delay reduced from ~5s to ~300ms — early-complete now watches the processed video list instead of raw events; `loading` and `subscriptionActive` are released as soon as the first new videos appear in the rendered grid rather than waiting for relay EOSE or a safety timeout; relay request timeout reduced from 5 s to 2 s as a fallback for silent relays; `next()` uses refs for `loading`/`exhausted` so its callback reference is stable and the re-subscribe loop that caused the previous OOM fix cannot recur
- Image thumbnails, profile images, video posters, embeds, and preloads now resolve directly against imgproxy's fixed preset routes (`GET /v1/preset/{preset}/{sha256}[.{ext}]`) — no signing, authentication, mint request, batching, or expiry-aware caching; the previous NIP-98-authenticated `/v1/mint` flow is removed entirely; a personal, browser-local imgproxy endpoint can still override Nostube's built-in default; every preset request now includes the source Blossom server's bare hostname as an `xs` hint (derived from the media URL itself, no scheme) and, where the author's pubkey is known, an `as` hint for a relay-side server-list fallback
- `RichTextContent`'s inline image rendering (comment bodies, video/note descriptions, profile bios) now threads the rendering event's author pubkey through `CollapsibleText` as the `as` hint for preset thumbnail requests — wired from the comment author, video author, current user (for own notes/drafts), or viewed profile's pubkey at each call site
- Non-Blossom image and video URLs (arbitrary source URLs without a matching hash) now proxy through imgproxy's legacy unsigned `/insecure/f:webp/q:.../rs:.../plain/<url>` route, mirroring the same three preset output shapes (`feed-preview-v1`, `profile-avatar-v1`, `embed-card-v1`) as the Blossom-hash preset route; `useImageCascade` picks the route per source (preset for Blossom hashes, insecure directives otherwise) and falls back to the raw URL if the proxied request fails, same as the existing Blossom fallback; `VideoPlayer`'s poster and the embed player's content-warning poster now go through this same cascade instead of a one-shot preset lookup with no fallback
- Security: fixed the low `serialize-javascript` XSS advisory by raising the npm override to `^7.1.2` (transitive via `vite-plugin-pwa` → `workbox-build` → `@rollup/plugin-terser`) and regenerated the lockfile so `@tailwindcss/oxide-wasm32-wasi`'s bundled packages — including `@emnapi/core` and `@emnapi/runtime` — are recorded for clean Linux `npm ci` installs
- Security: `npm audit` reports 0 vulnerabilities. `@modelcontextprotocol/sdk` is raised to 1.32 (GHSA-6qxp-vccf-f47h, OAuth credentials sent to a server-chosen authorization server), `source-map-js` to 1.2.2 (GHSA-68fv-2mgg-jv7q), and `vite-plugin-singlefile` is gone: its `micromatch` → `braces` chain (GHSA-vfj7-8cjw-p6xm) has no patched release. The embed build (`vite.embed.config.ts`) now inlines its entry script and stylesheet into `embed.html` with its own small plugin, next to the existing CSP hashing

### Fixed

- Uploads no longer publish duplicate `image` entries in the video's `imeta` tag when a Blossom server appears multiple times in the upload/mirror lists: each distinct server and hash is listed once (case, default port and `/hash` vs `/hash.ext` variants of the same blob collapse to the first URL), while different servers and different images keep their entries.
- A new version no longer reloads the page during an upload or browser transcode (#139): the stale-chunk and instance-config reloads are deferred and a notice offers "Reload now"; without running work the silent reload is unchanged.
- "Clear cache" deletes only the Nostr event cache, trust scores and playlist validation verdicts (#141); play positions, unsent view events and the service-worker precache survive, so the app still loads offline. The duplicate cache settings section is gone.
- Pending view events are sent as soon as the browser comes back online (#142), not only on login or when the tab becomes visible.
- iOS standalone shorts paint their measured full-screen media surface as an absolute layer instead of a fixed layer, avoiding WebKit's clipping to the shortened standalone viewport. Media controls keep their contrast in both themes and adapt to landscape; the back control also remains available while loading or when content is unavailable.
- Appearance settings show the effective base language for regional browser locales. Video descriptions honor their configured collapsed line count, exact publication/update dates remain available, and same-looking relative dates are not duplicated.
- Dark theme: the navbar no longer flashes light on load or reopen (#112). The theme was only applied in a `useEffect`, after React's first frame had already been painted with the light `:root` colors. A blocking same-origin script (`public/theme-init.js`, CSP-compatible) now sets `.light`/`.dark` and the saved palette's colors on `<html>` before first paint; `ThemeProvider` stores the palette's CSS variables (`nostube-theme-vars`) for it. In "System" mode an OS scheme change now also switches the `.light`/`.dark` class, not just the palette colors
- QR (`nostrconnect://`) and bunker (`bunker://`) logins survive a page reload (#22). Boot no longer repeats the NIP-46 `connect` handshake, which remote signers reject (single-use bunker secret, and QR logins never had one) or never answer while offline, so the account was dropped from storage on reload. The stored session (client key, remote signer, relays) resumes immediately and signing requests go straight to the remote signer.
- Site search no longer stalls after the first page of the catalog: it loaded the next page when the loading flag turned off, but a page that started and finished within one render batch (e.g. served from a cache, or a fast relay on a busy machine) never showed the flag, so the search kept showing skeletons. `useTimeline` now counts finished pages (`pagesLoaded`) and the search pages on that count
- Browser conversion (studio upload and the web app's MP4/HLS transcode) no longer publishes silent videos: when the browser cannot decode the source audio (e.g. AC-3 in Chrome) or encode any audio codec the container holds, mediabunny drops the track and the conversion went ahead without it; it now stops with a clear error
- Studio: files whose MP4 would exceed 4 GiB (the in-memory buffer's and the server's per-file limit) are refused before converting instead of failing at the end, and conversions that need about 2 GB of memory or more say how much next to the file (measured peak: about 4.5× the output)
- Home, category pages and Shorts now use matching horizontal insets for category navigation and video grids; Home headings align with desktop thumbnails, and Shorts no longer adds an extra desktop gap below the category bar. Mobile videos remain edge-to-edge, and loading skeletons keep the same spacing.
- Category navigation no longer has a bottom divider and provides a consistent 16px gap before page content, including loading skeletons. Home shelves use tighter section spacing without stacking extra padding above "Latest videos"; horizontal alignment is unchanged.
- Home, Shorts, category and hashtag feeds no longer flicker between skeletons and "No videos found" on a cold load: while trust scores were still loading the trust filter hid every video, the empty grid exposed the infinite-scroll trigger, and each `loadMore` showed skeletons again (≈8 cycles and ~2.4k events before anything appeared). `useTrustFilter` now reports `pending` while nothing passes and scores are unresolved, which the pages treat as loading; `useTimeline` also stays `loading` while its subscription is open and no event has reached the store yet
- Home, Shorts and Subscriptions feeds load past the second page again: `useTimeline` asked for more with an `{ until }` window, which applesauce's backward loader ignores, so after one accidental extra page the feed stopped and showed a jump from recent videos to months/years old ones. `getTimelineLoader` now pages every relay (and the cache) from its own cursor, and each call completes once all sources answered (EOSE, idle timeout, or error), so pages finish without the 5s settle wait; a relay that errors no longer kills the whole feed, and deletion events (kind 5) no longer drive the cursor (primal was paged ~60 times through deletions)
- Category and hashtag pages, `useNostrQuery` consumers (presets, user relays, zaps), video suggestions, shorts suggestions, search, playlist details, global playlists and liked/zapped lists no longer depend on a `complete` that never fired: the getTimelineLoader-based ones get it from the new loader, the one-shot `createTimelineLoader` sites now use `pool.request`; the unused `useTimelineLoader` hook is removed
- The light theme's page background was dark: the white-flash guard in `index.html` (an inline `background-color` on `<html>` plus an unlayered `body` rule) beat the theme's layered `bg-background`, which only went unnoticed because other surfaces paint their own background; the guard now only applies until the theme class is set
- Video comments no longer stay in the skeleton state forever: `VideoComments` loaded comments through a paging `createTimelineLoader`, whose observable never completes, so `isLoadingComments` was never cleared; comments and reply lookups now use `pool.request`, which completes at relay EOSE (or the pool's idle timeout)
- NSFW videos using HLS no longer autoplay behind the "Sensitive content" overlay in warning mode: `useHls` ignored the player's `autoPlay` flag and started playback as soon as the manifest loaded, which also dismissed the overlay
- The shorts player no longer plays flagged shorts: in warning mode the active short waits for "Play video", and in hide mode flagged shorts are left out of the feed and a direct link shows the "Content not available" notice
- Pages no longer break for good after a deploy: the stale-chunk auto-reload was limited to once per browser session, so a second deploy left lazy routes (e.g. Settings) failing with "Failed to fetch dynamically imported module"; it is now rate-limited to one reload per 30 s. The server (and the Vercel rewrite) also answers missing `/assets/*` files with 404 instead of the HTML app shell, which browsers rejected as a module script (`text/html` MIME)
- The personal image proxy URL field could not be typed: trailing slashes were stripped on every keystroke, turning `http://…` into `http:…`; the value is now stored as typed and normalized where it is used

### Removed

- `/runtime-env.js` and `window.__RUNTIME_ENV__` (`RUNTIME_RELAYS`, `RUNTIME_BLOSSOM_SERVERS`, `RUNTIME_APP_TITLE`, …): no client code ever read them, so they configured nothing; instances configure the app through `/api/config` in the instance build instead. `.env.example` and the test-stack's runtime-env smoke checks are gone with them

### Added

- Web and Studio now share upload widgets for tag entry, file selection, content warnings, language selection, thumbnails, and subtitles. Studio supports custom/frame/URL thumbnails and multiple caption files through its existing instance-only upload pipeline; both apps convert SRT to native-playable WebVTT before publishing caption tags.

- Instance build for nostube-server (`npm run build:instance` → `dist-instance/`, `VITE_INSTANCE_BUILD=true`): loads `GET /api/config` (strict contract v1) before any relay pool or loader exists, keeps the last good config for unreachable/5xx, and stops with an error screen on 404, an invalid body or an unknown version; a changed `revision` (checked on tab focus and relay reconnect) reloads the page. The config is laid over the saved settings, never saved: video queries only go to `videoSources` and only for `creators` (also enforced in the relay pool and event store), `interactionRelays` replace the hardcoded profile/zap/indexer/publish relays, the pool connects to no other relay, uploads go only to the instance's own Blossom, `/` opens the start creator's profile, and the trust filter, preset gate, image proxy, view tracking, DVM and media discovery, hosted search and dicebear avatars are off. The nostu.be build never requests `/api/config`
- Settings → Network → "Service endpoints" with the search service URL and personal image proxy URL fields; both lived only in the unused `GeneralSettingsSection`, which was never rendered and has been removed
- `VITE_NSFW_SAFETY` build-time switch (`off` disables the 18+ confirmation and the embed's NSFW gate) for self-hosted deployments; nostube's own deployment keeps it on
- Contribute variant flow — video pages can now re-encode an existing MP4 source in the browser, upload generated MP4 variants to selected Blossom servers, publish kind 1063 announcements, and merge discovered contributed variants into the player quality list
- HLS audio renditions are now tracked as separate streams throughout the upload pipeline: `HlsVariantStream` gains `type` and `language` fields; `browser-transcode-upload-manager` parses `#EXT-X-MEDIA:TYPE=AUDIO` entries from the master playlist, includes their segments in the upload segment grid, and pushes audio entries into `hlsVariants`; `VideoVariantsTable` renders audio rendition rows (with music icon, language column, "Audio Rendition" badge) separately from video variant rows
- Upload wizard now runs browser transcode/upload in the background while users fill details: the six-step flow is consolidated into Source, Details, and Review screens with a processing rail, readiness checklist, auto-generated thumbnails, and preserved draft/deep-link behavior
- Mute user from comment dropdown — "Mute user" option in comment burger menu adds the author's pubkey to a localStorage mute list; muted users' comments are hidden in video comment threads and their videos are excluded from all feeds via the same `useReportedPubkeys` filter used for preset-blocked and illegally-reported pubkeys

### Changed

- Updated all dependencies to latest compatible versions: applesauce-\* 5.x→6.x, blossom-client-sdk 4.x→5.x, @hono/node-server 1.x→2.x, hls.js, nostr-tools, react, react-router-dom, tailwindcss, and many others; TypeScript stays on 5.9.x and Vite on 7.x due to transitive dependency constraints
- Routine dependency audit: `npm audit` reports 0 vulnerabilities; bumped `@testing-library/react`, `@types/node`, `eslint-plugin-react-refresh`, `hono`, `lint-staged`, `lucide-react`, `mediabunny`, `react-intersection-observer`, and `terser` to their latest in-range patch/minor versions; `@vitejs/plugin-react` (6.x) and `typescript` (7.x) major upgrades deliberately deferred
- Migrated to applesauce v6 API: replaced `FactoryProvider`/`FactoryContext` with `ActionsProvider`/`ActionsContext` and `ActionRunner`; replaced `BlossomClient.createUploadAuth/createDeleteAuth` with standalone functions; updated `relayPool.req()` subscriber to handle `GroupReqMessage` (type-discriminated messages)
- ESLint config now explicitly lists only classic react-hooks rules (`rules-of-hooks`, `exhaustive-deps`) instead of spreading `recommended`, avoiding unintended React Compiler rules from eslint-plugin-react-hooks v7.1.1
- Vitest now excludes `.claude/` and `.worktrees/` directories to prevent picking up test files from git worktrees

### Changed

- Video debug dialog merges "Blossom Server Availability by Variant" and "HLS Stream" into a single tab view — HLS m3u8 variants are removed from the server-availability tab list; each HLS master playlist gets its own "HLS Stream" tab showing the full stream tree with per-node server checks

### Added

- HLS stream tree in the video debug dialog — for events with an HLS master playlist, a new section shows a two-column layout: left side is a tree of master → variant streams (lazy-fetched on expand) → init fragment + collapsible segment list; right side shows a direct HEAD check + per-configured-Blossom-server availability for the selected node

### Fixed

- URLs with a hash-looking filename nested under subdirectories are no longer mistaken for Blossom blobs — per the Blossom spec a blob lives directly at the server root (`/{sha256}[.{ext}]`), so e.g. `https://bbs.kawa-kun.com/media/2f/ff/ed/<hash>.webm` is an ordinary CDN URL and now routes through the imgproxy `/insecure/` directive route instead of the hash-preset route (which 404'd because the path prefix isn't a content hash)
- Grid thumbnails no longer regress from a loaded image back to a skeleton — `useImageCascade`'s 900ms proxied/raw race timer kept running after the proxied thumbnail had already decoded (its `onLoad` was a no-op), so every card in a grid flipped its `src` to the raw source 900ms after mount: a full-grid re-fetch storm (rate-limited on large shorts grids) plus a visible loaded-image → placeholder regression. `onLoad` now records the decoded candidate, which cancels the race, keeps the raw image on screen once it wins, and exposes `loaded`/`loadedSrc` so `VideoCard` and `VideoSuggestions` keep painting the last decoded thumbnail while the next candidate loads instead of dropping to blurhash/skeleton. Racing is also opt-out (`race: false`) and disabled for non-`priority` (lazy, off-screen) cards, whose `<img>` has not started fetching — measured on a 91-short profile grid: 297 → 86-164 image requests, and 32 painted thumbnails that previously vanished at ~2s now stay painted
- SmartHomePage no longer flashes `HomePage` before swapping to `SubscriptionsPage` on every hard reload for logged-in users — the route now waits for the kind-10020 follow set load (`followSetLoaded` from `useFollowSet`) before choosing a child page, eliminating the double thumbnail-grid fade-in (grid mounts once with the chosen page instead of mounting twice with two different timelines)
- Extracted `PageLoader` to `@/components/PageLoader` so `SmartHomePage` can reuse the same skeleton as the Suspense fallback; transition between Suspense fallback and the gate's own loader is visually seamless
- Contribute-variant dialog now reads its Blossom server list directly from `useAppContext` (config.blossomServers) instead of taking a `blossomServers` prop — the dialog and the NosTube settings stay in sync automatically; previously the dialog received a snapshot of the config at VideoPage render time, so newly added servers didn't appear without a re-mount
- Inline add-server UI in the contribute-variant dialog — an input + "Add" button below the server list lets users add a new Blossom server right from the dialog (writes to config.blossomServers, auto-selects the new server for the current contribution, validates against the blocked-server list and duplicates); a "Manage in settings" link opens `/settings/network#blossom` in a new tab for advanced editing (tags, removal)

- Video page blank (left side dark / not rendered) for events whose only video source is an HLS master playlist — `application/vnd.apple.mpegurl` was excluded by a `startsWith('video/')` filter in `processEvent`, so `video.urls` came out empty and the player returned `null`; HLS MIME types and `.m3u8` URLs are now accepted as valid video variants
- HLS variants no longer filtered out by the codec-compatibility layer on Chrome/Firefox — `canPlayType('application/vnd.apple.mpegurl')` returns empty string on non-Safari browsers (hls.js handles them), so the check now short-circuits to `true` for both `application/vnd.apple.mpegurl` and `application/x-mpegurl`

### Added

- Split publish button on the upload review step — the left side publishes as before; the right chevron opens a dropdown with a checkbox per configured write relay so users can target specific relays; button label updates to "Publish to N relays" when a subset is selected; falls back to a plain button when only one relay is configured

### Changed

- HLS segment and variant playlist uploads now run 2 at a time instead of sequentially — reduces total upload time roughly in half for typical streams

### Fixed

- HLS upload progress now shows uploaded / total MB alongside the file count ("3/42 files · 12.4 / 148.2 MB") — `uploadedBytes` and `totalBytes` were already tracked but not displayed

- Deleting a draft with HLS media now removes all uploaded files (segments, init fragments, variant playlists, and master playlist) from Blossom servers — previously only MP4 uploads were deleted because HLS blobs were not stored in the draft; all HLS blobs are now saved to `uploadedBlobs` during upload

- HLS browser transcode now uses HEVC for higher-resolution streams and H.264 only for the lowest stream — previously all HLS streams were encoded as H.264; the resolution picker now shows the correct codec label per stream, and the hint text reflects mixed-codec output when HEVC is supported

### Added

- Browser transcode UI now has a format toggle (MP4 / HLS Adaptive) and per-resolution checkboxes; selecting HLS encodes all checked resolutions into one adaptive multi-bitrate stream (H.264); selecting MP4 produces one file per resolution; default pre-selects the highest available resolution plus 480p fallback
- HLS preview button in the upload flow — after a browser HLS transcode and Blossom upload complete, a "Preview HLS" button appears that opens a player dialog (hls.js on Chrome/Firefox, native on Safari) showing the uploaded master playlist; makes it easy to verify the stream before publishing
- Play button in the HLS Streams header row of the video variants table — previews the master playlist directly, complementing the per-variant play buttons on each stream row

### Fixed

- HLS master playlist URL is now included in the published video event — the `inputMethod` was incorrectly set to `'file'` with empty `uploadedBlobs`, so `buildImetaTag` couldn't find the URL; changed to `'url'` so the master playlist is written to the `imeta` tag; master playlist URL is also logged to the console for debugging
- HLS upload progress bar now shows immediately at 0% when upload starts and displays file count (X/Y files) and percentage label next to the bar; previously the bar only appeared after the first segment completed and had no label, making progress invisible
- HLS upload progress bar now handles relative segment paths generated by mediabunny — variant playlists that reference segments as relative filenames (e.g. `segment-0.m4s` inside `variant-0.m3u8`) are correctly rewritten to absolute Blossom URLs; previously only full paths were matched, leaving the rewritten playlists with broken segment references
- Added dev-mode logging of raw and rewritten m3u8 content to aid debugging of HLS output
- HLS segment and init-file uploads now use `video/mp4` MIME type — mediabunny may emit `video/iso.segment` for CMAF segments which some Blossom servers reject; normalised to `video/mp4` in the upload pipeline
- `uploadFileToMultipleServersChunked` now throws the first server error when all uploads fail instead of silently returning an empty array; surfaces the real failure reason (e.g. auth error, CORS, server rejection) rather than a generic "Failed to upload" message
- Chunked upload fallback now triggers for **any** chunked-upload failure (previously only "does not support PATCH" and CORS errors); a `401` on PATCH now retries with a regular PUT, fixing HLS segment uploads to servers like `almond.slidestr.net` that accept PUT but return 401 for PATCH
- Regular PUT (BUD-01/02) is now the default upload method; BUD-10 PATCH chunked upload is only attempted for files > 100 MB where resumability is actually beneficial — fixes unnecessary PATCH auth failures for small files like HLS segments and init fragments
- Authorization tokens reverted to standard Base64 (with `=` padding) — BUD-01/NIP-98 require plain Base64, not Base64url; the earlier "Base64url without padding" change caused `Unauthorized: Failed to decode base64: Invalid padding` errors on all Blossom servers
- `uploadFileToMultipleServersChunked` now accepts a `skipExistenceCheck` option; HLS segment/init/playlist uploads set it to `true` since those files are freshly generated and cannot already exist — eliminates one HEAD request per file

- Browser transcoding UI now automatically selects "Keep original" when the source video is already optimised or no high-resolution transcode variants are produced; ensures the original video is always preserved as the primary source when no conversion is needed
- No loading indicator during Blossom upload when server does not support chunked uploads (BUD-10) — fallback regular upload never called `onProgress`, leaving the UI showing nothing between dropping the file and the upload completing; now shows a spinner with "Uploading…" text whenever `uploadState === 'uploading'` and no chunk progress is available yet

- Page crash (OOM / "Aw, Snap") when scrolling through 700+ videos on a profile page — the early-complete timer (500 ms) was setting `loading=false` while the relay subscription was still open; `useInfiniteScroll` immediately re-triggered `loadMore`, canceling and restarting the subscription in a tight loop, opening hundreds of WebSocket connections and exhausting browser memory; fixed by tracking `subscriptionActive` separately from `loading` and blocking re-triggers while the subscription is still running

### Added

- In-browser video transcoding before upload - when a file is dropped, NosTube probes the source codec, resolution, and bitrate, then offers to optimise it in-browser via WebCodecs/mediabunny before uploading to Blossom; produces an HEVC 1080p primary and H.264 480p fallback by default, remains skippable, uses a 15 Mbps re-encode threshold for compatible codecs, and falls back to direct upload when WebCodecs is unavailable
- DVM selector UI — when multiple transcoding DVMs are available, clicking "Create Selected" now shows a card list of available services with hardware type, estimated time per resolution, queue depth, and price; user can pick one before starting, or let the auto-selector choose the lowest-queue DVM when only one is present
- Structured progress parsing in `UploadManagerProvider` — reads `phase`, `speed`, `queue_position` tags from kind 7000 DVM feedback events (with fallback to string-detection for older DVMs); `speed` and `queuePosition` now exposed in `TranscodeProgress`
- DVM capability parsing in `useDvmTracker` — kind 31990 announcements now populate `hardware`, `speeds`, `maxConcurrent`, `queueLength`, `codecs`, and `rate` on `TrackedDvm`; auto-selection picks the DVM with lowest queue length
- `preferredDvmPubkey` parameter on `startTranscode` in `UploadManagerProvider` and `useDvmTranscodeManager` — pass a DVM pubkey to skip auto-selection and send a directed NIP-90 request to that specific service
- Payment flow for paid DVMs — `DvmPayment` component shown when a DVM sends a `payment-required` bid; supports Cashu wallet (selects existing proofs at the DVM's mint) and NWC (mints fresh tokens via Lightning then sends); payment event published as kind 7000 with Cashu token; `onPaymentRequired` callback threads from `startTranscode` through `processResolution` to the UI layer; `DvmTranscodeAlert` wires the callback and interrupts all other states to show the payment card until the user pays or cancels
- Context-aware transcode recommendation message — idle state of the transcode alert now shows a specific reason based on the video's codec (e.g. "Your video uses AV1, which isn't supported on all devices") or resolution (e.g. "Your video is 4K — most viewers watch at 720p or lower")
- DVM heartbeat monitor — during active transcoding, checks every 30s for DVM silence; warns after 90s and rejects the job with a user-friendly error after 3 minutes of no response

- Trust score badge (TrustBadge component) — shows a colored shield icon with score percentage next to usernames, with tooltip showing trust level (High/Medium/Low)
- Trust badge displayed next to comment author names in comment threads
- Trust badge displayed next to author display name on profile pages
- Trust badge displayed next to video author name on video page
- Trust badge displayed next to each user in the profile Following tab
- Clickable trust badges — clicking any trust score badge opens a dialog with full score breakdown including social distance, distance weight, and individual validator scores with descriptions
- IndexedDB caching for trust scores with 24-hour TTL — scores persist across page reloads and sessions
- Batched trust score requests — collects pubkeys over a 300ms window and fetches in groups of 50, so rendering 100 comments triggers 2 network requests instead of 100
- Two-tier trust score cache — in-memory Map for instant synchronous reads backed by IndexedDB for persistence
- NosTube user level system in trust score dialog — RPG-style ranks (Novice >0%, Apprentice >20%, Adept >50%, Master >75%, Grandmaster >90%) with colored progress bar and tier markers, replacing the plain global score percentage
- Trust badge tooltips now show RPG level name instead of High/Medium/Low
- Trust score filter on explore, category, and hashtag pages — small shield toggle button (green outline when active) hides videos from authors with personalized trust score below 40% or global NosTube score below 20%; enabled by default, click to toggle off and see all videos
- Reusable `useTrustFilter` hook and filter button — extracted from HomePage for consistent trust filtering across all feed pages
- Trust score filter on video recommendations sidebar — always on for logged-in users, same thresholds as explore (personal >= 40%, global >= 20%)
- Trust scores available when logged out — uses an ephemeral key so explore page filtering and recommendations work for anonymous visitors
- Per-relay timing logs in dev mode (`[relay] ⚡`, `✅`, `⏱ TIMEOUT`) on `relayPool.request` to diagnose slow relay response times
- Brand SVG icon components (`YoutubeIcon`, `InstagramIcon`, `TwitterIcon`, `FacebookIcon`) in `src/components/icons/brands.tsx` to replace removed lucide-react brand icons

### Changed

- Trust score filter now whitelists authors in the user's media follow set (kind 10020) — followed creators always pass the filter on explore, category, hashtag, and recommendation pages
- Hashtag page queries now search lowercase, Capitalized, and UPPERCASE variants of the tag — catches videos tagged with any casing convention
- Trust score cache uses stale-while-revalidate — always returns cached values instantly, refetches expired entries in the background; stale entries kept up to 7 days
- Contribute transformation alert requires author global NosTube score ≥ 20%; mirror to blossom alert requires ≥ 10%
- NSFW content filter in settings is locked to "Hide" when user's global NosTube trust score is below 20% or unavailable — shows info banner explaining the restriction
- NsfwTrustGate — automatically resets `nsfwFilter` config to "hide" on login or account switch when global trust score is below 20% or unavailable, so the filter is enforced even if a previous session stored a different value
- Moved broadcast button inline with the relay list in the debug dialog instead of a separate section
- Upgraded all dependencies to latest compatible versions; major upgrades include lucide-react 1.x, nostr-idb 5.x, react-dropzone 15.x, i18next 26.x, react-i18next 17.x

### Fixed

- Infinite scroll pagination no longer waits for all relays to finish before showing new results — `useInfiniteTimeline` now sets `loading=false` 500ms after the first event arrives, so results from fast relays appear immediately; slow relays continue streaming in the background and are re-queried correctly on the next page load
- Notification polling loop — `useNotifications` and `useZapNotifications` were depending on the `user` object in their polling `useEffect`, but `useCurrentUser` creates a new object reference on every render; switching to `user?.pubkey` (a stable string) stops the effect from re-triggering after each fetch completes
- Removed `ditto.pub/relay` from the default preset relay list — it was consistently taking 5+ seconds to send EOSE, blocking the Subscriptions and Explore page load for all users; all other preset relays complete in under 600ms
- Trust scores not loading — ContextVM relay changed to `wss://relay.contextvm.org` (was using wrong relays that couldn't reach the server)
- Trust score response parsing — server returns data in `structuredContent.trustScores` but parser only checked `content[].text`; now supports both formats
- Trust scores not appearing after login — pubkeys requested before login were silently dropped; now flushes pending batch when private key becomes available
- Trust scores not resetting on account switch — in-memory cache, IndexedDB, and ContextVM connection are now cleared only when switching between logged-in accounts; logout preserves cached scores so the ephemeral key can continue serving requests
- Trust score batch size reduced from 50 to 20 pubkeys per request — NIP-44 encrypted responses with 50 scores exceeded the 65535-byte plaintext limit, causing server-side encryption failures
- Trust scores resetting on every re-render — `useTrustScoreProvider` depended on the `user` object reference (new every render) instead of `user.pubkey` (stable string), causing all caches to clear on any config change
- NSFW filter locking to "hide" for high-score users — `isLoading` was false before the first fetch fired, so `globalScore === null` was treated as "unavailable" instead of "loading"; NsfwTrustGate and settings now wait for scores to finish loading before deciding whether to lock

## [0.2.29] - 2026-03-10

### Added

- Broadcast button in the video debug dialog — re-publishes the event to all user relays, default relays, and seen relays

## [0.2.28] - 2026-03-10

### Added

- Default video quality setting in General settings — choose between "Mid quality (720p)" (default) or "Highest available"; player remembers your preference across sessions

## [0.2.27] - 2026-03-10

### Fixed

- Blank pages after deployment caused by stale cached chunks — service worker no longer serves `index.html` for missing `/assets/` files, and a global error handler auto-reloads once on chunk load failures

## [0.2.26] - 2026-03-10

### Added

- Codec selection per resolution in DVM transcode card — each resolution shows a toggleable H.264/H.265 pill
- Default transcode variants changed to 720p H.265 + 360p H.264

### Changed

- Progress log now appears inside the active variant section instead of below all variants
- Transcode progress bar color changed from primary/purple to blue to match the alert theme

## [0.2.25] - 2026-03-10

### Changed

- DVM activity window increased from 10 to 30 minutes so announcements are detected more reliably

## [0.2.24] - 2026-03-10

### Changed

- DVM transcode card now always shows when a DVM is available, regardless of video resolution or codec — allows creating additional resolution variants for any video

## [0.2.23] - 2026-03-10

### Changed

- Embed thumbnail resolution now validates each candidate URL with HEAD requests, tries all `thumb`, `image`, and imeta `image` entries, and falls back to the author's blossom server list (kind 10063) if none are reachable

### Fixed

- Missing thumbnail in social media link previews — `og:image` and `twitter:image` now always present, falling back to the NosTube logo (`og-image.png`) when the video event has no thumbnail
- `og:image` and `twitter:image` not using video thumbnail — server-side meta extraction now reads `image` fields from imeta tags (where thumbnails are stored), not just standalone `thumb`/`image` tags
- Transcode progress view switching from structured multi-variant display to single-line view after ~1 second — stale React closure in DVM feedback handler was losing `resolutionQueue`, `completedResolutions`, and `statusMessages`; now uses `tasksRef` for fresh state in async subscription callbacks

## [0.2.22] - 2026-03-08

### Changed

- Server-side OG meta tag injection now applies to all requests (browsers and bots alike), removed browser-exclusion logic from both Vercel edge and standalone Hono server

## [0.2.21] - 2026-03-08

### Added

- Search bar now accepts npub/nprofile identifiers — pressing Enter navigates directly to the profile page
- Search bar now accepts hashtags (e.g. `#bitcoin`) — pressing Enter navigates to the hashtag page

### Fixed

- Follow import dialog flashing briefly on page load — now waits for the kind 10020 follow set query to complete (EOSE) before deciding whether to show the import prompt

## [0.2.20] - 2026-03-08

### Added

- Re-enabled OG meta tags, Twitter Player Cards, and oEmbed for video pages using Vercel Edge Runtime — bots get injected meta, browsers get the unmodified SPA
- Edge-compatible nostr relay fetching (`api/_nostr.ts`) with 5s timeout and graceful fallback to SPA on any failure

### Changed

- Subscription/home page auto layout now shows 2 rows of long-form videos per 1 row of vertical/short videos (was 1:1 interleaving)
- Reduced ESLint warnings from 86 to 35 (remaining are `no-explicit-any` in mp4box-atoms.ts/Mp4DebugPage.tsx): replaced `any` with proper types across 14 files, fixed 20 `react-hooks/exhaustive-deps` warnings, suppressed 9 `react-refresh/only-export-components` in context/provider files; removed `noInlineConfig: true` from ESLint config to allow inline directives
- Refactored embed server code: `api/_nostr.ts` now imports shared `decodeIdentifier`, `fetchEvent`, `parsePageUrl`, `buildPageUrl` from `server/nostr.ts` instead of duplicating them; oembed URL parsing extracted into reusable `parsePageUrl` helper
- BUD-11 compliance: authorization tokens now use Base64url encoding without padding (instead of standard Base64) as required by the spec
- BUD-11 compliance: all upload, mirror, and delete auth tokens now include `server` tags scoped to the target domain, preventing token replay on other servers
- Mirror operations now create per-server auth tokens instead of reusing one unscoped token across all servers
- Reduced ESLint warnings from 131 to 86: wrapped `use$() ?? []` fallbacks in `useMemo` to stabilize deps (12+ hooks/components), fixed `prefer-const`, removed dead `eslint-disable` comments and unused `discoverDvm` callback, fixed `consistent-type-imports`, wrapped `signer` conditional and `getEffectiveMode` in memoized hooks

### Fixed

- oEmbed discovery URL in `<link>` tag contained a doubled naddr identifier because Vercel rewrites append matched path params as query parameters — now constructs canonical page URL from known parts instead of using `request.url` (fixed in both Vercel edge and standalone Hono server)
- Embed URLs in OG/oEmbed meta tags used `#` fragment instead of `?v=` query parameter, so the embed player couldn't read the video ID
- Author page not showing latest videos due to stale IDB cache — added 4-hour TTL filter to `cacheRequest` so timeline loaders always fetch fresh data from relays

## [0.2.19] - 2026-03-07

### Changed

- Disabled Vercel serverless routes (`/v/`, `/short/`, `/playlist/`, `/oembed`) — function kept timing out despite multiple fixes; routes now fall through to SPA

## [0.2.18] - 2026-03-07

### Added

- Social media embed support: Open Graph meta tags, Twitter Player Cards, and oEmbed endpoint for rich video link previews on Twitter/X, Discord, Slack, WhatsApp, Telegram, etc.
- Hono server layer (`server/`) that injects meta tags for crawler bots while serving the unmodified SPA to regular users
- `/oembed?url=...` JSON endpoint for oEmbed-compatible consumers (WordPress, Medium, etc.)
- Standalone server mode (`npm run server:dev`) for self-hosted deployments with embed support
- Vercel serverless function (`api/index.ts`) routes `/v/`, `/short/`, `/playlist/` through bot detection

### Changed

- Hide "Transformation Needed" alert for small H.264 files (< 50 MB) since the codec is already widely compatible

## [0.2.17] - 2026-03-06

### Changed

- Hide Subscriptions nav entry when user has no follows (Sidebar, MiniSidebar, MobileBottomNav)

## [0.2.16] - 2026-03-06

### Added

- Bunker login input now remembers the last used value in localStorage, so returning users can connect with one click

## [0.2.15] - 2026-03-05

### Fixed

- `.well-known/nostr.json` not served on Vercel — excluded `.well-known/` from SPA catch-all rewrite and service worker navigate fallback, added CORS headers

## [0.2.14] - 2026-03-05

### Fixed

- Bunker auth URL popup now opens automatically on non-iOS platforms; manual "Open Authorization" link is only needed on iOS where popups are blocked

## [0.2.13] - 2026-03-05

### Added

- NIP-05 address support in bunker login — enter `user@domain` or just `domain` (e.g. `bunker.slidestr.net`) to resolve pubkey and relays via `.well-known/nostr.json` and connect automatically

### Fixed

- Bunker login auth URL popup blocked on iOS Safari and PWA — now shows a tappable "Open Authorization" link instead of using `window.open()`

## [0.2.12] - 2026-03-03

### Added

- Media Session API integration for background audio playback on iOS and lock screen / Control Center media controls (play, pause, seek, next/previous track in playlists)

## [0.2.11] - 2026-03-03

### Removed

- "Available offline" badge from video page

### Fixed

- Share URL relay hints now include all discovered relays (not just the first relay that responded)

## [0.2.10] - 2026-03-02

### Fixed

- Relay hints in naddr/nevent links now use only seen + hint relays (capped at 3) instead of all configured relays
- Video page now queries the author's NIP-65 outbox relays when loading events, so videos on personal relays are discoverable

## [0.2.8] - 2026-03-01

### Added

- "Available offline" badge on video page when video is cached on a configured streaming server (excludes redirected responses)
- Second-pass comment loading to discover replies from external clients that only tag the parent comment
- Updated streaming server help text with bullet point use cases across all locales
- Pre-filled streaming server input with `http://127.0.0.1:24242`

### Changed

- Login button is now primary (filled) instead of outline when logged out
- Improved settings section spacing with `divide-y` separators and larger headings

### Fixed

- "Available offline" badge no longer shows when caching server redirects to origin
- "Set as thumbnail" button not working at video position 0
- Maximum update depth exceeded crash when deleting an upload draft

## [0.2.7] - 2026-03-01

### Added

- Availability indicator (green/red dot) next to each caching server in settings, with HEAD request check and 5s timeout

### Changed

- Improved settings section spacing: larger headings (`h3`), `divide-y` separators, and more vertical padding between sections in General settings

### Fixed

- Maximum update depth exceeded crash when deleting an upload draft (infinite re-render loop in UploadPage)
- "Set as thumbnail" button not working at video position 0 in thumbnail generation from video

## [0.2.6] - 2026-02-25

### Changed

- Reorganized user menu for better usability: Profile & Wallet first, followed by Content (Playlists, Upload), then Settings, and Account Management last
- Updated "Playlists" icon in user menu to `ListVideo` for better visual indication
- Added "Add account" button directly to the account switcher menu

## [0.2.5] - 2026-02-25

### Changed

- Home page (`/`) now shows Subscriptions feed when logged in with follows, Global feed otherwise
- Navigation order adapts: Subscriptions first when user has follows, Home first otherwise
- Added `/explore` route for Global feed access when Subscriptions is the home view
- Auto-close sidebar when navigating to a video page

### Fixed

- Reply to kind 1 notes now uses kind 1 (NIP-10) instead of kind 1111, so replies are visible in all clients

## [0.2.4] - 2026-02-24

### Added

- Generic `useDraftPersistence<T>` hook for localStorage + NIP-78 Nostr sync with debounced saves, milestone detection, and encrypted backup
- Generic `useFileUpload` hook wrapping blossom upload/mirror/delete pipeline with progress tracking

### Changed

- Refactored `useUploadDrafts` to thin wrapper around `useDraftPersistence<UploadDraft>`, reducing ~460 lines to ~100 lines
- Migrated `UploadManagerProvider` draft management to `useDraftPersistence`, eliminating ~220 lines of duplicated sync logic
- Refactored `useVideoUpload` to use `useFileUpload` for video, thumbnail, and subtitle uploads
- Slimmed `draft-storage.ts` to upload-specific helpers only (`createEmptyDraft`, `isMilestoneUpdate`)
- Added backward-compatible `drafts` key reading for legacy localStorage data migration

## [0.2.3] - 2026-02-24

### Added

- Online/offline connectivity indicator banner below header with animated slide-in and "Back online" toast

## [0.2.2] - 2026-02-23

### Fixed

- Like/dislike button padding (px-4) and memoized AppContext value to reduce unnecessary re-renders

## [0.2.1] - 2026-02-23

### Changed

- Sidebar and mini sidebar now highlight the current page with `bg-accent` background
- Mini sidebar items have rounded right corners
- Removed "Watch Later" from sidebar (disabled/unused feature)

## [0.2.0] - 2026-02-23

### Added

- Service worker for app shell caching — app loads instantly and works offline (vite-plugin-pwa)

## [0.1.6] - 2026-02-23

### Fixed

- Even padding on like/dislike buttons in video page (pr-0 → px-2)
- Upload thumbnail "Generate from video" tab now works when videos are uploaded via blossom (falls back to uploaded variant URL)
- Removed redundant thumbnail preview section; "Set as thumbnail" button sits below the slider and waits for video frame capture

### Changed

- Added upload button to user dropdown menu on mobile
- Hidden "Previous", "Next", and "Save Draft" text labels on mobile upload navigation (icon-only)
- Hidden thumbnail tab labels on mobile (icon-only)
- Reordered thumbnail tabs: Generate from video (default) → Upload → Enter URL

## [0.1.5] - 2026-02-23

### Fixed

- Zap notifications incorrectly displayed as comment notifications by adding explicit `notificationType` discriminator to notification type guards
- Filter zap notifications to only show zaps on video events (kinds 21, 22, 34235, 34236), ignoring zaps on comments or other event types
- Increased gap between reaction icons and counts in video page (gap-1 → gap-2)
