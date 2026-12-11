//! nostube-server: relay, Blossom (almond library), `/api/*` and the embedded Nostube site
//! on one origin (ADR 0004). Usage: `nostube-server --data <dir>`;
//! the instance config is `<dir>/config.toml`.

mod admin;
mod branding;
mod config;
mod data_lock;
#[cfg(test)]
mod fake_s3;
mod login_guard;
mod nsite;
mod outbox;
mod profile;
mod relay;
mod schedule;
mod seo;
mod signer;
mod storage_move;
mod tls;

use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    body::Body,
    extract::State,
    http::{header, Method, Request, StatusCode},
    response::{IntoResponse, Response},
    Json, Router,
};
use config::{Config, GIB, PER_FILE_MAX};
use tower::ServiceExt;

#[derive(rust_embed::Embed)]
#[folder = "web/dist/"]
struct Web;

#[derive(Clone)]
struct App {
    blossom: Router,
    relay: relay::Relay,
    /// The public config and the branding images; uploads replace both while running.
    branding: Arc<branding::Branding>,
    boot_id: String,
    /// `/admin` router; `None` when the secrets file is broken (#7).
    admin: Option<Router>,
    /// Queues stored blobs for the mirror Blossom servers (ADR 0009).
    outbox: outbox::Outbox,
    /// The managed key, if the server holds one: the NIP-05 name `_` (ADR 0012).
    signer: signer::Shared,
}

type BoxError = Box<dyn std::error::Error + Send + Sync>;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();
    // Startup failures end with one line naming the cause (#7), then exit.
    let cli = match Cli::parse(std::env::args().skip(1), |name| std::env::var(name).ok()) {
        Ok(cli) => cli,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    match std::env::args().nth(1).as_deref() {
        Some("admin") if std::env::args().nth(2).as_deref() == Some("reset") => {
            if let Err(e) = admin::AdminState::reset(&cli.data) {
                eprintln!("admin reset failed: {e}");
                std::process::exit(1);
            }
            return;
        }
        Some("config") if std::env::args().nth(2).as_deref() == Some("rollback") => {
            if let Err(e) = admin::rollback(&cli.data) {
                eprintln!("config rollback failed: {e}");
                std::process::exit(1);
            }
            return;
        }
        _ => {}
    }
    if let Err(e) = run(cli).await {
        tracing::error!("startup failed: {e}");
        std::process::exit(1);
    }
}

/// How the instance gets its TLS, chosen at the first start.
#[derive(Debug, Clone, Copy, PartialEq)]
enum TlsKind {
    LocalCa,
    Proxy,
}

/// The command line, with `NOSTUBE_*` environment fallbacks so a container needs no arguments.
/// Flags win over the environment. Everything here is a transport or first-start choice: an
/// existing config keeps its canonical origin and TLS mode.
#[derive(Debug)]
struct Cli {
    data: PathBuf,
    /// Default: all interfaces for `local-ca`, loopback behind a proxy (plain HTTP must not be
    /// reachable from outside by accident; the container image sets `0.0.0.0`).
    bind: Option<std::net::IpAddr>,
    port: Option<u16>,
    http_port: Option<u16>,
    /// First start only: the canonical origin (`https://host` behind a TLS proxy, or plain
    /// `http://host`) of an instance in proxy mode.
    origin: Option<String>,
    /// First start only. `proxy` when an origin is given, else `local-ca`.
    tls: Option<TlsKind>,
}

const USAGE: &str = "usage: nostube-server [--data <dir>] [--bind <IP>] [--port <port>] [--http-port <port|0>] \
[--origin <http(s)://host>] [--tls <proxy|local-ca>] (each also as NOSTUBE_DATA, NOSTUBE_BIND, NOSTUBE_PORT, \
NOSTUBE_HTTP_PORT, NOSTUBE_ORIGIN, NOSTUBE_TLS)";

impl Cli {
    fn parse(
        args: impl Iterator<Item = String>,
        env: impl Fn(&str) -> Option<String>,
    ) -> Result<Cli, BoxError> {
        let mut cli = Cli {
            data: "data".into(),
            bind: None,
            port: None,
            http_port: None,
            origin: None,
            tls: None,
        };
        for name in ["data", "bind", "port", "http-port", "origin", "tls"] {
            let var = format!("NOSTUBE_{}", name.to_uppercase().replace('-', "_"));
            if let Some(value) = env(&var).filter(|v| !v.trim().is_empty()) {
                cli.set(name, value).map_err(|e| format!("{var}: {e}"))?;
            }
        }
        let mut args = args;
        while let Some(a) = args.next() {
            match a.as_str() {
                "admin" | "reset" | "config" | "rollback" => {}
                flag if flag.starts_with("--")
                    && ["data", "bind", "port", "http-port", "origin", "tls"]
                        .contains(&&flag[2..]) =>
                {
                    let value = args.next().ok_or(format!("{flag} needs a value"))?;
                    cli.set(&flag[2..], value)
                        .map_err(|e| format!("{flag}: {e}"))?;
                }
                _ => return Err(format!("unknown argument {a}; {USAGE}").into()),
            }
        }
        Ok(cli)
    }

    fn set(&mut self, name: &str, value: String) -> Result<(), BoxError> {
        match name {
            "data" => self.data = value.into(),
            "bind" => {
                self.bind = Some(
                    value
                        .parse()
                        .map_err(|e| format!("invalid IP address: {e}"))?,
                )
            }
            "port" => {
                let port: u16 = value.parse().map_err(|e| format!("invalid port: {e}"))?;
                if port == 0 {
                    return Err("the port must be between 1 and 65535".into());
                }
                self.port = Some(port);
            }
            "http-port" => {
                self.http_port = Some(value.parse().map_err(|e| format!("invalid port: {e}"))?)
            }
            "origin" => self.origin = Some(value.trim().trim_end_matches('/').to_owned()),
            "tls" => {
                self.tls = Some(match value.as_str() {
                    "proxy" => TlsKind::Proxy,
                    "local-ca" => TlsKind::LocalCa,
                    other => {
                        return Err(format!("unknown TLS mode {other} (proxy or local-ca)").into())
                    }
                })
            }
            _ => unreachable!("every name is listed above"),
        }
        Ok(())
    }

    /// The TLS mode of a first start: what was asked for, else `proxy` if an origin was given.
    fn first_start_kind(&self) -> TlsKind {
        self.tls.unwrap_or(if self.origin.is_some() {
            TlsKind::Proxy
        } else {
            TlsKind::LocalCa
        })
    }
}

