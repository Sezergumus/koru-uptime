# Koru: Project Context & Guidelines

> This file is the **working agreement** for anyone (human or AI agent) building Koru.
> The full product spec lives in [`koru_architecture_and_project_documentation.md`](koru_architecture_and_project_documentation.md).
> If this file and the spec disagree, **raise it and update both**; never silently pick one.

---

## 1. What Koru Is (One Paragraph)

Koru is a **developer-focused**, self-hosted uptime and health monitoring engine. It probes HTTP/TCP/DNS/SSL targets, receives cron heartbeats, detects real outages (anti-flapping), and sends notifications. It runs as a **single Node.js process with embedded SQLite** and can be used through a Linear-quality web UI **or** fully headless via a CLI and a `koru.yml` file. Its identity is: **lightweight, honest, fast, and pleasant for engineers.**

---

## 2. Non-Negotiable Principles

1. **Resource efficiency is a feature.** Every dependency, timer, query, and allocation must justify itself. Target: idle RSS under 100 MB for `koru serve`, lower for headless.
2. **Native first.** Use Node built-ins (`fetch`, `node:net`, `node:dns`, `node:tls`, `node:crypto`, `node:test`, `node:util` `parseArgs`) before reaching for a package.
3. **Core is UI-agnostic.** `src/core/**` must never import from `src/server/**`, `src/client/**`, Express, or any UI code. Adapters depend on core, never the reverse.
4. **Headless is a first-class mode, not an afterthought.** Every feature must work (or fail clearly) in `koru run` and `koru serve --headless`.
5. **Honest claims only.** README numbers (RAM, latency, throughput) must come from measurements we can reproduce.
6. **Secure by default.** Auth on, secrets encrypted, public endpoints minimal and sanitized.

---

## 3. Tech Stack & Versions

| Area            | Choice                                                                   | Notes                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime         | **Node.js ≥ 24** (`engines`), eventual Docker image on **Node 26 LTS**   | Support maintained LTS releases; CI covers 24 and 26. Review support at each LTS EOL, without an odd/even version rule.                                                                                                          |
| Language        | TypeScript **5.8+ within 5.x**, `strict: true`, ESM (`"type": "module"`) | Backend uses `NodeNext`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, and `rewriteRelativeImportExtensions`. Use explicit `.ts` relative imports and `import type`. Frontend gets a separate Vite/JSX tsconfig when introduced. |
| Dev runner      | `node --watch src/cli/index.ts`                                          | Native type stripping, no `tsx`/`ts-node`.                                                                                                                                                                                       |
| Build           | `tsc` → `dist/`                                                          | Published package ships compiled JS.                                                                                                                                                                                             |
| Database        | `better-sqlite3`, raw SQL, no ORM                                        | Re-evaluate built-in `node:sqlite` in Phase 4.                                                                                                                                                                                   |
| Config file     | `yaml` package                                                           | Only parser dependency allowed.                                                                                                                                                                                                  |
| CLI parsing     | `node:util` `parseArgs`                                                  | No commander/yargs.                                                                                                                                                                                                              |
| HTTP server     | Express (lazy-loaded, `koru serve` only)                                 | Never imported by core or `koru run`.                                                                                                                                                                                            |
| Email           | `nodemailer` (lazy-loaded, only if an SMTP channel exists)               |                                                                                                                                                                                                                                  |
| Frontend        | Vite + React + React Router + Tailwind CSS                               | Static build served by the HTTP adapter.                                                                                                                                                                                         |
| Tests           | `node:test` + `node:assert/strict`                                       | Local in-process servers for probe tests; no network calls to the internet in tests.                                                                                                                                             |
| Lint/format     | Biome                                                                    | Single tool, dev-only.                                                                                                                                                                                                           |
| Package manager | pnpm                                                                     |                                                                                                                                                                                                                                  |

**Allowed runtime dependencies (v1):** `better-sqlite3`, `yaml`, `express`, `nodemailer`, plus frontend deps bundled at build time. Anything else needs a written justification in the PR/commit message.

---

## 4. Architecture Rules

```
src/core/     → engine: db, config, scheduler, probes, writeBuffer, rollup, notifier, crypto
src/server/   → HTTP adapter: Express, auth, SSE, REST, heartbeat routes, static UI
src/cli/      → `koru` binary: serve, run, check, validate, status
src/client/   → React SPA (Linear-style UI)
src/shared/   → types shared across all of the above (no runtime logic)
```

