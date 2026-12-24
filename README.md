<p align="center">
  <a href="https://sezergumus.github.io/koru-uptime/">
    <img alt="Koru. Quiet until something breaks. Self-hosted uptime monitoring for sites, servers, certificates, and cron jobs." src="docs/assets/readme-hero.webp" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/koru-uptime"><img alt="npm version" src="https://img.shields.io/npm/v/koru-uptime?style=flat-square&labelColor=08090a&color=10b981" /></a>
  <a href="https://github.com/Sezergumus/koru-uptime/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/Sezergumus/koru-uptime/ci.yml?branch=main&style=flat-square&label=CI&labelColor=08090a" /></a>
  <a href="https://github.com/Sezergumus/koru-uptime/pkgs/container/koru-uptime"><img alt="Docker image for amd64 and arm64" src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-10b981?style=flat-square&labelColor=08090a" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-10b981?style=flat-square&labelColor=08090a" /></a>
</p>

<p align="center">
  <a href="https://sezergumus.github.io/koru-uptime/"><strong>Website and live demo</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#a-look-inside">Screenshots</a> ·
  <a href="#configure-it-in-yaml">YAML</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#documentation">Docs</a>
</p>

Koru checks your services from your own machine and messages you when one is really down. It runs as a single Node.js process with SQLite built in, so there is no separate database to set up. In [our benchmark](docs/performance.md), it used about 93 MB of memory with 200 monitors.

## Quick start

**With npx.** You need Node.js 24 or later. Run this in an empty directory:

```sh
npx koru-uptime init
npx koru-uptime serve
```

`init` asks for an admin password. Then open http://127.0.0.1:3000, sign in as `admin`, and type the address you want to watch.

**With Docker:**

```sh
docker run -d --name koru --restart unless-stopped \
  -p 3000:3000 -v koru_data:/data \
  -e KORU_SECRET_KEY="$(openssl rand -base64 32)" \
  -e KORU_ADMIN_PASSWORD="choose-a-password" \
  ghcr.io/sezergumus/koru-uptime:0.1.1
```

Keep the secret key. If you recreate the container, Koru needs the same key to read its stored secrets. To see the generated key, run `docker exec koru printenv KORU_SECRET_KEY`. For Docker Compose, use [`docker-compose.yml`](docker-compose.yml) with a `.env` file.

## One outage, one message

<p align="center">
  <a href="https://sezergumus.github.io/koru-uptime/#how-it-works">
    <img alt="Animation: a sample service fails, Koru confirms it and turns red, then the service recovers and Koru turns green again." src="docs/assets/readme-outage.webp" width="100%" />
  </a>
</p>

<p align="center"><a href="https://sezergumus.github.io/koru-uptime/#how-it-works">Break the sample service yourself on the website.</a></p>

A single failed check does not wake you up. By default, Koru opens an incident after three failures in a row, sends one message to each channel you chose, and closes the incident after two good checks. You get one more message when the service is back. You can change both numbers for each monitor.

## What it watches

| Monitor       | What Koru checks                                                                      |
| ------------- | ------------------------------------------------------------------------------------- |
| **HTTP**      | A site or API answers with the status you expect and, if you like, contains some text |
| **TCP**       | A port accepts connections, such as a database or a mail server                       |
| **DNS**       | A name resolves and, if you like, to the address you expect                           |
| **SSL**       | A certificate is valid, with a warning before it expires                              |
| **Heartbeat** | A cron job or backup reported in on time                                              |

Koru can send alerts through **Telegram, Slack, Discord, email, and webhooks**.

## A look inside

The pictures use sample data.

**Overview.** Every line in the koru is a monitor, curling from 90 days ago to now. The dot shows how things are right now.

<img alt="The Overview page during an outage, with a red koru, the failing service, and the items that need attention." src="docs/assets/readme-overview.webp" width="100%" />

<table>
  <tr>
    <td width="50%"><img alt="The monitor list, grouped by project, with uptime and latency for each monitor." src="docs/assets/readme-monitors.webp" /></td>
    <td width="50%"><img alt="The details of one monitor, with daily availability, latency, and recent checks." src="docs/assets/readme-inspector.webp" /></td>
  </tr>
  <tr>
    <td><strong>Monitors.</strong> Grouped by project. Filter, sort, compare, and work from the keyboard.</td>
    <td><strong>Details.</strong> Daily availability, response times, the error budget, and recent checks.</td>
  </tr>
</table>

**Public status page.** Share `/status` with your users. It shows only the monitors you publish and never their addresses or raw errors.

<img alt="The public status page during an outage, with the koru and a 90-day history for each published service." src="docs/assets/readme-public-status.webp" width="100%" />

## Configure it in YAML

Add monitors in the browser, keep them in a `koru.yml` file, or do both. Monitors from the file are read-only in the browser, so the file stays the source of truth.