/// SIGTERM (`docker stop`, systemd, a redeploy) and Ctrl-C end the instance the same way a config
/// apply does: stop accepting, give running uploads time to finish, then exit with status 0.
async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        match signal(SignalKind::terminate()) {
            Ok(mut term) => {
                tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
            }
            Err(_) => {
                let _ = tokio::signal::ctrl_c().await;
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

/// How this run serves: with its own local CA, or as plain HTTP behind a proxy.
enum Serving {
    LocalCa {
        ca: tls::LocalCa,
        names: tls::LocalNames,
        https_port: u16,
        http_port: u16,
    },
    Proxy {
        port: u16,
    },
}

async fn run(cli: Cli) -> Result<(), BoxError> {
    // The process owner installs the one provider; libraries never do (#12).
    rustls::crypto::aws_lc_rs::default_provider()
        .install_default()
        .map_err(|_| "rustls provider already installed")?;

    let data = cli.data.clone();
    std::fs::create_dir_all(&data)?;
    // One instance per data folder: a deploy that starts the new process before the old one has
    // stopped waits here. Held until the process exits.
    let _data_lock = data_lock::acquire(&data, std::time::Duration::from_secs(90)).await?;
    // First start needs nothing but, behind a proxy, the public origin: the default config is
    // written and the admin registers at /admin/setup with the logged token, everything else is
    // the studio (#17 flow).
    let config_path = data.join("config.toml");
    let cfg = if config_path.exists() {
        let cfg = Config::load(&config_path)?;
        if cli.origin.as_deref().is_some_and(|o| o != cfg.origin) {
            tracing::warn!(
                "ignoring the origin {:?}: this instance already has the origin {} (changing it is a hostname transition, not a flag)",
                cli.origin,
                cfg.origin
            );
        }
        cfg
    } else {
        let cfg = match cli.first_start_kind() {
            TlsKind::Proxy => {
                let origin = cli.origin.as_deref().ok_or(
                    "the first start in proxy mode needs the public origin: --origin http(s)://host (or NOSTUBE_ORIGIN)",
                )?;
                Config::default_for_proxy(origin, cli.port.unwrap_or(8080))?
            }
            TlsKind::LocalCa => {
                let names = tls::LocalNames::detect(None)?;
                Config::default_for(
                    &names.local_name,
                    cli.port.unwrap_or(443),
                    cli.http_port.unwrap_or(80),
                )
            }
        };
        std::fs::write(&config_path, cfg.to_toml()?)?;
        tracing::info!(
            "first start: wrote default {} (origin {}; refine in the studio after setup)",
            config_path.display(),
            cfg.origin
        );
        cfg
    };

    let boot_id = admin::random_boot_id();
    let handle = Arc::new(axum_server::Handle::new());
    {
        let handle = handle.clone();
        tokio::spawn(async move {
            shutdown_signal().await;
            tracing::info!("shutting down: finishing running requests (up to 30 s)");
            handle.graceful_shutdown(Some(std::time::Duration::from_secs(30)));
        });
    }

    let (covered_hosts, setup_origin, serving) = match &cfg.tls {
        config::Tls::LocalCa {
            router_name,
            https_port,
            http_port,
        } => {
            // Transport overrides for this run; the config file keeps its values.
            let https_port = cli.port.unwrap_or(*https_port);
            let mut setup_origin = nostr::prelude::Url::parse(&cfg.origin)?;
            setup_origin
                .set_port((https_port != 443).then_some(https_port))
                .map_err(|_| "invalid setup port")?;
            // `http_port = 0` (or `--http-port 0`) disables the port-80 onboarding
            // listener (e.g. behind a proxy that owns port 80).
            let http_port = cli.http_port.unwrap_or(*http_port);
            if http_port != 0 && http_port == https_port {
                return Err("HTTPS and HTTP onboarding ports must differ (use --http-port 0 to disable onboarding)".into());
            }
            let names = tls::LocalNames::detect(router_name.clone())?;
            let covered = names.local_name.eq_ignore_ascii_case(&cfg.origin_host)
                || names
                    .router_name
                    .as_deref()
                    .is_some_and(|n| n.eq_ignore_ascii_case(&cfg.origin_host))
                || cfg
                    .origin_host
                    .parse()
                    .is_ok_and(|ip| names.ips.contains(&ip));
            if !covered {
                return Err(format!(
                    "origin host {} is not one of the certificate names ({}, router name {:?}, IPs {:?})",
                    cfg.origin_host, names.local_name, names.router_name, names.ips
                )
                .into());
            }
            let ca = tls::local_ca(&data.join("tls"), &names).await?;
            (
                tls::covered_hosts(&names),
                setup_origin.origin().ascii_serialization(),
                Serving::LocalCa {
                    ca,
                    names,
                    https_port,
                    http_port,
                },
            )
        }
        config::Tls::Proxy { port } => (
            vec![cfg.origin_host.clone()],
            cfg.origin.clone(),
            Serving::Proxy {
                port: cli.port.unwrap_or(*port),
            },
        ),
    };

    // Almond refuses an S3 config without its secret; a bucket it cannot reach only degrades it.
    let s3_secret = if cfg.storage.s3.is_some() {
        Some(admin::s3_secret(&data)?.ok_or(
            "storage.s3 is set but secrets.toml holds no S3 secret access key; restore s3_secret_access_key in secrets.toml before starting",
        )?)
    } else {
        None
    };
    let blossom = blossom_config(&cfg, &data, s3_secret).validate()?;
    let state = almond::build_state(&blossom).await?;
    let _tasks = almond::spawn_background_tasks(&state);
    // Resumes an interrupted move to S3 (#174).
    let migration = storage_move::open(&data, state.clone())?;
    let relay = relay::Relay::open(
        &data.join("relay.sqlite"),
        relay::RelayConfig {
            writers: cfg.allowed_writers.clone(),
            name: cfg.title.clone(),
            description: format!("Relay of {}", cfg.title),
            mirror_relays: cfg.mirror.relays.clone(),
        },
    )?;
    relay.set_count_plays(cfg.site.count_plays);
    // Same file as the relay, so an event and its outbox jobs are stored in one transaction.
    let outbox = outbox::Outbox::open(&data.join("relay.sqlite"), cfg.mirror.clone())?;
    outbox.attach_storage(state.clone());
    outbox.attach_migration(migration.clone());
    outbox.set_origin_public(cfg.origin_is_public());
    let nsite = nsite::Nsite::open(&data)?;

    let branding = Arc::new(branding::Branding::open(&data, cfg.public_json()));
    // Broken secrets only disable the admin area, never the instance (#7).
    let admin = match admin::AdminState::open(
        &data,
        &cfg.origin_host,
        covered_hosts,
        &setup_origin,
        boot_id.clone(),
        handle.clone(),
        admin::Stores {
            relay: relay.clone(),
            blossom: state.clone(),
            branding: branding.clone(),
            outbox: outbox.clone(),
            nsite: nsite.clone(),
            migration,
        },
    ) {
        Ok(a) => Some(a),
        Err(e) => {
            tracing::warn!("admin disabled: {e}");
            None
        }
    };
    // Without the admin area there is no managed key: blob jobs fail with that reason.
    let signer = admin
        .as_ref()
        .map(admin::AdminState::signer)
        .unwrap_or_default();
    // Register index-only destinations and retire legacy jobs before any delivery can start.
    profile::sync(&relay, &branding, &outbox, &signer).await;
    let admin = admin.map(admin::router);
    let worker = outbox::spawn(outbox.clone(), signer.clone());
    let nsite_worker = nsite::spawn(
        nsite,
        relay.clone(),
        branding.clone(),
        outbox.clone(),
        signer.clone(),
    );
    // The first scan releases anything that became due while the server was down.
    let releaser = schedule::spawn(outbox.clone(), relay.clone());

    let app = App {
        blossom: almond::create_app(state),
        relay,
        branding,
        boot_id,
        admin,
        outbox,
        signer,
    };

    match serving {
        Serving::LocalCa {
            ca,
            names,
            https_port,
            http_port,
        } => {
            let bind = cli.bind.unwrap_or(std::net::Ipv4Addr::UNSPECIFIED.into());
            if http_port != 0 {
                // Port 80 is a nice-to-have (CA onboarding); a busy or privileged port
                // must not keep the instance from starting — warn and serve.
                match tokio::net::TcpListener::bind(SocketAddr::new(bind, http_port)).await {
                    Ok(http) => {
                        let onboarding = tls::onboarding_router(&ca, cfg.origin.clone());
                        tracing::info!("CA onboarding at http://{}:{http_port}/ca", names.local_name);
                        tokio::spawn(async move {
                            if let Err(e) = axum::serve(http, onboarding).await {
                                tracing::error!("port {} listener stopped: {e}", http_port);
                            }
                        });
                    }
                    Err(e) => tracing::warn!(
                        "CA onboarding on http port {http_port} unavailable ({e}); serve /ca another way or change http_port"
                    ),
                }
            } else {
                tracing::info!("http onboarding listener disabled (http_port = 0)");
            }

            tracing::info!("serving {} on HTTPS {}:{https_port}", cfg.origin, bind);
            let address = SocketAddr::new(bind, https_port);
            let listener = std::net::TcpListener::bind(address)
                .map_err(|e| format!("cannot bind HTTPS listener {address}: {e}"))?;
            listener.set_nonblocking(true)?;
            axum_server::from_tcp_rustls(listener, ca.rustls.clone())?
                .handle((*handle).clone())
                .serve(
                    Router::new()
                        .fallback(dispatch)
                        .with_state(app)
                        .into_make_service(),
                )
                .await?;
        }
        Serving::Proxy { port } => {
            let bind = cli.bind.unwrap_or(std::net::Ipv4Addr::LOCALHOST.into());
            let tls = if cfg.origin.starts_with("https://") {
                " (TLS ends at the proxy)"
            } else {
                ""
            };
            tracing::info!("serving {} as plain HTTP on {bind}:{port}{tls}", cfg.origin);
            let address = SocketAddr::new(bind, port);
            let listener = std::net::TcpListener::bind(address)
                .map_err(|e| format!("cannot bind HTTP listener {address}: {e}"))?;
            listener.set_nonblocking(true)?;
            axum_server::from_tcp(listener)?
                .handle((*handle).clone())
                .serve(
                    Router::new()
                        .fallback(dispatch)
                        .with_state(app)
                        .into_make_service(),
                )
                .await?;
        }
    }
    // Deliveries still running stay pending and go out after the restart.
    if let Some(worker) = worker {
        worker.abort();
        let _ = worker.await;
    }
    releaser.abort();
    nsite_worker.abort();
    let _ = nsite_worker.await;
    let _ = releaser.await;
    // A config apply or a signal brought us here: a supervisor restarts the process if it should run.
    tracing::info!("stopped; restart the service to run the applied config");
    Ok(())
}

/// Almond's settings for this instance; `s3_secret` comes from the secrets store (#171).
fn blossom_config(cfg: &Config, data: &Path, s3_secret: Option<String>) -> almond::Config {
    let mut blossom = almond::Config::defaults();
    blossom.storage_path = data.join("blossom");
    blossom.public_url = Some(cfg.origin.clone());
    blossom.allowed_npubs = cfg.allowed_writers.clone();
    // An empty instance allowlist means nobody, not Almond's public default.
    if cfg.allowed_writers.is_empty() {
        blossom.upload_access = almond::models::FeatureMode::Off;
        blossom.mirror_access = almond::models::FeatureMode::Off;
    }
    blossom.homepage_enabled = false;
    blossom.blob_max_size = PER_FILE_MAX;
    // The quota counts every indexed blob, local and S3; the reserve guards the local disk,
    // which stages every upload.
    blossom.storage_max_size = cfg.storage.quota_gib * GIB;
    blossom.storage_min_free = cfg.storage.free_space_reserve_gib * GIB;
    if let Some(s3) = &cfg.storage.s3 {
        blossom.s3_endpoint = Some(s3.endpoint.clone());
        blossom.s3_bucket = Some(s3.bucket.clone());
        blossom.s3_access_key_id = Some(s3.access_key_id.clone());
        blossom.s3_secret_access_key = s3_secret;
        blossom.s3_region = s3.region.clone();
        blossom.s3_force_path_style = s3.force_path_style;
    }
    blossom
}

/// The commit this build was made from (the container image sets `NOSTUBE_REVISION`), so a
/// deploy can be checked against what it was meant to roll out. `None` when it is not set.
fn revision(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty() && v != "unknown")
}

/// ADR 0004 dispatch order: relay, /admin, /api (`/api/admin/*` goes to the admin router),
/// Blossom, branding images (`/branding/*`), NIP-05 (`/.well-known/nostr.json`), the studio
/// (`/studio/*`), `sitemap.xml`, `feed.xml`, `atom.xml`, `robots.txt` and
/// `manifest.webmanifest`, root files, app shell (with the head for its route).
async fn dispatch(State(app): State<App>, req: Request<Body>) -> Response {
    let path = req.uri().path().to_owned();
    if path == "/" && (relay::is_ws_upgrade(&req) || relay::wants_nip11(&req)) {
        return relay::handle(app.relay, req).await;
    }
    if path == "/admin" || path.starts_with("/admin/") || path.starts_with("/api/admin/") {
        return match &app.admin {
            Some(router) => no_framing(router.clone().oneshot(req).await.into_response()),
            None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        };
    }
    if path.starts_with("/api/") {
        return match (req.method(), path.as_str()) {
            (&Method::GET, "/api/config") => (
                [
                    (header::CONTENT_TYPE, "application/json"),
                    (header::CACHE_CONTROL, "no-store"),
                ],
                app.branding.public_config(),
            )
                .into_response(),
            (&Method::GET, "/api/health") => (
                [(header::CACHE_CONTROL, "no-store")],
                Json(serde_json::json!({
                    "ok": true,
                    "boot": app.boot_id,
                    "revision": revision(std::env::var("NOSTUBE_REVISION").ok()),
                })),
            )
                .into_response(),
            _ => StatusCode::NOT_FOUND.into_response(),
        };
    }
    if path == "/report" && matches!(*req.method(), Method::PUT | Method::OPTIONS) {
        return relay::handle_report(app.relay, req).await;
    }
    if is_blossom(req.method(), &path) {
        let upload = matches!(
            (req.method(), path.as_str()),
            (&Method::PUT, "/upload" | "/mirror") | (&Method::PATCH, "/upload")
        );
        let mirrored = outbox::is_mirror_delivery(req.headers());
        // A GET that would start a file counts as a play when the answer comes from media a
        // stored video event names (`count_view` skips everything else) and play counting is
        // on. Decided here, on the request and the response, so Almond stays untouched; a
        // mirror fetching for storage is not a visitor and counts nothing.
        let count =
            (!mirrored && is_play_start(&req)).then(|| path.trim_start_matches('/').to_owned());
        // Almond already validates/consumes this auth in its handler. Retain the verified
        // identity only when the resulting descriptor confirms storage succeeded.
        let auth = req
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok())
            .and_then(|h| almond::services::auth::parse_auth_header(h).ok())
            .filter(|event| event.verify().is_ok());
        let _media_guard = if upload {
            Some(outbox::MEDIA_LIFECYCLE.lock().await)
        } else {
            None
        };
        // BUD-04 carries its hash in signed authorization, not in X-SHA-256.
        let mirror_hash = (path == "/mirror")
            .then(|| {
                auth.as_ref()
                    .and_then(almond::services::auth::extract_sha256_from_event)
            })
            .flatten();
        let upload_hash = mirror_hash
            .as_deref()
            .or_else(|| req.headers().get("x-sha-256").and_then(|h| h.to_str().ok()));
        if upload && upload_hash.is_some_and(|hash| app.outbox.moving_blob(Some(hash))) {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                [(header::RETRY_AFTER, "5")],
                "this blob is being moved to S3; retry the upload",
            )
                .into_response();
        }
        // Almond checks each chunk against the quota, never the whole upload it adds up to.
        if req.method() == Method::PATCH {
            let length = req
                .headers()
                .get("upload-length")
                .and_then(|h| h.to_str().ok())
                .and_then(|v| v.parse::<u64>().ok());
            if let (Some(length), Ok(state)) = (length, outbox::storage(&app.outbox)) {
                // ponytail: parallel chunked sessions can still overshoot together; reserve
                // per session in Almond if several writers upload at once near the quota.
                if let Err(error) =
                    almond::services::file_storage::ensure_storage_capacity(&state, length).await
                {
                    return error.into_response();
                }
            }
        }
        // Almond lets any allowed writer delete any blob; here only its owner may, and never
        // one a stored event, a scheduled video or the nsite still uses.
        let delete = (req.method() == Method::DELETE)
            .then(|| blob_hash(path.trim_start_matches('/')))
            .flatten();
        let _delete_guard =
            match (&delete, &auth) {
                (Some(hash), Some(auth)) => {
                    let guard = outbox::MEDIA_LIFECYCLE.lock().await;
                    match app.outbox.may_delete(hash.clone(), auth.pubkey).await {
                        Ok(true) => Some(guard),
                        Ok(false) => return (
                            StatusCode::FORBIDDEN,
                            "only the owner may delete this blob, and only while nothing uses it",
                        )
                            .into_response(),
                        Err(error) => {
                            tracing::warn!("cannot check blob deletion: {error}");
                            return StatusCode::SERVICE_UNAVAILABLE.into_response();
                        }
                    }
                }
                _ => None,
            };
        let local_read = if matches!(*req.method(), Method::GET | Method::HEAD) {
            match (
                outbox::storage(&app.outbox),
                blob_hash(path.trim_start_matches('/')),
            ) {
                (Ok(state), Some(hash)) => storage_move::local_read(&state, &hash).await,
                _ => None,
            }
        } else {
            None
        };
        let res = sandboxed(app.blossom.oneshot(req).await.into_response());
        drop(local_read);
        if let (Some(hash), Some(auth), true) = (delete, &auth, res.status().is_success()) {
            // The local copy is gone; cleanup now only passes the deletion on to the mirrors.
            if let Err(error) = app
                .outbox
                .delete_blobs(hash, auth.pubkey.to_hex(), vec![])
                .await
            {
                tracing::warn!("cannot queue mirror deletion: {error}");
            }
        }
        if let Some(hash) = count
            .and_then(|name| blob_hash(&name))
            .filter(|_| is_served_video(&res))
        {
            let relay = app.relay.clone();
            tokio::spawn(async move { relay.count_view(hash).await });
        }
        if !upload || !res.status().is_success() {
            return res;
        }
        let (parts, body) = res.into_parts();
        let bytes = match axum::body::to_bytes(body, 1 << 20).await {
            Ok(bytes) => bytes,
            Err(error) => {
                tracing::warn!("cannot record upload ownership: {error}");
                return StatusCode::SERVICE_UNAVAILABLE.into_response();
            }
        };
        if let Ok(descriptor) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            if let Some(hash) = descriptor["sha256"].as_str() {
                let Some(auth) = auth else {
                    tracing::warn!("stored upload has no verified auth author");
                    return StatusCode::SERVICE_UNAVAILABLE.into_response();
                };
                if let Err(error) = app
                    .outbox
                    .record_owner(hash.to_owned(), auth.pubkey, mirrored)
                    .await
                {
                    tracing::warn!("cannot persist upload ownership: {error}");
                    return StatusCode::SERVICE_UNAVAILABLE.into_response();
                }
            }
        }
        let res = Response::from_parts(parts, Body::from(bytes));
        return if mirrored {
            res
        } else {
            app.outbox.after_upload(res).await
        };
    }
    if !matches!(*req.method(), Method::GET | Method::HEAD) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let file = path.trim_start_matches('/');
    if let Some(slot) = file.strip_prefix("branding/") {
        return app.branding.serve(slot, req.uri().query(), req.headers());
    }
    if path == "/.well-known/nostr.json" {
        return nostr_json(&app, req.uri().query());
    }
    if file == "studio" || file.starts_with("studio/") {
        return with_csp(no_framing(studio_asset(file)), STUDIO_CSP);
    }
    let managed = app
        .signer
        .lock()
        .clone()
        .and_then(Result::ok)
        .map(|key| key.public_key());
    if let Some(location) = nsite::redirect(
        &app.branding.public_config(),
        managed,
        &path,
        req.uri().query(),
    ) {
        return (StatusCode::FOUND, [(header::LOCATION, location)]).into_response();
    }
    match file {
        "sitemap.xml" => return seo::sitemap(&app.relay, &app.branding.public_config()).await,
        "feed.xml" => return seo::feed(&app.relay, &app.branding.public_config(), false).await,
        "atom.xml" => return seo::feed(&app.relay, &app.branding.public_config(), true).await,
        "robots.txt" => return seo::robots(&app.branding.public_config()),
        "manifest.webmanifest" => {
            return seo::no_cache("application/manifest+json", app.branding.manifest())
        }
        _ => {}
    }
    if let Some(asset) = (!file.is_empty()).then(|| Web::get(file)).flatten() {
        return asset_response(file, asset.data);
    }
    if file.starts_with("assets/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let shell = Web::get("index.html").expect("embedded index.html");
    let shell = std::str::from_utf8(&shell.data).expect("index.html is UTF-8");
    let html = seo::shell(&app.relay, &app.branding.public_config(), &path, shell).await;
    with_csp(seo::no_cache("text/html; charset=utf-8", html), SITE_CSP)
}