- **Probes are isolated network operations:** `(monitor, signal) => Promise<ProbeResult>`. No DB access, mutable global state, or logging side effects. Cancellation returns `CANCELLED`, never an outage.
- **Engine communicates via events** (`EventEmitter`): `check`, `stateChange`, `incidentOpened`, `incidentResolved`. Server (SSE) and CLI (logs) subscribe; core doesn't know who listens.
- **One scheduler loop** (min-heap + jitter + concurrency limit). Never one `setInterval` per monitor.
- **Batched writes:** ordinary check results flush in one transaction within 5 s or at 1,000 results. Transitions immediately commit the triggering check, state, incident, and notification outbox entry together. Events publish after commit. A crash may lose up to 5 s of ordinary samples; do not claim power-loss durability with `synchronous=NORMAL`.
- **Lazy loading:** Express, SSE, static UI, and `nodemailer` are loaded via dynamic `import()` only when the mode/config requires them.
- **Graceful shutdown:** on `SIGINT`/`SIGTERM` stop scheduling, allow in-flight checks up to 5 s, abort and await remaining checks, flush, close HTTP/SSE and DB, and release engine ownership. Aborted checks never open incidents. Only one active engine may own a data directory; SQLite writer serialization is not engine ownership.
- **Bounded work:** no overlapping checks for one monitor; overdue checks coalesce to one. Use monotonic time for scheduling/durations and UTC wall time for storage. See the spec for health transitions, configuration ownership, aggregation, and run modes.

---

## 5. Database Rules

