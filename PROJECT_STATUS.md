# Koru project status

Last updated: 2026-12-24.

## Saved checkpoint

- Completed Phase 1 (Steps 0-6), Phase 2 (durable `notification_outbox`, AES-256-GCM secret storage via `KORU_SECRET_KEY`, `${ENV}` interpolation, webhook/SMTP/console delivery, heartbeats, local `koru setup`, authenticated `koru serve [--headless]`, `koru status`), Phase 3 (live React/Vite UI connected to REST + SSE, session auth, sanitized `/status` stream with standalone preview fallback), Phase 4 (200-monitor resource benchmark and `node:sqlite` reassessment in `docs/performance.md`, plus `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `koru.example.yml`, and `MIT` `LICENSE`), Extensions (built-in `TELEGRAM`/`SLACK`/`DISCORD` channels in YAML/UI/notifier, `koru backup`/`unlock`/`rotate-key`/`purge-history`, UI channel CRUD, `DELETE /api/monitors/:key/history`, `SSL` `ca_file`, `--tls-cert`/`--tls-key` direct TLS on `koru serve`, and `--quiet`/`--log-level` on `koru run`), and Onboarding (`koru-uptime` package name, `koru init`, built-in `.env`/`--env-file` loading, zero-config `koru serve`, `setup --if-missing`, and single-command `docker-compose.yml`).
- Latest verification is recorded below: 206 source tests, 9 compiled `dist/` tests, full lint/typecheck, production Vite + TypeScript build, and isolated 200-monitor benchmark.
- Released `v0.1.1` (2026-12-24): `koru-uptime@0.1.1` on npm, `ghcr.io/sezergumus/koru-uptime:0.1.1` for amd64 and arm64, and a GitHub release. CI passed on the release commit `c86b69d` on Windows and Linux with Node 24 and 26. The npm package was started from the registry on Windows and the amd64 image was run locally.
- Released `v0.1.0` (2026-12-24): `koru-uptime@0.1.0` on npm and `ghcr.io/sezergumus/koru-uptime:0.1.0` for amd64 and arm64. CI passed on the tagged commit on Windows and Linux with Node 24 and 26.

## Working agreement

- Conversations with the owner are in Turkish.
- Repository content and all GitHub-bound material are in English.
- Product and implementation decisions live in `context.md` and `koru_architecture_and_project_documentation.md`.
- Read `AGENTS.md` when starting or continuing a task.

## Completed

- Clarified monitor health/mode separation, anti-flapping thresholds, YAML/UI ownership, uptime and percentile calculations, persistence, shutdown, and engine ownership in the project documents.
- Created the private ESM TypeScript package, pnpm lockfile, strict NodeNext configuration, Biome configuration, editor settings, and a Git repository.
- Implemented database-free HTTP, TCP, DNS, and SSL probes with bounded timeouts, external cancellation, and sanitized diagnostics.
- Implemented `koru check`, help/version output, option validation, JSON/human results, and documented exit codes.
- Added offline loopback HTTP/TCP/UDP DNS/TLS fixtures and source/compiled CLI tests.
- Added a GitHub Actions matrix for Node 24/26 on Windows/Linux. The remote workflow has not been run.
- Added repository startup instructions and this handoff so a new chat in the same project can recover the task context.
- Completed Phase 1 step 3: SQLite storage and engine ownership, documented in `docs/storage.md`.
- Added pinned `better-sqlite3` and its development types; dependency build-script permission is limited to that exact version in `pnpm-workspace.yaml`.
- Added STRICT schema 1 and transactional, versioned migrations for settings, monitors, state, checks, and incidents.
- Added validated monitor persistence, bounded history reads/batched writes, atomic check/state/incident transitions, mode/configuration lifecycle handling, and explicit restart invalidation/reconciliation.
- Added exclusive local-directory ownership with random tokens, periodic heartbeats, file-identity checks, safe release, and explicit stale/crashed-lock recovery behavior.
- Added offline migration/storage/ownership tests, including a real child process, plus compiled storage integration and a CLI check that forbids SQLite loading/file creation.
- Completed Phase 1 step 4: the internal monitoring engine, documented in `docs/engine.md`.
- Added the pure bounded-streak health state machine, a monotonic min-heap scheduler with one wake timer and bounded concurrency, and an ordered bounded write buffer.
- Integrated startup invalidation/reconciliation, ownership/configuration checks, post-commit data events, isolated subscriber errors, and idempotent shutdown with a five-second probe grace and late-result protection.
- Added explicit SIGINT/SIGTERM binding, safe failure cleanup, deterministic clock/randomness tests, real loopback HTTP integration, and a compiled engine persistence/shutdown test.
- Completed Phase 1 step 5, documented in `docs/rollups.md`.
- Added immutable numbered migration 2 for coverage cursors/spans, hourly/daily aggregates, progress/sealed horizons, and durable aggregation work. Migration 1 remains unchanged; unavailable schema 1 health history stays UNOBSERVED.
- Added exact nearest-rank hourly p95 from successful checks, mergeable sparse 1 ms histograms, explicit overflow count/maximum behavior, weighted sums/counts, and approximate merged daily/long-range quantiles.
- Added confirmed, time-weighted UTC coverage with explicit UNKNOWN/stale/process-downtime/inactive-mode gaps, configuration resets, graceful observation finish, and conservative crash/restart handling.
- Added resumable bounded hourly stages, atomic daily publication, source sealing, idempotent transactional watermarks, and dependency-safe incremental pruning with raw/hourly/daily defaults of 24 hours/30 days/400 days.
- Integrated one cancellable maintenance timer, a horizon behind pending/in-flight results, post-slice maintenance events, one-page incremental vacuum, and size-budgeted PASSIVE checkpoints using NOOP active-frame counters.
- Added offline source/compiled history tests, actual schema 1 upgrade/rollback and inactive-mode coverage tests, hourly/daily publication rollback, pinned-reader/checkpoint deferral tests, and hour-boundary engine tests with buffered/in-flight results. Both source and compiled one-shot checks explicitly forbid SQLite loading/file creation.
- Completed Phase 1 step 6, documented in `docs/configuration.md`.
- Added the pinned `yaml` 2.9.1 dependency and `src/core/config.ts`: strict versioned validation that rejects unknown fields, duplicate keys, aliases/anchors/tags/multiple documents, unsupported types (HEARTBEAT has a dedicated message), invalid ranges, `${NAME}` environment references, and credential-looking URL query values. It reuses the storage normalization rules. Diagnostics carry only paths or line/column positions and fixed messages.
- Added `koru validate --config <file> [--json]`: no probes, no SQLite import, no files created; exit 2 for invalid or unreadable files.
- Added `KoruDatabase.atomically` and `src/core/configSync.ts`: one immediate transaction that creates, updates, archives removed keys, reactivates returning keys as UNKNOWN, returns paused/maintenance YAML monitors to ACTIVE, performs no writes for identical monitors, and fails whole (rolled back) on a UI-owned key collision (`SOURCE_CONFLICT`) or any storage error. Name-only changes keep health and incidents.
- Added `koru run --config <file> [--data-dir <dir>] [--json]` (`src/cli/run.ts`, lazily imported so `check`/`validate` never load SQLite): validate, open the data directory with exclusive ownership (default `./data`), sync, start the delivered engine with the file's retention, print sanitized human/JSON-lines events (`started`, `check`, `state`, `incident`, `stopped`), and stop gracefully on SIGINT/SIGTERM. Exit codes: 0 graceful stop, 1 runtime/ownership/storage failure, 2 invalid configuration or source conflict.
- Retention from the file is applied to engine maintenance at start (defaults 24 hours/30 days/400 days). No numbered migration was needed because retention is not persisted; shipped migrations 1 and 2 are unchanged.
- Reload stays explicit and offline: restart `koru run` to re-sync. No in-process reload or watcher is exposed.
- Added offline tests: config validation/redaction, validate CLI (including a no-SQLite/no-file hook), sync idempotence/history/ownership/rollback/paging against real SQLite, in-process `run` with injected signals (persistence, redaction, rerun, ownership, UI collision, retention mapping, output format, multi-monitor DOWN incident), and compiled validate/run tests.
- Implemented the mock-driven web UI (`src/client/`) with Vite, React, React Router, and Tailwind CSS:
  - Configured isolated frontend TypeScript checking (`tsconfig.client.json`) and static asset bundling (`dist/client/`), keeping runtime dependencies restricted to `better-sqlite3` and `yaml`.
  - Added client domain models (`project` and `group` dimensions for multi-path project grouping), deterministic 18-monitor and 220-monitor scale datasets with 90-day daily and 24-hour hourly roll-up buckets, time-weighted uptime math (`UP / (UP + DEGRADED + DOWN)`, excluding unobserved/inactive gaps), clean target formatting, YAML/CLI/heartbeat `curl` snippet generators, and public `/status` target/secret sanitization (`test/clientModel.test.ts`).
  - Added an interactive client store with simulated in-place SSE check updates, `koru.yml` ownership guards (`409 Conflict` when attempting to edit or pause YAML-owned monitors while permitting immediate probes), `DEMO_MODE` (`403 Forbidden` mutation guard), anti-flapping transition simulation, project filtering, and dataset preset switching (`Default 18`, `Scale 220`, `First-run empty`, `Loading skeletons`).
  - Built the inset workspace frame with left sidebar project switcher, collapsible project-grouped monitor list (`By project` / `By layer` / `Flat`) with `+ Add path` per project, custom dropdown menus (`custom-select.tsx`), right-click context menus (`context-menu.tsx`), bottom-right floating toast stack (`toast-viewport.tsx`), `450px` right-side inspector drawer (segmented `Overview` and `Configuration & CLI`, 24h SVG p95 latency sparkline, 90d monochrome coverage bar, recent checks, and previous/next monitor navigation), slide-over monitor creation/editing drawer, incidents timeline, engine/SQLite/outbox settings view, project-grouped sanitized public `/status` page, `Cmd/Ctrl+K` command palette with section headers, and keyboard navigation (`J/K`, `Enter`, `Esc`, `N`, `R`, `P`, `E`, `/`, `G M/I/S/P`, `?`).
  - Added power-user features and visual refinements:
    - Subtle ambient gradient mesh canvas on the workspace inset background (`styles.css`).
    - Mini system summary health card in the sidebar (`app-shell.tsx`).
    - Protocol monogram badges (`Globe`, `Server`, `Network`, `ShieldCheck`, `Clock`) with status-tinted borders and backgrounds (`protocol-badge.tsx`).
    - Left accent indicator line on selected monitor rows (`before:w-[3px] before:bg-white` in `monitor-row.tsx`).
    - Rich hover popover cards on 30-day and 90-day uptime bars with date, uptime %, latency metrics, and downtime duration (`uptime-bar.tsx`).
    - 24-hour SVG sparkline anomaly/spike beacon markers and interactive spike tags (`latency-sparkline.tsx`).
    - Horizontal latency percentile benchmark distribution bar (`p50`, `p90`, `p95`, `p99`) with tail latency badge in the inspector drawer (`latency-percentile-bar.tsx`).
    - Smart token search syntax (`is:down`, `is:degraded`, `is:issues`, `type:...`, `project:...`, `layer:...`) with quick-insert suggestion pills (`monitors-page.tsx`).
    - Segmented row density mode switcher (`Comfortable` 46px vs `Compact` 36px) for high-density monitoring (`monitors-page.tsx`).
    - High-contrast multi-selection checkboxes (`monitor-row.tsx` & `monitor-card.tsx`), `Ctrl/Cmd+Click` toggle, view-order `Shift+Click` range selection matching active project/layer grouping, and floating bottom batch action bar (`Run checks`, `Pause`, `Resume`, `Compare (2)`, `Esc` clear) (`batch-actions-bar.tsx`).
    - Live SSE stream radar pulse beacon and real-time probe telemetry ticker in the sidebar (`app-shell.tsx`).
    - 30-day SLO error budget burn bar (`error-budget-bar.tsx`) with allowable vs consumed downtime metrics and 99.9%/99.99% targets.
    - Interactive CLI Simulator (`terminal-probe-console.tsx`) accessible via the inspector `CLI Simulator` tab or row context menu ("Test in CLI Simulator"), showing DNS/TCP/TLS/HTTP latency breakdowns.
    - Visual 7-day incident cascade Gantt timeline chart (`incident-timeline.tsx`) highlighting correlated simultaneous outages.
    - Dedicated `/compare` route (`compare-page.tsx`) with two clean side-by-side endpoint cards, hover-scrubbed overlaid 24-hour response curve, and aligned metric diff matrix (deselects sidebar `Monitors` tab so clicking `Monitors` returns directly to the list).
    - High-density grid tile view (`monitor-card.tsx`) with view mode switcher (`List` vs `Grid`).
    - Multi-criteria monitor sorting (`Latency High→Low`, `Uptime Lowest`, `Issues first`, `Name A→Z`) and docked split inspector (`monitors-page.tsx`).
    - Brand identity and live favicon integration: added the geometric Koru spiral mark (`src/client/brand.ts`, `src/client/koru-logo.tsx`) and tagline (`Quiet until something breaks.`) across the sidebar (`app-shell.tsx`), public `/status` header/footer (`public-status-page.tsx`), HTML title/OpenGraph metadata and static fallback (`index.html`, `src/client/public/favicon.svg`, `src/client/public/og-banner.png`), live health-synced browser tab favicon (`useDynamicFavicon`), theme-aware README lockup/hero banners (`docs/assets/koru-logo-dark.svg`, `docs/assets/koru-logo-light.svg`, `docs/assets/koru-banner-dark.svg`, `docs/assets/koru-banner-light.svg`), 1280×640 OpenGraph social preview (`docs/assets/koru-og-banner.png`), restructured `README.md`, and unit checks in `test/clientModel.test.ts`.
    - Interaction, motion, and craft pass (`src/client/`): aligned `styles.css` with custom easing curves (`--ease-out`, `--ease-drawer`), `13px` base scale, `:active` tactile press feedback, GPU-composited transitions (`@starting-style` drawer/popover/toast entrances, `scaleX` budget bar, compositor-only radar pulse), comprehensive `prefers-reduced-motion` / `prefers-reduced-transparency` / `prefers-contrast` support, touch-safe `.hover-reveal` controls, shared sliding `SegmentedControl` (`segmented-control.tsx`), capture-phase `Esc` + arrow-key navigation in `CustomSelect` and `ContextMenuOverlay`, pause-on-hover/hidden and swipe-to-dismiss gestures in `ToastViewport`, seamless `MicroUptimeBar` scrubbing with viewport-flipping tooltips, continuous 1:1 pointer scrubbing on `LatencySparkline` and `/compare`, sticky translucent group headers and workspace-centered `BatchActionsBar`, keyboard focus rings (`focus-visible`) and `scrollIntoView` row tracking, stale state reset on monitor switches, AA tertiary contrast (`#7A8089`), and strict health-only semantic color discipline across `ProtocolBadge`, checkboxes, `/compare` series, and status tickers.
- Completed Phase 2 (documented in `docs/server.md` and `docs/configuration.md`):
  - Added `src/core/crypto.ts` (AES-256-GCM `v1:` envelopes with random 96-bit nonces and AAD, per-user salted `scrypt` password hashing, `timingSafeEqual` token checks, SHA-256 token hashing, and `${NAME}` environment template helpers).
  - Added immutable Migration 3 (`src/core/migrations/003Phase2.ts`) rebuilding `monitors` and `checks` with FK integrity checks for `HEARTBEAT`, project/group/status-page metadata, and creating `secrets`, `channels`, `notification_outbox`, `heartbeat_tokens`, `users`, and `sessions` as STRICT tables.
  - Extended `KoruDatabase.commitTransition()` to atomically enqueue `notification_outbox` rows (`incident:<id>:<opened|resolved>:<channel>`) in the same transaction as the triggering check, state transition, and incident lifecycle change.
  - Lifted Phase 1 YAML limitations in `src/core/config.ts` and `src/core/configSync.ts`: added `channels` (`CONSOLE`, `WEBHOOK`, `SMTP`), `${ENV}` interpolation in URL/header/credential fields, `HEARTBEAT` monitors in `serve` mode, `project`/`group`/`published` metadata, and absent-channel validation while preserving `${ENV}` references and rejecting literal secrets.
  - Added `src/core/notifier.ts` (`NotificationDispatcher` with HMAC-SHA256 signed webhooks, lazy-loaded `nodemailer` SMTP, console delivery, exponential retry backoff up to 10 attempts, sanitized errors, and `DEMO_MODE` suppression).
  - Extended `src/core/scheduler.ts` and `src/core/engine.ts` with single-timer `HEARTBEAT` deadline/grace tracking (`HEARTBEAT_MISSED` / `HEARTBEAT_FAILED_SIGNAL`), in-memory decrypted runtime monitor resolution, immediate check triggers, and dynamic single-monitor reloads without resetting unrelated monitors.
  - Added `src/server/` (`rateLimit.ts`, `auth.ts`, `viewModels.ts`, `app.ts`) and CLI commands `koru setup`, `koru serve [--headless]`, and `koru status` (SQLite/Express-free API client). Enforced `HttpOnly; SameSite=Strict` cookies, `Secure` over HTTPS, same-`Origin` browser mutation checks, `409 Conflict` YAML guards, `403 DEMO_MODE` guards, redacted heartbeat access logs, and strict public `/status` sanitization.
- Completed Phase 3 (live web UI integration in `src/client/`):
  - Added `src/client/api.ts` and `src/client/login-page.tsx`, and updated `monitor-store.tsx`, `monitor-form-drawer.tsx`, `public-status-page.tsx`, `app.tsx`, and `app-shell.tsx` to hydrate from `/api/workspace` + live `/api/events` SSE and `/api/public/status` + `/api/public/events` SSE when served by `koru serve`, while preserving standalone mock-dataset preview mode for `pnpm dev:client`.
- Completed Phase 4 (measurements and release readiness):
  - Added `scripts/benchmark.ts` and documented isolated 200-monitor resource measurements (`90.0 MB` initial / `92.4 MB` active RSS headless; `90.2 MB` initial / `92.9 MB` active RSS with SPA on Node `v24.9.0` Windows) and the `better-sqlite3` vs `node:sqlite` reassessment in `docs/performance.md`.
  - Added `Dockerfile`, `.dockerignore`, `koru.example.yml`, and repository `LICENSE` (`MIT`).

- Completed Extensions (documented in `docs/storage.md`, `docs/configuration.md`, and `docs/server.md`):
  - Added immutable Migration 4 (`src/core/migrations/004Extensions.ts`) enabling `TELEGRAM`, `SLACK`, and `DISCORD` channels in SQLite, plus `NotificationDispatcher` delivery, YAML `${ENV}` parsing, UI channel CRUD (`POST/PATCH/DELETE /api/channels`), `SettingsPage` channel management, and `MonitorFormDrawer` channel selection.
  - Added `deleteMonitorHistory(key)`, `rotateSecretKey(oldKey, newKey)`, `backupDatabase(destPath)`, `unlockEngineDirectory`, and `src/cli/adminOps.ts` implementing `koru backup`, `koru unlock`, `koru rotate-key`, `koru purge-history`, and `DELETE /api/monitors/:key/history`.
  - Added `SSL` `ca_file` loading relative to `koru.yml` in `src/cli/configFile.ts`, direct TLS termination (`--tls-cert`, `--tls-key`) in `koru serve`, `--quiet` / `--log-level` filtering in `koru run`, and updated `resolveConfigSecrets` so `KORU_SECRET_KEY` remains available to UI channel/monitor management even when `koru.yml` contains no `${ENV}` secrets.
  - Added offline integration tests in `test/extensions.test.ts` covering Migration 4, encrypted Telegram/Slack/Discord dispatch, operational CLIs, UI channel CRUD, history deletion, direct TLS `/healthz` + auth, `ca_file`, and `--quiet`.
- Completed Onboarding & Packaging Improvements:
  - Renamed package to `koru-uptime` (`package.json`, keeping `"private": true` until explicit publish) and updated `LICENSE` Licensor to `Sezer Gümüş`.
  - Added `src/cli/envFile.ts` for automatic `.env` and `--env-file` loading across `init`, `serve`, `run`, `setup`, `status`, and `rotate-key` while preserving shell-variable precedence and leaving `check`/`validate` untouched.
  - Added `src/cli/init.ts` (`koru init`) to scaffold `.env` (`KORU_SECRET_KEY`), starter `koru.yml`, and local `admin` credentials in one step without overwriting existing configurations.
  - Added zero-config `koru serve` (auto-loading `./koru.yml` when present or running pure UI/SQLite mode cleanly when absent), `koru setup --if-missing`, `.env.example`, `scripts/docker-entrypoint.sh`, and single-command `docker-compose.yml`.
  - Cleaned accidental paste in `koru_architecture_and_project_documentation.md` line 135 and added offline tests in `test/onboarding.test.ts`.

- Added the Koru English marketing/landing website (`website/`) and GitHub Pages deployment workflow (`.github/workflows/pages.yml`):
  - Built with the existing Vite + React + Tailwind CSS stack (`vite.site.config.ts`, `tsconfig.site.json`, `pnpm build:site` -> `dist/site/` with `base: './'`, zero new dependencies).
  - Hero section adapted from the reference layout to Koru's obsidian (`#08090A`) and emerald/indigo (`#10B981` / `#6366F1`) theme, featuring an interactive isometric 3D architecture diagram (`website/components/hero-isometric.tsx`), interactive 4-tab product showcase (`website/components/product-showcase.tsx`), architecture bento grid, verified benchmark metrics from `docs/performance.md`, and interactive Quick Start (`website/components/quick-start.tsx`).
  - Added `.github/workflows/pages.yml` to build `dist/site` and deploy via `actions/deploy-pages@v4`.
- Replaced the website hero with a centered probe-globe hero (2026-11-17, zero new dependencies):
  - `website/components/probe-globe.tsx` draws a rotating dotted globe on one 2D canvas (emerald atmosphere rim, star field, continents from `website/components/land-mask.ts`). It simulates probes leaving a single Koru node (`FRA`) for 14 example endpoints as great-circle arcs with status-coloured response trails, arrival ripples, and latency labels. The loop pauses off-screen and renders one static frame under `prefers-reduced-motion`.
  - `website/components/hero-globe.tsx` holds the headline (Inter + Instrument Serif italic), CTAs, and a glass "Live probe stream" panel fed by the same simulation (labelled `simulated`, nearest-rank p95 over the recent window). The capability strip moved under the panel.
  - At this checkpoint, `website/components/hero-isometric.tsx` was no longer imported; it was removed in the content redesign below.

- Completed the website content redesign (2026-11-17, zero new dependencies):
  - Updated desktop and mobile navigation to Overview, How it works, Product, Benchmarks, and Quick start, preserving the header CTA. Updated the hero's product anchor as well.
  - Added the five-step check lifecycle (probe, default three-failure confirmation, incident, transactional outbox, Slack/webhook delivery), horizontal on desktop and vertical on mobile. Reduced architecture to three plain text cards covering process/storage, uptime/p95, and security.
  - Replaced the hand-built product mockup with real 1440 x 900 captures from `pnpm.cmd dev:client` using its standalone mock dataset. `website/public/product-monitors.webp`, `product-inspector.webp`, and `product-public-status.webp` are 81,634 / 93,670 / 62,644 bytes respectively. The three-view segmented control supports arrow, Home, and End keys and uses a single bordered window.
  - Inlined the measurements, environment, startup/WAL data, SQLite driver comparison, and recorded decision from `docs/performance.md`. The three RSS bars show 90.0 / 92.4 / 92.9 MB against the 100 MB target; performance links now stay on the page. The benchmark was not rerun for this presentation change.
  - Kept npx, Docker, and Source quick-start modes with copyable commands and explicitly labelled illustrative terminal output. npx is marked as available after npm release because the package remains private. Added a plain closing sentence with two CTAs above the footer.
  - Removed `hero-isometric.tsx`, the old showcase implementation, and their unused decorative CSS. Core, server, client, dependencies, and publishing configuration were not changed by this task.

- Completed the approved website copy and layout refinements (2026-11-17, zero new dependencies):
  - Moved Product immediately after How it works and before Architecture. Shortened hero, architecture cards, product introduction, and closing CTA copy; retained the hero headline and lifecycle text.
  - Added an `Example data` label and click/tap enlargement for each real product screenshot. The native modal dialog supports Escape/Close, focus return, background scroll locking, and keyboard/touch scrolling at the original image size. Inspector enlargement starts at the right-hand details panel on narrow screens.
  - Kept the three RSS bars, a short environment summary, and both startup times visible. Moved the full environment/method, startup/WAL table, driver comparison, and recorded decision into a closed-by-default `Measurement details` disclosure on the same page. Recorded measurement values were preserved; benchmarks were not rerun.
  - Made Source the default installation method, kept a fixed `Run Koru locally.` heading, labelled npx `After npm release`, and shortened the illustrative terminal output. Reserved content space keeps method switches stable (less than 1 px measured height variation across modes at each checked viewport). Reduced mobile card padding for readability.
  - Work remains local to `website/` and this status record; GitHub destination availability and release review remain pending below.
- Updated repository license references to `MIT` (2026-12-16): aligned `LICENSE`, `README.md`, `package.json`, `website/app.tsx`, and `koru_architecture_and_project_documentation.md` to `MIT`.
- Replaced static test TLS `.pem` fixtures with runtime-generated ephemeral self-signed certificates in `test/helpers.ts`, replaced hex-looking mock heartbeat previews with `hb_example_*` helpers, and replaced hardcoded test token/password literals with runtime-generated ephemeral values (2026-12-16).

- Dashboard redesign, approved by the owner (2026-12-24):
  - Added the Overview home page at `/` (`overview-page.tsx`, `overview-hero.tsx`, `koru-spiral.tsx`, `mini-latency.tsx`, `daily-health.ts`): current status, the Koru mark engraved from 90 days of monitor history with the live status dot at its center and per-day details, issues, project health, and recent activity. Unknown routes now open Overview; `G O`, the sidebar, and the command palette link to it.
  - Extended the Koru mark (`koru-history.ts`, `past-day.tsx`, `wall-display.tsx`): pointing at an issue, project, or event lights its own lines; outages travel inward and recoveries outward; dragging or arrow keys move the whole header to a past day; `F` opens a full-screen wall display; the public `/status` page uses the same header; sign-in and an empty workspace show the mark asleep. The status dot leads the opening animation and changes color through a white flare.
  - The dashboard now reports a lost server connection after 5 seconds, reconnects, and reloads the workspace. Preview mode can simulate a recovery and an outage from the command palette.
  - Reworked the lower Overview (`overview-issues.tsx`, `overview-activity.tsx`): outages get the large card with their recent checks, certificates show days left, slow monitors show their usual p95; a recovered card turns green before it leaves; project day bars open that day in the koru; each incident is one row; a quiet workspace shows days without an outage and the next certificate expiry.
  - Performance: finished engravings are cached per state, the mark's geometry is computed once, the lower lists no longer re-render while dragging, pages other than Overview load as separate chunks, and hashed assets are served as immutable and gzip-compressed (`src/server/assets.ts`). Main-thread stalls in a scripted 70-step drag fell from 1101 ms to about 300 ms (compiled build, 4x CPU slowdown, headless Chrome).
  - Refined the Monitors list: one-row header, Display menu (`display-menu.tsx`), sortable aligned columns, inline diagnostics, and narrow-screen layouts with overlay navigation and inspector.
  - Added authenticated Prometheus `GET /metrics` (`src/server/metrics.ts`), public SVG badges for published monitors at `/status/badge/:key.svg` (`src/server/badge.ts`), and a Settings Integrations section.
  - Prototyped but not included by owner decision: scheduled maintenance, incident acknowledgment and notes, repeat reminders, and monitor dependencies.

- Landing page redesign (2026-12-24, no new dependencies, owner feedback applied):
  - Added the real Koru mark below the globe hero (`website/components/koru-demo.tsx`), imported from `src/client/koru-spiral.tsx` and drawn from sample history (`website/sample-history.ts`). Visitors can drag through 90 days or break a sample monitor; the five-step lifecycle (`check-flow.tsx`, formerly `how-it-works.tsx`) lights up with the outage. The owner chose to keep the globe hero, the green header button, the capability strip, and the lifecycle row.
  - Moved the mark's styles to `src/client/koru.css`, shared by the dashboard and the website.
  - Added a section on what Koru can watch, with `koru.yml` examples (`coverage.tsx`); merged architecture and benchmarks into one section without changing recorded values; simplified Quick start; rewrote the copy.
  - Retook all product pictures from the current dashboard (now including Overview, with separate phone-size pictures for narrow screens) and the social banner `og-banner.png`.

- Release preparation for 0.1.0 (2026-12-24):
  - npm package: added repository metadata, excluded the website build, and made `koru init` print the `npx` command when it runs through npx. The `private` flag was removed for the release.
  - Docker: the entrypoint clears a lock left by the same container after a crash or power loss (`scripts/docker-release-lock.mjs`, `docs/storage.md`); application files are owned by root. `.github/workflows/release.yml` publishes amd64 and arm64 images to GHCR on version tags.

- First-run work for `v0.1.1` (2026-12-24, released): an address box on the empty Overview, a dismissible notification reminder, `POST /api/channels/:key/attach`, `POST /api/resolve-address`, and a New monitor form that opens blank with every enabled non-console channel selected. Before this, a channel added in the dashboard notified nobody until each monitor was edited.

- Layout pass (2026-12-24, released in `v0.1.1`): notification dots line up with the first line of text, narrow phones no longer overlap or clip content in Incidents, Compare, Settings, the status page, the shortcuts dialog, and the monitor form, and the sign-in mark appears without an opening animation. The status dot now also lights the background behind the koru, in the color of the current state. Every page and main panel was measured in headless Chrome at widths from 320 to 1920 px; no physical phone was used.

- README rewrite (2026-12-24, after `v0.1.1`, no new version): new hero, animated outage demo, and product pictures in `docs/assets/readme-*.webp`, with shorter plain-language sections. Checked with GitHub's own Markdown rendering in headless Chrome (dark and light at 960 px, dark at 390 px), working links, and `koru validate` on the YAML example. The npm page keeps the old README until the next published version, and it loads `docs/assets/koru-banner-*.svg` from `main`, so keep those files until then.

- Website pictures (2026-12-24, no new version): replaced the eight `website/public/product-*.webp` files with captures of the `v0.1.1` dashboard.

- Removed developer tools from the dashboard (2026-12-24, same branch): simulated outages and recoveries, sample datasets, the DEMO_MODE and stream switches, and the CLI console that printed invented results. The CLI tab now shows the real `koru check` command.

## Verification evidence

- First-run work (2026-12-24, Windows, local): 206 source tests and 9 compiled `dist/` tests passed, with typecheck and lint without errors. A live `koru serve` in headless Chrome confirmed the address box on desktop and phone, a same-site redirect, a failed first check, saving a channel from Settings, and an outage webhook reaching a local receiver. CI has not run on these changes, and no real Telegram, Slack, Discord, or SMTP service was contacted.

Release preparation, verified locally on Windows (2026-12-24):

- `pnpm.cmd lint`, `typecheck`, `test` (202), `build`, and `test:dist` (9): passed.
- `npx koru-uptime` from a temporary local registry with an empty cache: version, `init`, `serve`, sign-in, and dashboard. After the release, the same commands from the public registry worked on Windows and in a clean Linux container. Not tried on macOS.
- Docker image (linux/amd64, 383 MB): first start, sign-in, restart, recovery 14 seconds after a hard kill, and refusal of a second container on the same data. The published image was pulled and started on amd64; on arm64 only Node.js and SQLite were tried, under emulation.

Verified locally on Windows after the landing page redesign (2026-12-24):

- `pnpm.cmd lint`: passed (0 errors, 17 warnings). `pnpm.cmd typecheck`, `pnpm.cmd test`, `pnpm.cmd build`, `pnpm.cmd build:site`, and `pnpm.cmd test:dist`: passed.
- Production site in headless Chrome at 390, 640, 820 (reduced motion), 1024, 1440, and 1920 px: outage demo from first failure to recovery, keyboard day selection, all product pictures, enlargement dialog, anchors, and no horizontal overflow or console errors.
- GitHub CI and the Pages deployment had not run when this record was written; see GitHub Actions for their results.

Verified locally on Windows after the dashboard redesign (2026-12-24):

- `pnpm.cmd typecheck`: passed. `pnpm.cmd test`: 202 passed. `pnpm.cmd build`: passed. `pnpm.cmd test:dist`: 9 passed.
- `pnpm.cmd lint`: failed at that checkpoint on one formatting error in `website/components/quick-start.tsx`, since fixed by the landing page redesign.
- Compiled `koru serve` with one healthy and one failing local monitor: login, live Overview, and `/metrics` checked in headless Chrome and curl. Overview and Monitors were also checked with sample data at desktop and phone widths.
- Compiled `koru serve` in headless Chrome: public status, sign-in, outage, recovery, server loss and return, and the first monitor in an empty workspace. With sample data: highlighting, day dragging and keyboard, wall display, reduced motion, phone widths, and the 220-monitor preset (143 fps during the recovery wave on this machine).
- Not verified: real browser fullscreen, which headless Chrome refuses (its handling was checked with a stub), and screen wake lock.
- Not rerun: the 200-monitor benchmark. GitHub CI was not run.

Historical checks before the redesign:

Verified locally on Windows (`win32` x64) with Node `24.9.0` and pnpm `12.6.0` against the ephemeral TLS fixture and test/mock credential cleanup (2026-12-16):

- `pnpm.cmd exec biome check` on all 10 edited source/test files: passed (0 errors, 0 warnings).
- `pnpm.cmd typecheck`: passed (`tsc --noEmit`, `tsc -p tsconfig.client.json --noEmit`, and `tsc -p tsconfig.site.json --noEmit`).
- `pnpm.cmd test`: 197 passed, none failed or skipped.
- `pnpm.cmd build`: passed (`tsc -p tsconfig.build.json` and `vite build` -> `dist/client/`).
- `pnpm.cmd test:dist`: 9 passed, none failed or skipped.
- `pnpm.cmd build:site`: passed (`vite build --config vite.site.config.ts` -> `dist/site/`).

Historical checks from the 2026-11-17 website/copy checkpoint (not rerun in full on 2026-12-16):

- `pnpm.cmd lint`: passed (151 files checked, 0 errors, 15 existing warnings outside the website; rerun 2026-11-17 after the copy/layout refinements).
- `pnpm.cmd typecheck`: passed (`tsc --noEmit`, `tsc -p tsconfig.client.json --noEmit`, and `tsc -p tsconfig.site.json --noEmit`).
- `pnpm.cmd test`: 197 passed, none failed or skipped (rerun 2026-11-17; `test/phase2Core.test.ts`, `test/server.test.ts`, `test/extensions.test.ts`, and `test/onboarding.test.ts` included, plus core-isolation verification).
- `pnpm.cmd build:site`: passed (`vite build --config vite.site.config.ts` -> `dist/site/`; rerun 2026-11-17 after the copy/layout refinements).
- Production site browser QA after the copy/layout refinements: passed in headless Chrome with reduced motion at 1440, 768, 390, and 320 px, served under `/koru-uptime/`. Verified section order, all internal anchor targets, keyboard disclosure toggling, all three screenshot assets and enlargement dialogs, keyboard image scrolling, Escape/Close, focus return and scroll restoration, keyboard screenshot selection, Source default, stable heading, and all three command-copy modes. No page/console errors or horizontal page overflow. Desktop/mobile product, quick-start, benchmark, and enlarged-image captures were visually inspected. Historical checks before these refinements covered horizontal/vertical lifecycle layout and the hero at 1440/390 px.
- `pnpm.cmd build`: passed (`tsc -p tsconfig.build.json` and `vite build` to `dist/client/`; rerun 2026-11-17).
- `pnpm.cmd test:dist`: 9 passed, none failed or skipped (rerun 2026-11-17, including compiled `dist/cli/serve.js` serving `dist/client/index.html` and authenticated `/api/monitors`).
- `node scripts/benchmark.ts`: ran against compiled `dist/cli/index.js` with 200 loopback HTTP monitors (`92.4 MB` active RSS headless, `92.9 MB` active RSS full; `docs/performance.md`, recorded prior to the extension and onboarding additions and re-verified for compilation/regression via `pnpm.cmd test` + `pnpm.cmd test:dist`).

Historical, not rerun on their own: earlier Phase 1 checkpoints recorded 179/8, 178/8, 173/8, 135/6, and 103/4 tests. The remote GitHub Actions matrix has not run.

## Next milestone: choose the scope of the next release

- The owner chooses what comes after `v0.1.1`.
- Not yet verified: delivery to real Telegram, Slack, Discord, and SMTP accounts, a physical phone, macOS, and a real ARM device.

## Current limits and local notes

- `init`, `check`, `validate`, `run`, `setup` (`--if-missing`), `serve` (optional `--config` zero-config / `--headless` / SPA / `--tls-cert` + `--tls-key`), `status`, `backup`, `unlock`, `rotate-key`, `purge-history`, `--help`, and `--version` are all implemented.
- Runtime dependencies are `better-sqlite3`, `yaml`, `express`, and `nodemailer` (lazy-loaded on SMTP delivery).
- `koru.yml` reloads remain explicit (restart `koru run` or `koru serve` to re-sync YAML changes); UI-owned monitors can be created, edited, paused, maintained, and published live via `koru serve`.
- Retention from `koru.yml` is applied while `koru run` or `koru serve` is active; it is not persisted in the database.
- On Windows, `pnpm.cmd` was used in PowerShell; real `SIGINT`/`SIGTERM` child-process delivery behavior in tests uses injected signal emitters / `child.kill('SIGTERM')`, and Linux CI (`ubuntu-latest`) has not yet run remotely.