/// What the site's page may load: scripts only from this origin (plus the Cast sender, as in
/// `embed.html`), so markup injected through a video title or comment cannot run, and nothing
/// can be framed, submitted to or based on another origin. Media and images stay open to https:
/// because videos live on whatever Blossom server their event names. Inline styles are React's
/// `style` attributes. The site may itself be framed (the embed and creators' pages), hence no
/// `frame-ancestors`.
const SITE_CSP: &str = "default-src 'none'; script-src 'self' https://www.gstatic.com/cv/js/sender/ https://www.gstatic.com/cast/sdk/libs/sender/; style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'; frame-src 'none'; connect-src 'self' blob: http: https: ws: wss:; img-src 'self' data: blob: https: http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://*.fips:*; media-src 'self' https: blob: http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://*.fips:*";

/// The studio: the same, without Cast, and never framed. Its conversion worker is a chunk of its
/// own origin.
const STUDIO_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; manifest-src 'self'; worker-src 'self' blob:; base-uri 'self'; form-action 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; connect-src 'self' blob: http: https: ws: wss:; img-src 'self' data: blob: https: http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://*.fips:*; media-src 'self' https: blob: http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://*.fips:*";

fn with_csp(mut res: Response, policy: &'static str) -> Response {
    res.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        header::HeaderValue::from_static(policy),
    );
    res
}

