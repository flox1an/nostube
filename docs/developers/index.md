# Development setup

Nostube is one repository with npm workspaces and a Rust server ([ADR 0004](https://github.com/flox1an/nostube/blob/main/docs/adr/0004-monorepo-with-apps-and-shared-packages.md)).

## Layout

| Path               | Package            | What it is                                                                                                                                  |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`         | `nostube`          | The web app behind nostu.be, the embed player, a Node server for the oEmbed and playlist APIs, and the Tauri desktop wrapper                |
| `apps/server`      | (Cargo)            | Nostube Server: the self-hosted Rust server with relay, Blossom (Almond) and admin API. It embeds the site, the Studio and the embed player |
| `apps/site`        | `@nostube/site`    | The creator homepage the server serves; reads `/api/config`                                                                                 |
| `apps/studio`      | `@nostube/studio`  | The server's admin interface, served under `/studio/`                                                                                       |
| `packages/core`    | `@nostube/core`    | Shared logic without React: Nostr client, media URL ladder, HLS loader, video event parsing, instance config, browser transcoding           |
| `packages/widgets` | `@nostube/widgets` | Shared React components: player, video card, UI primitives                                                                                  |
| `docs`             | `nostube-docs`     | This documentation (VitePress, with its own `package.json`)                                                                                 |

The packages are internal and not published. Apps import their TypeScript source by subpath, for example `@nostube/core/media-url-generator`, never through a barrel file. ESLint keeps `packages/core` free of React and app code.

## Prerequisites

- Node.js 22 (the version CI uses) and npm
- A Rust toolchain (stable), only for `apps/server`

Install all workspace dependencies once, from the repository root:

```sh
npm ci
```

## Running the apps

### Web app

```sh
cd apps/web
npm run dev
```

Vite serves the app on port 8080. To try the Node server, run `npm run build` and then `npm run server:dev`. It serves `dist/` together with the oEmbed and playlist APIs on `PORT` (default 8080, so stop Vite first).

### Local upload test

Run the full web app with a disposable Nostube Server. Its relay and Blossom store share
`127.0.0.1:18780`. Both accept writes from one temporary account. From the repository root,
after `npm ci`, build the debug binary once and rebuild it after server changes.

```sh
scripts/build-server-web.sh
cargo build --manifest-path apps/server/Cargo.toml
npm run dev:upload --workspace nostube
```

For subsequent sessions just run the last command.

1. Open [the local upload page](http://127.0.0.1:18781/upload) in a fresh private window without extensions. Choose **Log in**, select the key tab and load the temporary `writer.txt` file whose path the command prints. Never use your personal key.
2. Check that the only storage destination is `127.0.0.1:18780`. Drop a disposable local video. File selection can start uploading immediately. For a synthetic sample with FFmpeg, run the command below.
3. In the Network panel, look for a local `PUT /upload` (or `PATCH` for large files). A first `HEAD` returning 404 means the file is new. Select **Publish video** to test the separate relay write. Check playback and the returned event's media URLs. With [nak](https://github.com/fiatjaf/nak) installed, run `nak req -k 34235 -k 34236 -l 1 ws://127.0.0.1:18780`.
4. Close the private window to discard browser storage. Stop the command with Ctrl+C to delete the temporary key, media and database. Each start creates a new identity and data directory.

```sh
ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=25 -t 9 -c:v libx264 -pix_fmt yuv420p sample.mp4
```

The launcher binds both services to loopback, uses the web app's instance entry with a local
`/api/config` proxy, sets private reach with no mirrors and restricts page connections to the
local test ports via Content Security Policy. The normal `npm run dev` uses public services.
Use local files only. External link navigation and browser extensions are outside this isolation.
Drafts stay in browser storage. A private draft sync warning is expected because this setup
does not configure a private-content relay.

#### Test two additional copies

From the repository root, choose one of these commands instead of the single-server launch.

```sh
npm run dev:upload --workspace nostube -- --copies
npm run dev:upload --workspace nostube -- --copies --fail-once
```

Upload a fresh MP4. Expand the destination line during transfer. The app uploads to port
`18780` and requests copies on `18782` and `18783`. The latter two deliberately wait two
and four seconds per mirror request so you can watch the count change. With
`--fail-once`, the last server returns HTTP 503 on its first mirror request. The status
turns red. Retry failed targets in the status dropdown and check for three confirmations.
Use a fresh session for each scenario, since already stored files skip transfers.

Each store is a separate Nostube Server with its own data directory and the same temporary
writer. The web app still uses only the relay on `18780`. The two additional stores listen
internally on `18792` and `18793`. Their loopback adapters implement `PUT /mirror` for the
test because the built-in mirror handler rejects private source addresses. Each adapter
reads only a hash path on the primary test server, refuses redirects and streams the file
with the original upload authorization to its own server. This exercises the web client's
copy and retry logic. It does not test the native mirror handler.

### Site

The site needs an instance config. In development it either proxies `/api/config` to a running Nostube Server or builds one from environment variables:

```sh
# against a running server
NOSTUBE_SERVER_URL=https://localhost:8443 npm run dev --workspace @nostube/site

# or without a server: one creator, read from public relays
NOSTUBE_DEV_CREATOR=<64-hex pubkey> NOSTUBE_DEV_RELAYS=wss://relay.example,wss://nos.lol \
  npm run dev --workspace @nostube/site
```

`NOSTUBE_DEV_SEARCH=local` turns on the site search box, but search requires the running
instance relay's NIP-50 index: use `NOSTUBE_SERVER_URL` for search development. A stand-in
config backed only by public relays can browse videos, but has no instance search index.

### Studio

The Studio talks to the admin API of a running server. `NOSTUBE_SERVER_URL` forwards `/api`, `/admin` and `/upload` to it:

```sh
NOSTUBE_SERVER_URL=https://localhost:8443 npm run dev --workspace @nostube/studio
```

### Server

The server embeds the built site, Studio and embed player at compile time (from `apps/server/web/dist`). Build them first, then run the server:

```sh
scripts/build-server-web.sh
cargo run --manifest-path apps/server/Cargo.toml -- --data ./data --port 8443 --http-port 0
```

Without `--origin`, the first start uses the `local-ca` TLS mode: the server creates a private CA and serves HTTPS itself. local-ca currently runs only on macOS; on Linux, start with `--tls proxy --origin https://<host>` behind a TLS proxy. Run `scripts/build-server-web.sh` again after changing the site, Studio or embed player. First start, setup and TLS modes are described in [Getting started](/server/) and [HTTPS and networks](/server/tls).

### Documentation

```sh
cd docs
npm ci
npm run docs:dev
```

`npm run docs:build` fails on dead links.

## Tests and checks

| Workspace                   | Command (from the repository root)                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| core, widgets, site, studio | `npm run lint --workspace @nostube/core` (likewise `typecheck`, `test`; repeat `--workspace` for several) |
| web                         | `cd apps/web && npm run test` (typecheck, ESLint, Vitest and production build)                            |
| server                      | `scripts/build-server-web.sh`, then `cd apps/server && cargo test`                                        |

The web app also has `npm run typecheck`, `npm run format` and `npm run format:check`. A pre-commit hook (Husky, installed by `npm ci`) runs lint-staged and the web, core, widgets and site checks.

## Desktop releases

The desktop release workflow runs only when a version tag matching `v*.*.*` is pushed. It builds a GitHub Release from that tag with macOS DMGs (Apple Silicon and Intel), a Windows x64 NSIS installer and a Linux x64 AppImage and Debian package. macOS builds are ad-hoc signed (`signingIdentity: "-"`), not signed with an Apple Developer ID or notarized.

## Contributing

- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `chore:`) with subjects of at most 72 characters, for example `feat: improve playlist paging`.
- Pull requests explain the motivation, link relevant issues or Nostr events, include desktop and mobile screenshots for UI changes, and list the tests you ran. Keep changes small and scoped.
- Issues live in [GitHub Issues](https://github.com/flox1an/nostube/issues).

## Architecture notes and glossaries

- [`CONTEXT-MAP.md`](https://github.com/flox1an/nostube/blob/main/CONTEXT-MAP.md) lists the two domain contexts and their glossaries: [`CONTEXT.md`](https://github.com/flox1an/nostube/blob/main/CONTEXT.md) for the web app and [`apps/server/CONTEXT.md`](https://github.com/flox1an/nostube/blob/main/apps/server/CONTEXT.md) for the server.
- Architecture decision records are in `docs/adr/` (web app and cross-app) and `apps/server/docs/adr/` (server, separate numbering). See [Architecture decisions](/developers/architecture).
- [`AGENTS.md`](https://github.com/flox1an/nostube/blob/main/AGENTS.md) and [`apps/server/AGENTS.md`](https://github.com/flox1an/nostube/blob/main/apps/server/AGENTS.md) hold the coding conventions.