- Apply PRAGMAs on every connection: `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `temp_store=MEMORY`, `cache_size=-8000`, `busy_timeout=5000`. `auto_vacuum=INCREMENTAL` must be set **before** the first table is created.
- **INTEGER** primary keys and **INTEGER Unix epoch seconds (UTC)** for all timestamps. No ISO strings, no `datetime('now')`.
- External/public identifiers use a stable `key` or a random token; never expose internal row IDs as security boundaries.
- Schema changes go through numbered migrations tracked in `settings.schema_version`. Never edit a shipped migration.
- Always use prepared statements (`db.prepare(...)`), cached per database connection for hot paths. Never interpolate values into SQL strings.
- `p95` uses the nearest-rank method on successful checks in JS. Persist a mergeable latency histogram alongside exact hourly p95; daily/long-range p95 is explicitly approximate. Never average percentiles. Roll-ups must complete before raw retention deletes their source data.
- Retention defaults: raw checks 24 h, hourly 30 days, daily 400 days (configurable).

Histogram version 1 uses 1 ms upper-edge bins through 300,000 ms. Larger finite latencies retain a separate overflow count/maximum; a merged percentile selecting overflow reports that maximum as a conservative upper bound, without a 1 ms error guarantee. Exact hourly p95 still uses original successful latency values. Confirmed coverage is recorded transactionally, never inferred from raw failures. Unproven open tails become UNOBSERVED on restart. Bounded maintenance advances only behind pending/in-flight observations; source pruning waits for committed dependent summaries. Automatic SQLite checkpoints are disabled; maintenance uses NOOP counters and attempts PASSIVE checkpoint only for logs of at most 1,024 active frames, otherwise reporting deferral for offline recovery. These are work bounds, not a hard I/O latency guarantee. See [roll-ups and maintenance](docs/rollups.md).

---

## 6. Code Conventions

- **Language:** communicate with the project owner in Turkish. All code identifiers, code comments, documentation, product copy, commit messages, branch names, pull requests, issues, release notes, and other GitHub-bound content must be in English.
- **Naming:** `camelCase` for variables/functions, `PascalCase` for types/components, `SCREAMING_SNAKE_CASE` for env vars and constants, `kebab-case` for file names in `client/`, `camelCase.ts` in core/server.
- **Types:** prefer `type` aliases and discriminated unions (`{ type: 'HTTP', ... } | { type: 'TCP', ... }`). Use `as const` objects instead of `enum`.
- **Errors:** probe failures return `DOWN` with a stable, sanitized error code; external cancellation returns `CANCELLED`. A probe may return `DEGRADED` when a configured warning threshold is exceeded. Everywhere else, throw typed `Error` subclasses with actionable messages.
- **Timeouts:** every network operation has an `AbortSignal` / timeout. No unbounded waits, no unbounded body reads (cap 1 MB).
- **Logging:** a tiny internal logger; `LOG_FORMAT=json` for headless/non-TTY, pretty for TTY. Never log secrets, tokens, or full request headers.
- **Comments:** explain _why_, not _what_. Every module starts with a one-line purpose comment.
- **Tests:** every probe, the scheduler, roll-up math (especially p95), config sync, and crypto helpers have unit tests. Tests must run offline and finish in seconds.
- **Commits:** Conventional Commits (`feat(core): ...`, `fix(probes): ...`, `docs: ...`). Small, focused commits.

---

## 7. Security Rules

- All management reads, writes, and private SSE require auth (scrypt-hashed admin password, `HttpOnly` + `Secure` + `SameSite=Strict` session cookie). Production serving requires HTTPS directly or through a trusted reverse proxy. State-changing browser requests also validate Origin. CLI/automation uses `KORU_API_TOKEN` compared with `crypto.timingSafeEqual` after checking equal buffer lengths.
- Public surface is limited to: `/status`, its sanitized SSE stream, `/status/badge/:key.svg` (published monitors only), `/healthz`, `/api/heartbeat/:token[/fail]`.
- Notification secrets are AES-256-GCM encrypted with `KORU_SECRET_KEY`. In `koru.yml`, secrets are `${ENV_VAR}` references only.
- The public status stream must never include targets, IPs, headers, or error bodies.
- `DEMO_MODE`: all mutations → `403`, probes limited to seeded monitors, notifications disabled.
- Targets can be private because this is a self-hosted monitor; only authenticated administrators configure them. Permit only the intended protocols, reject URL credentials, verify TLS by default, and never echo URL queries, raw network errors, or secret headers into probe output. Public endpoints are rate-limited when the server adapter is introduced.

---

## 8. Design Guidelines: "If Linear Built Koru"

**The north-star question for every screen:** _"If the Linear team designed a monitoring tool for developers, what would this look like?"_
If a design choice wouldn't feel at home inside Linear, it doesn't belong in Koru.

### 8.1 Design Philosophy

- **Built for developers, not for executives.** No vanity dashboards, giant gauges, neon glows, or "NOC wall" aesthetics. Engineers want signal, speed, and density.
- **One expressive screen.** Overview (`/`) opens with the Koru mark drawn at full size from fine silver lines: 90 days of every monitor curl inward to the live status dot. Healthy history stays silver; color comes only from issues and from the dot's light. Motion must mean something: on opening, the dot leads the line that draws the mark, lands in its center, and lights it; a light runs into the dot only when a check completes, trouble travels inward to the dot, and recovery spreads out from it. The public status page and the wall display use the same mark; sign-in and an empty workspace show it asleep. A lost connection also dims it, because unknown health must never look healthy. All other screens stay calm and dense.
- **Calm by default, loud only when it matters.** The UI is quiet grayscale until something is wrong, then color carries the message instantly.
- **Speed is a design feature.** Every interaction feels instant: optimistic updates, no full-page spinners, no layout shift when live data arrives.
- **Keyboard-first, mouse-friendly.** Everything is reachable with the keyboard; the mouse is optional, never required.
- **Opinionated defaults.** Sensible intervals, retries, and thresholds out of the box. Settings exist, but users shouldn't need them to get value.
- **Craft in the details.** Hairline borders, precise alignment, consistent spacing, subtle motion. Polish is what makes developers trust a tool.

### 8.2 Visual Language

- **Canvas & surfaces:** obsidian canvas `#08090A`, elevated panels `#0F1012`, row hover `#141518`.
- **Borders:** `1px solid rgba(255,255,255,0.06)`. No drop shadows for structure; use borders and subtle elevation only.
- **Text:** primary `#EDEDEF`, secondary `#8A8F98`, tertiary/disabled `#62666D`.
- **Semantic color is reserved for health state only:**
  - `UP` Emerald `#10B981` · `DEGRADED` Amber `#F59E0B` · `DOWN` Crimson `#EF4444` · `MAINTENANCE` Indigo `#6366F1`
  - A single neutral accent may be used for focus rings and primary actions; never decorative color.
- **Typography:** `Inter` / `Geist Sans` at `13px` base for UI; `Geist Mono` with `font-variant-numeric: tabular-nums` for **all** numbers that change (latency, status codes, uptime %, SSL days, p95). Numbers must never jitter.
- **Spacing:** 4px grid. Rows `38px` high. Generous whitespace between sections, dense inside lists.
- **Radius:** small and consistent (`6px` panels, `4px` controls, full circle for status dots).
- **Icons:** thin, monochrome line icons (e.g., Lucide) at `14–16px`. Status is a dot, not an icon.
- **Motion:** `120–200ms` ease-out transitions for drawers, palettes, and hovers. No bouncing, no decorative animation. Respect `prefers-reduced-motion`.
- **Dark mode first.** A light theme may come later, but dark is the reference design.

### 8.3 Layout & Interaction Patterns