/// Blobs come from allowed writers, who hold no admin rights (CONTEXT.md): whatever type a
/// blob was uploaded with, it must never run script on this origin, where the admin session
/// lives. `<video>`, `<img>` and fetches of it still work; a top-level page of it is inert.
fn sandboxed(mut res: Response) -> Response {
    let headers = res.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY,
        header::HeaderValue::from_static("default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"));
    res
}

/// The admin area and the studio are never framed (clickjacking); `embed.html` and the site are.
fn no_framing(mut res: Response) -> Response {
    let headers = res.headers_mut();
    headers.insert(
        header::X_FRAME_OPTIONS,
        header::HeaderValue::from_static("DENY"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        header::HeaderValue::from_static("frame-ancestors 'none'"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    res
}

/// NIP-05 for both identities (ADR 0012); any web client may read it, hence the `*`.
fn nostr_json(app: &App, query: Option<&str>) -> Response {
    let name = query.and_then(|q| q.split('&').find_map(|pair| pair.strip_prefix("name=")));
    let public = serde_json::from_slice(&app.branding.public_config()).unwrap_or_default();
    let managed = match &*app.signer.lock() {
        Some(Ok(keys)) => Some(keys.public_key()),
        _ => None,
    };
    (
        [(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")],
        Json(profile::nostr_json(
            &public,
            managed,
            app.relay.mirror_relays(),
            name,
        )),
    )
        .into_response()
}

/// The studio is its own single-page app under `/studio/`: files by path, the app shell for every
/// other route, 404 when it was not built into this binary or a hashed asset is missing.
fn studio_asset(file: &str) -> Response {
    let file = if file == "studio" { "studio/" } else { file };
    let found = (file != "studio/").then(|| Web::get(file)).flatten();
    if let Some(asset) = found {
        return asset_response(file, asset.data);
    }
    if file.starts_with("studio/assets/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    match Web::get("studio/index.html") {
        Some(shell) => asset_response("studio/index.html", shell.data),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Hashed build assets never change; everything else (the shells) is revalidated.
fn asset_response(file: &str, data: std::borrow::Cow<'static, [u8]>) -> Response {
    let cache = if file.starts_with("assets/") || file.starts_with("studio/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let mime = mime_guess::from_path(file).first_or_octet_stream();
    (
        [
            (header::CONTENT_TYPE, mime.as_ref().to_owned()),
            (header::CACHE_CONTROL, cache.to_owned()),
        ],
        data,
    )
        .into_response()
}

/// `/report` (BUD-09) is not here: it never reaches Almond (ADR 0011), nostube-server's own
/// relay is the one place a report is validated.
fn is_blossom(method: &Method, path: &str) -> bool {
    let seg = path.trim_start_matches('/');
    match *method {
        Method::PUT => matches!(seg, "upload" | "mirror"),
        Method::PATCH => seg == "upload",
        Method::HEAD | Method::OPTIONS if matches!(seg, "upload" | "mirror") => true,
        Method::GET if seg.starts_with("list/") => true,
        Method::GET | Method::HEAD | Method::DELETE | Method::OPTIONS => is_blob_name(seg),
        _ => false,
    }
}

/// `<sha256>` or `<sha256>.<ext>` at the root.
fn is_blob_name(seg: &str) -> bool {
    let hash = seg.split_once('.').map_or(seg, |(h, _)| h);
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The blob's hash in lowercase, `None` when the name is not a blob.
fn blob_hash(seg: &str) -> Option<String> {
    is_blob_name(seg).then(|| {
        seg.split_once('.')
            .map_or(seg, |(h, _)| h)
            .to_ascii_lowercase()
    })
}

/// Would this request start playing a file? A `GET` without `Range` (the usual full starts:
/// browsers, hls.js, ExoPlayer) or one starting at 0 — but not Safari's `bytes=0-1` probe,
/// which a real start follows. Seeks and later chunks start elsewhere. False positives stay
/// out of the counter anyway: `count_view` only counts files a stored video event names.
fn is_play_start(req: &Request<Body>) -> bool {
    if req.method() != Method::GET {
        return false;
    }
    match req
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
    {
        None => true,
        Some(range) => matches!(range, "bytes=0-"),
    }
}

/// Did the answer actually come from a file: `200`/`206` with a video or HLS playlist content
/// type. A `304`, a payment error or a redirect counts nothing; media segments and variant
/// playlists pass here but no video event names them, so `count_view` skips them.
fn is_served_video(res: &Response) -> bool {
    matches!(res.status(), StatusCode::OK | StatusCode::PARTIAL_CONTENT)
        && res
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|mime| {
                mime.starts_with("video/") || almond::services::hls::is_hls_playlist(mime)
            })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn parse(args: &[&str], env: &[(&str, &str)]) -> Result<Cli, BoxError> {
        let env: HashMap<String, String> = env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        Cli::parse(args.iter().map(|a| a.to_string()), move |name| {
            env.get(name).cloned()
        })
    }

    #[test]
    fn a_container_is_configured_by_the_environment_alone() {
        let cli = parse(
            &[],
            &[
                ("NOSTUBE_DATA", "/data"),
                ("NOSTUBE_ORIGIN", "https://videos.example.org/"),
                ("NOSTUBE_BIND", "0.0.0.0"),
                ("NOSTUBE_PORT", "8081"),
            ],
        )
        .unwrap();
        assert_eq!(cli.data, PathBuf::from("/data"));
        assert_eq!(cli.origin.as_deref(), Some("https://videos.example.org"));
        assert_eq!(cli.bind, Some("0.0.0.0".parse().unwrap()));
        assert_eq!(cli.port, Some(8081));
        // An origin implies the proxy mode.
        assert_eq!(cli.first_start_kind(), TlsKind::Proxy);
    }

    #[test]
    fn flags_win_over_the_environment_and_the_defaults_are_safe() {
        let cli = parse(
            &["--data", "/mnt/x", "--port", "9000"],
            &[("NOSTUBE_DATA", "/data"), ("NOSTUBE_PORT", "8081")],
        )
        .unwrap();
        assert_eq!(cli.data, PathBuf::from("/mnt/x"));
        assert_eq!(cli.port, Some(9000));
        let bare = parse(&[], &[]).unwrap();
        assert_eq!(bare.data, PathBuf::from("data"));
        assert_eq!(bare.bind, None); // each mode picks its own default: loopback behind a proxy
        assert_eq!(bare.first_start_kind(), TlsKind::LocalCa);
    }

    #[test]
    fn the_subcommands_still_parse_and_bad_values_say_where_they_came_from() {
        assert!(parse(&["admin", "reset"], &[("NOSTUBE_DATA", "/data")]).is_ok());
        assert!(parse(&["config", "rollback", "--data", "/d"], &[]).is_ok());
        let err = parse(&[], &[("NOSTUBE_PORT", "0")])
            .unwrap_err()
            .to_string();
        assert!(err.contains("NOSTUBE_PORT"), "{err}");
        assert!(parse(&["--tls", "plain"], &[]).is_err());
        assert!(parse(&["--bogus"], &[]).is_err());
        assert!(parse(&["--origin"], &[]).is_err());
        // An empty variable counts as unset (compose passes `NOSTUBE_ORIGIN=` when it is blank).
        assert!(parse(&[], &[("NOSTUBE_ORIGIN", "  ")])
            .unwrap()
            .origin
            .is_none());
    }

    #[test]
    fn an_explicit_tls_mode_beats_the_origin_hint() {
        let cli = parse(&["--tls", "local-ca", "--origin", "https://x.example"], &[]).unwrap();
        assert_eq!(cli.first_start_kind(), TlsKind::LocalCa);
        assert_eq!(
            parse(&["--tls", "proxy"], &[]).unwrap().first_start_kind(),
            TlsKind::Proxy
        );
    }

    #[test]
    fn the_revision_is_reported_only_when_the_build_knows_it() {
        assert_eq!(
            revision(Some(" 5f96a79\n".into())).as_deref(),
            Some("5f96a79")
        );
        assert_eq!(revision(Some("unknown".into())), None);
        assert_eq!(revision(Some("  ".into())), None);
        assert_eq!(revision(None), None);
    }

    #[tokio::test]
    async fn successful_uploads_record_auth_ownership_and_mirror_delivery_never_requeues() {
        use base64::Engine;
        use nostr::prelude::{EventBuilder, FinalizeEvent, Keys, Kind, Tag, Timestamp};
        use sha2::Digest;
        use std::sync::atomic::{AtomicUsize, Ordering};
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nostube-upload-owner-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let key = Keys::generate();
        let mut cfg = almond::Config::defaults();
        cfg.storage_path = dir.join("blossom");
        cfg.public_url = Some("https://instance.example".into());
        cfg.allowed_npubs = vec![key.public_key()];
        cfg.storage_min_free = 0;
        let state = almond::build_state(&cfg.validate().unwrap()).await.unwrap();
        let relay = relay::Relay::open(
            &dir.join("relay.sqlite"),
            relay::RelayConfig {
                writers: vec![key.public_key()],
                name: "test".into(),
                description: "test".into(),
                mirror_relays: vec![],
            },
        )
        .unwrap();
        let outbox = outbox::Outbox::open(
            &dir.join("relay.sqlite"),
            config::Mirror {
                relays: vec![],
                blossom: vec!["https://mirror.example".into()],
            },
        )
        .unwrap();
        outbox.attach_storage(state.clone());
        let public = Config::default_for_proxy("https://instance.example", 8080)
            .unwrap()
            .public_json();
        let app = App {
            blossom: almond::create_app(state.clone()),
            relay,
            branding: Arc::new(branding::Branding::open(&dir, public)),
            boot_id: "test".into(),
            admin: None,
            outbox: outbox.clone(),
            signer: Default::default(),
        };
        let upload = |bytes: &'static [u8], mirrored: bool| {
            let hash = hex::encode(sha2::Sha256::digest(bytes));
            let expiration = (Timestamp::now().as_secs() + 600).to_string();
            let auth = EventBuilder::new(Kind::Custom(24242), hash.clone())
                .tags([
                    Tag::parse(["t", "upload"]).unwrap(),
                    Tag::parse(["x", &hash]).unwrap(),
                    Tag::parse(["expiration", &expiration]).unwrap(),
                ])
                .finalize(&key)
                .unwrap();
            let req = Request::builder()
                .method(Method::PUT)
                .uri("/upload")
                .header(
                    header::AUTHORIZATION,
                    format!(
                        "Nostr {}",
                        base64::engine::general_purpose::STANDARD.encode(auth.as_json())
                    ),
                )
                .header(header::CONTENT_TYPE, "video/mp4")
                .header("x-sha-256", &hash)
                .header(
                    header::USER_AGENT,
                    if mirrored {
                        "nostube-outbox/test"
                    } else {
                        "studio/test"
                    },
                )
                .body(Body::from(bytes))
                .unwrap();
            (req, hash)
        };
        let (request, local_hash) = upload(b"local uploaded bytes", false);
        let response = dispatch(State(app.clone()), request).await;
        assert!(response.status().is_success());
        assert!(state.file_index.get(&local_hash).await.is_some());
        let (request, mirrored_hash) = upload(b"mirrored uploaded bytes", true);
        let response = dispatch(State(app.clone()), request).await;
        assert!(response.status().is_success());
        assert!(state.file_index.get(&mirrored_hash).await.is_some());
        let conn = relay::connect(&dir.join("relay.sqlite")).unwrap();
        let owner = |hash: &str| {
            conn.query_row(
                "SELECT author,mirrored FROM blob_owner WHERE hash=?",
                [hash],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
            )
            .unwrap()
        };
        assert_eq!(owner(&local_hash), (key.public_key().to_hex(), false));
        assert_eq!(owner(&mirrored_hash), (key.public_key().to_hex(), true));
        let count = |hash: &str| {
            conn.query_row(
                "SELECT COUNT(*) FROM outbox WHERE kind='blob' AND ref_id=?",
                [hash],
                |r| r.get::<_, i64>(0),
            )
            .unwrap()
        };
        assert_eq!(count(&local_hash), 1);
        assert_eq!(count(&mirrored_hash), 0);
        // PUT /report must reach the relay directly (ADR 0011), never Almond: Almond's own
        // report_access stays Off, so a routing regression here would answer 404.
        let report = EventBuilder::new(Kind::Custom(1984), "")
            .tags([Tag::parse(["p", &key.public_key().to_hex()]).unwrap()])
            .finalize(&Keys::generate())
            .unwrap();
        let req = Request::builder()
            .method(Method::PUT)
            .uri("/report")
            .body(Body::from(report.as_json()))
            .unwrap();
        assert_eq!(
            dispatch(State(app.clone()), req).await.status(),
            StatusCode::ACCEPTED
        );
        // NIP-05 is readable cross-origin; no creator and no managed key: no names.
        let req = Request::builder()
            .uri("/.well-known/nostr.json?name=_")
            .body(Body::empty())
            .unwrap();
        let res = dispatch(State(app.clone()), req).await;
        assert_eq!(res.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert_eq!(res.headers()[header::CONTENT_TYPE], "application/json");
        let body = axum::body::to_bytes(res.into_body(), 1 << 10)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
            serde_json::json!({ "names": {} })
        );
        // The manifest comes from the branding, not the shell.
        let req = Request::builder()
            .uri("/manifest.webmanifest")
            .body(Body::empty())
            .unwrap();
        let res = dispatch(State(app.clone()), req).await;
        assert_eq!(
            res.headers()[header::CONTENT_TYPE],
            "application/manifest+json"
        );
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-cache");
        let body = axum::body::to_bytes(res.into_body(), 1 << 12)
            .await
            .unwrap();
        assert_eq!(body, app.branding.manifest());
        // The dispatch seam is identical for a successful PUT /mirror descriptor. Keep
        // this boundary test offline: Almond's fetching/SSRF policy is not replaced here.
        conn.execute("DELETE FROM blob_owner WHERE hash=?", [&mirrored_hash])
            .unwrap();
        let metadata = state.file_index.get(&mirrored_hash).await.unwrap();
        let descriptor =
            serde_json::to_value(state.create_blob_descriptor(&mirrored_hash, &metadata)).unwrap();
        let mut mirror_app = app;
        mirror_app.blossom = Router::new().route(
            "/mirror",
            axum::routing::put(move || {
                let descriptor = descriptor.clone();
                async move { Json(descriptor) }
            }),
        );
        let (mut request, _) = upload(b"mirrored uploaded bytes", true);
        *request.uri_mut() = "/mirror".parse().unwrap();
        let response = dispatch(State(mirror_app.clone()), request).await;
        assert!(response.status().is_success());
        assert_eq!(owner(&mirrored_hash), (key.public_key().to_hex(), true));
        assert_eq!(count(&mirrored_hash), 0);
        let mut public = Config::default_for_proxy("https://instance.example", 8080).unwrap();
        public.reach = config::Reach::Public;
        public.site_hosting = config::SiteHosting::Nsite;
        public.nsite.domain = "site.example".into();
        mirror_app.branding.set_base(public.public_json());
        *mirror_app.signer.lock() = Some(Ok(key.clone()));
        let req = Request::builder()
            .uri("/?q=hello%20world")
            .body(Body::empty())
            .unwrap();
        let response = dispatch(State(mirror_app.clone()), req).await;
        assert_eq!(response.status(), StatusCode::FOUND);
        assert_eq!(
            response.headers()[header::LOCATION],
            "https://site.example/?q=hello%20world"
        );
        let req = Request::builder()
            .uri("/")
            .header(header::ACCEPT, "application/nostr+json")
            .body(Body::empty())
            .unwrap();
        let response = dispatch(State(mirror_app.clone()), req).await;
        assert_eq!(
            response.status(),
            StatusCode::OK,
            "NIP-11 has precedence over the site redirect"
        );
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "application/nostr+json"
        );
        let req = Request::builder()
            .uri("/embed.html")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            dispatch(State(mirror_app), req).await.status(),
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn writer_blobs_cannot_script_the_admin_origin_or_delete_what_others_own() {
        use base64::Engine;
        use nostr::prelude::{EventBuilder, FinalizeEvent, Keys, Kind, Tag, Timestamp};
        use sha2::Digest;
        let dir = std::env::temp_dir().join(format!("nostube-blob-guard-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (alice, bob) = (Keys::generate(), Keys::generate());
        let mut cfg = almond::Config::defaults();
        cfg.storage_path = dir.join("blossom");
        cfg.public_url = Some("https://instance.example".into());
        cfg.allowed_npubs = vec![alice.public_key(), bob.public_key()];
        cfg.storage_min_free = 0;
        cfg.storage_max_size = 1 << 20;
        let state = almond::build_state(&cfg.validate().unwrap()).await.unwrap();
        let relay = relay::Relay::open(
            &dir.join("relay.sqlite"),
            relay::RelayConfig {
                writers: vec![alice.public_key(), bob.public_key()],
                name: "t".into(),
                description: "t".into(),
                mirror_relays: vec![],
            },
        )
        .unwrap();
        let outbox = outbox::Outbox::open(
            &dir.join("relay.sqlite"),
            config::Mirror {
                relays: vec![],
                blossom: vec![],
            },
        )
        .unwrap();
        outbox.attach_storage(state.clone());
        let public = Config::default_for_proxy("https://instance.example", 8080)
            .unwrap()
            .public_json();
        let app = App {
            blossom: almond::create_app(state.clone()),
            relay: relay.clone(),
            branding: Arc::new(branding::Branding::open(&dir, public)),
            boot_id: "t".into(),
            admin: None,
            outbox,
            signer: Default::default(),
        };
        let auth = |key: &Keys, verb: &str, hash: &str| {
            let expiration = (Timestamp::now().as_secs() + 600).to_string();
            let event = EventBuilder::new(Kind::Custom(24242), verb)
                .tags([
                    Tag::parse(["t", verb]).unwrap(),
                    Tag::parse(["x", hash]).unwrap(),
                    Tag::parse(["expiration", &expiration]).unwrap(),
                ])
                .finalize(key)
                .unwrap();
            format!(
                "Nostr {}",
                base64::engine::general_purpose::STANDARD.encode(event.as_json())
            )
        };
        let upload = |key: &Keys, bytes: &'static [u8], mime: &str| {
            let hash = hex::encode(sha2::Sha256::digest(bytes));
            let req = Request::builder()
                .method(Method::PUT)
                .uri("/upload")
                .header(header::AUTHORIZATION, auth(key, "upload", &hash))
                .header(header::CONTENT_TYPE, mime)
                .header("x-sha-256", &hash)
                .header(header::CONTENT_LENGTH, bytes.len())
                .body(Body::from(bytes))
                .unwrap();
            (req, hash)
        };
        let delete = |key: &Keys, hash: &str| {
            Request::builder()
                .method(Method::DELETE)
                .uri(format!("/{hash}"))
                .header(header::AUTHORIZATION, auth(key, "delete", hash))
                .body(Body::empty())
                .unwrap()
        };

        // An HTML blob is served inert: no sniffing, no script, no same-origin access.
        let (req, page) = upload(
            &alice,
            b"<script>fetch('/api/admin/config')</script>",
            "text/html",
        );
        let res = dispatch(State(app.clone()), req).await;
        assert!(
            res.status().is_success(),
            "{:?}",
            axum::body::to_bytes(res.into_body(), 4096).await
        );
        let res = dispatch(
            State(app.clone()),
            Request::builder()
                .uri(format!("/{page}.html"))
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert!(res.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap()
            .contains("sandbox"));

        // Bob may not delete Alice's blob; Alice may, until a stored event uses it.
        assert_eq!(
            dispatch(State(app.clone()), delete(&bob, &page))
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
        assert!(state.file_index.get(&page).await.is_some());
        let (req, video) = upload(&alice, b"video bytes", "video/mp4");
        assert!(dispatch(State(app.clone()), req)
            .await
            .status()
            .is_success());
        let event = EventBuilder::new(Kind::Custom(21), "v")
            .tags([Tag::parse([
                "imeta",
                &format!("url https://instance.example/{video}.mp4"),
                &format!("x {video}"),
            ])
            .unwrap()])
            .finalize(&alice)
            .unwrap();
        assert!(matches!(
            relay.ingest(event).await,
            nostr::prelude::RelayMessage::Ok { status: true, .. }
        ));
        assert_eq!(
            dispatch(State(app.clone()), delete(&alice, &video))
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
        assert!(state.file_index.get(&video).await.is_some());
        assert_eq!(
            dispatch(State(app.clone()), delete(&alice, &page))
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        assert!(state.file_index.get(&page).await.is_none());

        // A chunked upload larger than the remaining quota is refused before any chunk lands.
        let hash = hex::encode(sha2::Sha256::digest(b"x"));
        let req = Request::builder()
            .method(Method::PATCH)
            .uri("/upload")
            .header(header::AUTHORIZATION, auth(&alice, "upload", &hash))
            .header("x-sha-256", &hash)
            .header("upload-type", "video/mp4")
            .header("upload-length", (2u64 << 20).to_string())
            .header("upload-offset", "0")
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .header(header::CONTENT_LENGTH, "1")
            .body(Body::from(&b"x"[..]))
            .unwrap();
        assert_eq!(
            dispatch(State(app.clone()), req).await.status(),
            StatusCode::INSUFFICIENT_STORAGE
        );

        // The studio cannot be framed; the embed player can.
        let res = dispatch(
            State(app.clone()),
            Request::builder()
                .uri("/studio/")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(res.headers()[header::X_FRAME_OPTIONS], "DENY");
        let res = dispatch(
            State(app),
            Request::builder()
                .uri("/embed.html")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert!(res.headers().get(header::X_FRAME_OPTIONS).is_none());
    }

    #[test]
    fn a_play_starts_only_with_a_get_from_the_beginning() {
        let req = |method: Method, range: Option<&str>| {
            let mut builder = Request::builder().method(method).uri("/x");
            if let Some(range) = range {
                builder = builder.header(header::RANGE, range);
            }
            is_play_start(&builder.body(Body::empty()).unwrap())
        };
        assert!(req(Method::GET, None));
        assert!(req(Method::GET, Some("bytes=0-")));
        assert!(
            !req(Method::GET, Some("bytes=0-1")),
            "Safari's probe, a real start follows"
        );
        assert!(
            !req(Method::GET, Some("bytes=512-")),
            "a seek or a later chunk"
        );
        assert!(!req(Method::GET, Some("bytes=-256")), "a tail request");
        assert!(!req(Method::HEAD, None));
    }

    #[test]
    fn a_play_counts_only_a_served_video_or_playlist() {
        let res = |status: StatusCode, mime: &str| {
            Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, mime)
                .body(Body::empty())
                .unwrap()
        };
        assert!(is_served_video(&res(StatusCode::OK, "video/mp4")));
        assert!(is_served_video(&res(
            StatusCode::PARTIAL_CONTENT,
            "video/webm; codecs=vp9"
        )));
        assert!(is_served_video(&res(
            StatusCode::OK,
            "application/vnd.apple.mpegurl"
        )));
        assert!(is_served_video(&res(
            StatusCode::OK,
            "application/x-mpegurl"
        )));
        assert!(!is_served_video(&res(
            StatusCode::NOT_MODIFIED,
            "video/mp4"
        )));
        assert!(!is_served_video(&res(StatusCode::NOT_FOUND, "video/mp4")));
        assert!(
            !is_served_video(&res(StatusCode::OK, "image/jpeg")),
            "thumbnails stay out"
        );
        assert!(
            !is_served_video(&res(StatusCode::OK, "text/vtt")),
            "text tracks stay out"
        );
    }

    #[test]
    fn a_blob_hash_lowercases_and_rejects_other_names() {
        let hash = "ab".repeat(32);
        assert_eq!(blob_hash(&hash), Some(hash.clone()));
        assert_eq!(blob_hash(&format!("{hash}.mp4")), Some(hash.clone()));
        let upper = "AB".repeat(32);
        assert_eq!(blob_hash(&upper), Some("ab".repeat(32)));
        assert_eq!(blob_hash("feed.xml"), None);
        assert_eq!(blob_hash("nothex64.mp4"), None);
        assert_eq!(blob_hash(""), None);
    }

    /// Serves `bytes` via `PUT /upload` with the key's Blossom auth; returns the sha256.
    fn upload_request(key: &nostr::prelude::Keys, bytes: &'static [u8]) -> (Request<Body>, String) {
        use base64::Engine;
        use nostr::prelude::FinalizeEvent;
        use sha2::Digest;
        let hash = hex::encode(sha2::Sha256::digest(bytes));
        let expiration = (nostr::prelude::Timestamp::now().as_secs() + 600).to_string();
        let auth =
            nostr::prelude::EventBuilder::new(nostr::prelude::Kind::Custom(24242), hash.clone())
                .tags([
                    nostr::prelude::Tag::parse(["t", "upload"]).unwrap(),
                    nostr::prelude::Tag::parse(["x", &hash]).unwrap(),
                    nostr::prelude::Tag::parse(["expiration", &expiration]).unwrap(),
                ])
                .finalize(key)
                .unwrap();
        let req = Request::builder()
            .method(Method::PUT)
            .uri("/upload")
            .header(
                header::AUTHORIZATION,
                format!(
                    "Nostr {}",
                    base64::engine::general_purpose::STANDARD.encode(auth.as_json())
                ),
            )
            .header(header::CONTENT_TYPE, "video/mp4")
            .header("x-sha-256", &hash)
            .body(Body::from(bytes))
            .unwrap();
        (req, hash)
    }

    #[tokio::test]
    async fn a_start_of_a_named_video_counts_one_play_and_seeks_and_probes_count_none() {
        use nostr::prelude::{EventBuilder, FinalizeEvent, Keys, Kind, Tag};
        use std::sync::atomic::{AtomicUsize, Ordering};
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nostube-play-count-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let key = Keys::generate();
        let mut cfg = almond::Config::defaults();
        cfg.storage_path = dir.join("blossom");
        cfg.public_url = Some("https://instance.example".into());
        cfg.allowed_npubs = vec![key.public_key()];
        cfg.storage_min_free = 0;
        let state = almond::build_state(&cfg.validate().unwrap()).await.unwrap();
        let relay = relay::Relay::open(
            &dir.join("relay.sqlite"),
            relay::RelayConfig {
                writers: vec![key.public_key()],
                name: "test".into(),
                description: "test".into(),
                mirror_relays: vec![],
            },
        )
        .unwrap();
        relay.set_count_plays(true);
        let outbox =
            outbox::Outbox::open(&dir.join("relay.sqlite"), config::Mirror::default()).unwrap();
        outbox.attach_storage(state.clone());
        let public = Config::default_for_proxy("https://instance.example", 8080)
            .unwrap()
            .public_json();
        let app = App {
            blossom: almond::create_app(state.clone()),
            relay: relay.clone(),
            branding: Arc::new(branding::Branding::open(&dir, public)),
            boot_id: "test".into(),
            admin: None,
            outbox,
            signer: Default::default(),
        };
        let (req, video_hash) = upload_request(&key, b"a playable video");
        assert!(dispatch(State(app.clone()), req)
            .await
            .status()
            .is_success());
        let (req, stray_hash) = upload_request(&key, b"an unnamed file");
        assert!(dispatch(State(app.clone()), req)
            .await
            .status()
            .is_success());
        let video = EventBuilder::new(Kind::Custom(34235), "clip")
            .tags([
                Tag::parse(["d", "clip"]).unwrap(),
                Tag::parse([
                    "imeta",
                    &format!("url https://instance.example/{video_hash}.mp4"),
                    "m video/mp4",
                ])
                .unwrap(),
            ])
            .finalize(&key)
            .unwrap();
        relay.ingest(video.clone()).await;
        assert!(
            !relay
                .stored(nostr::prelude::Filter::new().id(video.id))
                .await
                .unwrap()
                .is_empty(),
            "the creator is a writer"
        );
        let get = |hash: &str, range: Option<&str>| {
            let mut builder = Request::builder()
                .method(Method::GET)
                .uri(format!("/{hash}.mp4"));
            if let Some(range) = range {
                builder = builder.header(header::RANGE, range);
            }
            builder.body(Body::empty()).unwrap()
        };
        let plays = |id: &str| {
            let relay = relay.clone();
            let id = id.to_owned();
            async move {
                // The counter writes in the background; wait until it has, then read once.
                for _ in 0..200 {
                    if let Some(plays) = relay.plays(365).await.unwrap().get(&id) {
                        return *plays;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                }
                panic!("no play recorded for {id}");
            }
        };
        let id = video.id.to_hex();
        // Safari's probe is not a start.
        let response = dispatch(State(app.clone()), get(&video_hash, Some("bytes=0-1"))).await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        // The full start counts one.
        let response = dispatch(State(app.clone()), get(&video_hash, None)).await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(plays(&id).await, 1);
        // A seek and an unnamed file stay out; absence is stable, so no waiting here.
        let response = dispatch(State(app.clone()), get(&video_hash, Some("bytes=4-"))).await;
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        let response = dispatch(State(app.clone()), get(&stray_hash, None)).await;
        assert_eq!(response.status(), StatusCode::OK);
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        assert_eq!(
            relay.plays(365).await.unwrap().get(&id).copied(),
            Some(1),
            "seeks count nothing"
        );
        assert_eq!(
            relay.plays(365).await.unwrap().len(),
            1,
            "unnamed files count nothing"
        );
    }

    /// #171: after a restart with `storage.s3`, uploads land in the bucket and both they and the
    /// local blobs from before are served, ranges included.
    #[tokio::test]
    async fn after_enabling_s3_uploads_go_to_the_bucket_and_local_blobs_keep_playing() {
        use fake_s3::{FakeS3, ACCESS_KEY, BUCKET, SECRET_KEY};
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tower::ServiceExt;
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nostube-s3-restart-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = FakeS3::start().await;
        let key = nostr::prelude::Keys::generate();
        let mut cfg = Config::default_for_proxy("https://instance.example", 8080).unwrap();
        cfg.allowed_writers = vec![key.public_key()];
        cfg.storage.free_space_reserve_gib = 0;
        let get = |state: &almond::AppState, name: String, range: Option<&str>| {
            let mut req = Request::builder().uri(format!("/{name}"));
            if let Some(range) = range {
                req = req.header(header::RANGE, range);
            }
            let app = almond::create_app(state.clone());
            async move {
                let res = app.oneshot(req.body(Body::empty()).unwrap()).await.unwrap();
                let status = res.status();
                (
                    status,
                    axum::body::to_bytes(res.into_body(), 1 << 20)
                        .await
                        .unwrap()
                        .to_vec(),
                )
            }
        };
        // Before: an upload on this machine.
        let local = almond::build_state(&blossom_config(&cfg, &dir, None).validate().unwrap())
            .await
            .unwrap();
        assert!(local.native_s3.is_none());
        let (req, local_hash) = upload_request(&key, b"uploaded before S3");
        assert!(almond::create_app(local.clone())
            .oneshot(req)
            .await
            .unwrap()
            .status()
            .is_success());
        drop(local);
        // The studio saved S3: the settings in the config, the secret in secrets.toml.
        cfg.storage.s3 = Some(config::S3Config {
            endpoint: fake.url(),
            bucket: BUCKET.into(),
            region: "auto".into(),
            force_path_style: true,
            access_key_id: ACCESS_KEY.into(),
        });
        assert!(
            blossom_config(&cfg, &dir, None).validate().is_err(),
            "S3 without its secret does not start"
        );
        std::fs::write(
            dir.join("secrets.toml"),
            format!("session_secret = \"x\"\ns3_secret_access_key = \"{SECRET_KEY}\"\n"),
        )
        .unwrap();
        let secret = admin::s3_secret(&dir).unwrap();
        let state = almond::build_state(&blossom_config(&cfg, &dir, secret).validate().unwrap())
            .await
            .unwrap();
        assert!(state.native_s3.is_some());
        let (req, s3_hash) = upload_request(&key, b"uploaded into the bucket");
        let res = almond::create_app(state.clone())
            .oneshot(req)
            .await
            .unwrap();
        assert!(res.status().is_success(), "{}", res.status());
        let stored = fake.keys();
        let object = stored
            .iter()
            .find(|k| k.contains(&s3_hash))
            .unwrap_or_else(|| panic!("not in the bucket: {stored:?}"));
        assert_eq!(fake.object(object).unwrap(), b"uploaded into the bucket");
        assert!(
            stored.iter().all(|k| !k.contains(&local_hash)),
            "local blobs stay local"
        );
        for (hash, bytes) in [
            (&local_hash, &b"uploaded before S3"[..]),
            (&s3_hash, &b"uploaded into the bucket"[..]),
        ] {
            assert_eq!(
                get(&state, format!("{hash}.mp4"), None).await,
                (StatusCode::OK, bytes.to_vec())
            );
            assert_eq!(
                get(&state, format!("{hash}.mp4"), Some("bytes=3-8")).await,
                (StatusCode::PARTIAL_CONTENT, bytes[3..=8].to_vec())
            );
        }
        // A duplicate upload must retry promptly, not hold the global media lock behind a move.
        fake.wait_for_upload().await;
        let migration = storage_move::open(&dir, state.clone()).unwrap();
        let outbox =
            outbox::Outbox::open(&dir.join("relay.sqlite"), config::Mirror::default()).unwrap();
        outbox.attach_storage(state.clone());
        outbox.attach_migration(migration.clone());
        let relay = relay::Relay::open(
            &dir.join("relay.sqlite"),
            relay::RelayConfig {
                writers: cfg.allowed_writers.clone(),
                name: "test".into(),
                description: "test".into(),
                mirror_relays: vec![],
            },
        )
        .unwrap();
        let app = App {
            blossom: almond::create_app(state.clone()),
            relay,
            branding: Arc::new(branding::Branding::open(&dir, cfg.public_json())),
            boot_id: "test".into(),
            admin: None,
            outbox,
            signer: Default::default(),
        };
        let gate = fake.pause_uploads().await;
        migration.start().await.unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), fake.wait_for_upload())
            .await
            .unwrap();
        let (request, _) = upload_request(&key, b"uploaded before S3");
        let busy = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            dispatch(State(app.clone()), request),
        )
        .await
        .unwrap();
        assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(busy.headers()[header::RETRY_AFTER], "5");
        // An unrelated BUD-04 request keeps its normal validation error, without X-SHA-256.
        let (request, _) = upload_request(&key, b"uploaded into the bucket");
        let (mut parts, _) = request.into_parts();
        parts.uri = "/mirror".parse().unwrap();
        parts.headers.remove("x-sha-256");
        let mirror = Request::from_parts(parts, Body::from("{}"));
        let response = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            dispatch(State(app), mirror),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        drop(gate);
        for _ in 0..500 {
            if migration.status().await["state"] != "running" {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        assert_eq!(migration.status().await["state"], "completed");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A minimal running instance: no admin router, empty relay, the embedded web build.
    async fn site_app(name: &str) -> (App, PathBuf) {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "nostube-dispatch-{name}-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut cfg = almond::Config::defaults();
        cfg.storage_path = dir.join("blossom");
        cfg.public_url = Some("https://instance.example".into());
        cfg.storage_min_free = 0;
        let state = almond::build_state(&cfg.validate().unwrap()).await.unwrap();
        let relay = relay::Relay::open(
            &dir.join("relay.sqlite"),
            relay::RelayConfig {
                writers: vec![],
                name: "test".into(),
                description: "test".into(),
                mirror_relays: vec![],
            },
        )
        .unwrap();
        let outbox =
            outbox::Outbox::open(&dir.join("relay.sqlite"), config::Mirror::default()).unwrap();
        let public = Config::default_for_proxy("https://instance.example", 8080)
            .unwrap()
            .public_json();
        let app = App {
            blossom: almond::create_app(state),
            relay,
            branding: Arc::new(branding::Branding::open(&dir, public)),
            boot_id: "boot-1".into(),
            admin: None,
            outbox,
            signer: Default::default(),
        };
        (app, dir)
    }

    async fn get(app: &App, method: Method, uri: &str) -> Response {
        dispatch(
            State(app.clone()),
            Request::builder()
                .method(method)
                .uri(uri)
                .body(Body::empty())
                .unwrap(),
        )
        .await
    }

    async fn body(res: Response) -> String {
        String::from_utf8(
            axum::body::to_bytes(res.into_body(), 1 << 22)
                .await
                .unwrap()
                .to_vec(),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn the_api_answers_config_and_health_uncached_and_nothing_else() {
        let (app, dir) = site_app("api").await;
        let res = get(&app, Method::GET, "/api/config").await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(
            body(res).await.as_bytes(),
            &app.branding.public_config()[..]
        );

        let res = get(&app, Method::GET, "/api/health").await;
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        let health: serde_json::Value = serde_json::from_str(&body(res).await).unwrap();
        assert_eq!(health["ok"], true);
        assert_eq!(health["boot"], "boot-1");

        assert_eq!(
            get(&app, Method::GET, "/api/unknown").await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get(&app, Method::POST, "/api/config").await.status(),
            StatusCode::NOT_FOUND
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn without_a_working_admin_the_admin_paths_are_unavailable_and_never_fall_to_the_site() {
        let (app, dir) = site_app("admin").await;
        for path in ["/admin", "/admin/login", "/api/admin/config"] {
            assert_eq!(
                get(&app, Method::GET, path).await.status(),
                StatusCode::SERVICE_UNAVAILABLE,
                "{path}"
            );
        }
        // `/administrator` is a site route, not the admin area.
        assert_eq!(
            get(&app, Method::GET, "/administrator").await.status(),
            StatusCode::OK
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn the_site_serves_files_its_shell_for_routes_and_refuses_writes() {
        let (app, dir) = site_app("site").await;
        // Any client route gets the app shell, revalidated on every load.
        let res = get(&app, Method::GET, "/v/some-video").await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers()[header::CONTENT_TYPE],
            "text/html; charset=utf-8"
        );
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-cache");
        // Markup injected through event text must not run: scripts load from this origin only.
        let csp = res.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap()
            .to_owned();
        let scripts = csp
            .split("; ")
            .find(|d| d.starts_with("script-src "))
            .unwrap();
        assert!(
            !scripts.contains("unsafe-inline") && !scripts.contains("unsafe-eval"),
            "{csp}"
        );
        assert!(
            csp.contains("default-src 'none'") && csp.contains("object-src 'none'"),
            "{csp}"
        );
        let page = body(res).await;
        assert!(page.contains("</html>"));
        // Every inline script of the shell is a data block, so the policy blocks nothing it ships.
        for tag in page.split("<script").skip(1) {
            let open = &tag[..tag.find('>').unwrap()];
            assert!(
                open.contains(" src=") || open.contains("application/json"),
                "{open}"
            );
        }
        // A real hashed asset is cached for good; a missing one is a 404, never the shell.
        let asset = Web::iter()
            .find(|f| f.starts_with("assets/") && f.ends_with(".js"))
            .expect("built assets");
        let res = get(&app, Method::GET, &format!("/{asset}")).await;
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(
            res.headers()[header::CACHE_CONTROL],
            "public, max-age=31536000, immutable"
        );
        assert!(res.headers()[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .contains("javascript"));
        assert_eq!(
            get(&app, Method::GET, "/assets/gone-1234.js")
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
        // Root files keep their type and are revalidated.
        let res = get(&app, Method::GET, "/embed.html").await;
        assert_eq!(res.headers()[header::CACHE_CONTROL], "no-cache");
        // Only reads reach the site.
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            assert_eq!(
                get(&app, method.clone(), "/about").await.status(),
                StatusCode::METHOD_NOT_ALLOWED,
                "{method}"
            );
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn the_studio_is_its_own_app_under_its_base_path() {
        let (app, dir) = site_app("studio").await;
        let shell = |res: Response| async move {
            assert_eq!(res.status(), StatusCode::OK);
            assert_eq!(res.headers()[header::CACHE_CONTROL], "no-cache");
            body(res).await
        };
        let studio = std::str::from_utf8(&Web::get("studio/index.html").unwrap().data)
            .unwrap()
            .to_owned();
        // `/studio`, `/studio/` and deep studio routes all get the studio's shell, not the site's.
        for path in ["/studio", "/studio/", "/studio/videos/upload"] {
            assert_eq!(
                shell(get(&app, Method::GET, path).await).await,
                studio,
                "{path}"
            );
        }
        let asset = Web::iter()
            .find(|f| f.starts_with("studio/assets/"))
            .expect("built studio assets");
        let res = get(&app, Method::GET, &format!("/{asset}")).await;
        assert_eq!(
            res.headers()[header::CACHE_CONTROL],
            "public, max-age=31536000, immutable"
        );
        let res = get(&app, Method::GET, "/studio/").await;
        let csp = res.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(
            csp.contains("script-src 'self';") && csp.contains("frame-ancestors 'none'"),
            "{csp}"
        );
        assert_eq!(res.headers()[header::X_FRAME_OPTIONS], "DENY");
        assert_eq!(
            get(&app, Method::GET, "/studio/assets/gone.js")
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn blossom_gets_uploads_blobs_and_lists_but_not_site_paths() {
        let hash = "ab".repeat(32);
        let blob = format!("/{hash}.mp4");
        for (method, path) in [
            (Method::PUT, "/upload"),
            (Method::PUT, "/mirror"),
            (Method::PATCH, "/upload"),
            (Method::HEAD, "/upload"),
            (Method::OPTIONS, "/mirror"),
            (Method::GET, "/list/npub1x"),
            (Method::GET, blob.as_str()),
            (Method::HEAD, blob.as_str()),
            (Method::DELETE, blob.as_str()),
            (Method::OPTIONS, blob.as_str()),
        ] {
            assert!(is_blossom(&method, path), "{method} {path}");
        }
        for (method, path) in [
            (Method::GET, "/upload"),
            (Method::PATCH, "/mirror"),
            (Method::POST, "/upload"),
            (Method::PUT, blob.as_str()),
            (Method::GET, "/feed.xml"),
            (Method::GET, "/"),
            (Method::DELETE, "/upload"),
            (Method::GET, "/list"),
            (Method::PUT, "/report"),
        ] {
            assert!(!is_blossom(&method, path), "{method} {path}");
        }
    }
}