```yaml
version: 1

channels:
  - key: team-chat
    name: Team chat
    type: SLACK
    url: ${SLACK_WEBHOOK_URL}

defaults:
  interval_seconds: 60
  failure_threshold: 3
  recovery_threshold: 2
  channels: [team-chat]

monitors:
  - key: website
    name: Website
    type: HTTP
    url: https://example.com/health
    expected_status: 200

  - key: postgres
    name: Postgres
    type: TCP
    host: 127.0.0.1
    port: 5432

  - key: certificate
    name: Certificate
    type: SSL
    host: example.com
    port: 443
    warn_days: 14
```

Koru reads `${NAME}` values from the environment or `.env` and encrypts them before storing them. Check a file with `koru validate --config koru.yml`, and restart Koru to apply changes. The [configuration guide](docs/configuration.md) covers every field.

## Commands

You can also check something once, without a server or a database:

```sh
npx koru-uptime check https://example.com
npx koru-uptime check tcp://127.0.0.1:5432 --timeout 3000
npx koru-uptime check dns://example.com --record A
npx koru-uptime check ssl://example.com:443 --warn-days 14 --json
```

| Command              | What it does                                                             |
| -------------------- | ------------------------------------------------------------------------ |
| `koru init`          | Create `koru.yml`, `.env` with a secret key, and the admin user          |
| `koru serve`         | Run the monitors, dashboard, API, and status page                        |
| `koru run`           | Run the monitors from a YAML file with no web server                     |
| `koru check`         | Check one address and exit                                               |
| `koru validate`      | Check a YAML file without running it                                     |
| `koru status`        | Ask a running Koru how things are                                        |
| `koru setup`         | Create the admin user or reset the password                              |
| `koru backup`        | Save a safe copy of the database, even while Koru is running             |
| `koru rotate-key`    | Encrypt the stored secrets again with a new key                          |
| `koru unlock`        | Remove a lock left behind by a crash                                     |
| `koru purge-history` | Permanently delete an archived monitor and its history                   |

With npx, write `npx koru-uptime` instead of `koru`. Run `npx koru-uptime --help` for every option.

<details>
<summary><strong>How each check behaves</strong></summary>

- **HTTP:** accepts `200` to `299` by default. `--status` asks for an exact status and `--contains` for text in the body (case-sensitive, first 1 MiB). Redirects are not followed.
- **TCP:** always needs a port. Write IPv6 addresses in brackets, such as `tcp://[::1]:5432`.
- **DNS:** supports `--record A|AAAA`, `--expect <address>`, and `--server <ip[:port]>`.
- **SSL:** uses port `443` by default, checks the certificate chain and host name, and reports `DEGRADED` when the certificate expires within `--warn-days` (14 by default). `--ca <file>` adds a private certificate authority.
- **Private by default:** results leave out addresses, response bodies, DNS answers, and raw network errors.

</details>

<details>
<summary><strong>Exit codes</strong></summary>

| Exit code | Meaning                                                                           |
| --------- | --------------------------------------------------------------------------------- |
| `0`       | `UP`, valid configuration, or graceful `run` stop on `SIGINT`/`SIGTERM`           |
| `1`       | `DOWN`, `DEGRADED`, or runtime/storage ownership failure in `run`                 |
| `2`       | Invalid arguments, invalid configuration, source conflict, or unavailable command |
| `130`     | One-shot probe cancelled by `SIGINT`                                              |
| `143`     | One-shot probe cancelled by `SIGTERM`                                             |

</details>

## Run from source

You need Node.js 24 or later and pnpm 12.6.0.

```sh
git clone https://github.com/Sezergumus/koru-uptime.git
cd koru-uptime
pnpm install --frozen-lockfile
pnpm build
node dist/cli/index.js init
node dist/cli/index.js serve
```

If PowerShell blocks `pnpm`, use `pnpm.cmd`. If there is no prebuilt SQLite for your system, the install compiles it, which needs Python and C++ build tools.

<details>
<summary><strong>Development commands</strong></summary>

```sh
pnpm dev:client    # Dashboard with sample data
pnpm lint          # Lint and formatting
pnpm typecheck     # Types for the server, dashboard, and website
pnpm test          # Source tests, no internet needed
pnpm build         # Build the CLI, server, and dashboard into dist/
pnpm test:dist     # Tests for the built package
```

</details>

CI runs on Windows and Linux with Node.js 24 and 26. Koru has not been tested on macOS.

## Documentation

- [Configuration](docs/configuration.md): the `koru.yml` file, secrets, and channels
- [Server](docs/server.md): the API, sign-in, alerts, heartbeats, and the status page
- [Performance](docs/performance.md): how memory use was measured
- [Architecture](koru_architecture_and_project_documentation.md): how Koru is designed
- Internals: [engine](docs/engine.md), [storage](docs/storage.md), and [history](docs/rollups.md)

## License

[MIT](LICENSE)