- **Lists over cards.** Monitors are single-line rows: status dot · name · protocol badge · target · 90-day micro bar · live latency.
- **Inspector drawer, not modals.** Selecting a row opens a `420px` right-side inspector; the list stays visible. Modals only for destructive confirmation.
- **Command palette (`Cmd/Ctrl+K`)** is the primary navigation and action hub: search monitors, run a probe now, pause/resume, toggle maintenance, jump to views, copy heartbeat URL.
- **Keyboard shortcuts** (shown in tooltips and the palette): `J/K` move selection, `Enter` open, `Esc` close, `N` new monitor, `E` edit, `P` pause, `R` run check now, `G` then `O/M/I/S` go to Overview/Monitors/Incidents/Settings, `?` shortcut cheat sheet.
- **Live updates are subtle.** SSE changes update values in place with a brief highlight; never reorder rows unexpectedly under the cursor.
- **Empty states teach.** First-run screens show exactly what to do: add a monitor, or paste a `koru.yml`, or copy a `curl` heartbeat example.
- **Copy-friendly everywhere.** One-click copy for heartbeat URLs, `curl` snippets, monitor keys, and webhook signatures examples.
- **Developer affordances:** show raw response snippets, status codes, timings breakdown, and the exact assertion that failed. Show the equivalent `koru.yml` snippet for any UI-created monitor.
- **Loading:** skeleton rows that match final layout; never block the whole page.
- **Errors:** inline, specific, and actionable ("TLS handshake failed: certificate expired 2 days ago"), never generic toasts like "Something went wrong."

### 8.4 Voice & Copy

- Short, precise, lowercase-friendly, technical. Like a good commit message.
- Prefer verbs: "Run check", "Pause", "Copy URL", not "Click here to…".
- No exclamation marks, no emoji in the product UI, no marketing language.
- Times are relative with exact timestamp on hover ("3m ago" → `2026-11-07 04:12:09 UTC`).

### 8.5 Design Review Checklist

Before merging any UI work, confirm:

- [ ] Would this feel native inside Linear?
- [ ] Is color used only to communicate state?
- [ ] Do all changing numbers use tabular mono digits and avoid layout shift?
- [ ] Is every action reachable via keyboard and the command palette?
- [ ] Is the density right (no wasted card padding, no cramped text)?
- [ ] Are loading, empty, and error states designed, not defaulted?
- [ ] Does it stay fast with 200+ monitors and live SSE updates?

---

## 9. Build Order (Phase 1)

| Step | Deliverable                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Scaffold: git, `package.json` (ESM, `engines >=24`, `bin`), `tsconfig` (strict, erasable syntax), Biome, `.gitignore`, `LICENSE` |
| 1    | Probes (`http`, `tcp`, `dns`, `ssl`) as isolated operations + offline local-server tests                                         |
| 2    | `koru check` CLI command (first usable feature; no DB needed)                                                                    |
| 3    | `core/db.ts`: PRAGMAs, schema, migrations, ownership + tests                                                                     |
| 4    | Scheduler (min-heap, jitter, concurrency limit, anti-flapping) + write buffer                                                    |
| 5    | Roll-up (hourly/daily, p95, prune, incremental vacuum, WAL checkpoint)                                                           |
| 6    | `koru.yml` loader + idempotent sync + `koru run` with console notifier                                                           |

Then Phase 2 (alerting, heartbeats, headless CLI), Phase 3 (UI), and Phase 4 (extensions); see the spec's roadmap.

The first delivery ends at step 2. Future commands must fail clearly until implemented. Runtime dependencies are introduced only when a delivered feature needs them. The CLI must be tested both from `.ts` sources and from compiled `dist/` output.

Steps 0–6 are implemented: probes, `koru check`, the internal SQLite API and engine ownership, scheduler, anti-flapping state machine, ordered write buffer, roll-ups/retention, the strict `koru.yml` loader, `koru validate`, atomic idempotent YAML sync, and `koru run` with console output. See `PROJECT_STATUS.md`, `docs/storage.md`, `docs/engine.md`, `docs/rollups.md`, and `docs/configuration.md` for verification and delivered contracts. The engine uses a static monitor snapshot; `koru run` re-syncs on every start and live reload is not implemented. Secrets (`${ENV}` references, headers) are rejected until encrypted secret storage ships. Phase 2 starts with notification delivery; the notification outbox must extend the same transition transaction before delivery is enabled.

---

## 10. Definition of Done

A change is done when:

1. It follows the principles and rules above.
2. `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass.
3. It works in the relevant run modes (`serve`, `serve --headless`, `run`).
4. New behavior has tests; new config/env vars are documented in the spec.
5. No new runtime dependency was added without justification.
