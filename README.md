<p align="center">
  <img src="apps/web/public/readme-banner.png" alt="DBC Radar" width="100%">
</p>

<p align="center">
  <b>A live radar for every Meteora Dynamic Bonding Curve launch on Solana mainnet.</b><br>
  Curve progress, real buy/sell flow, holders and rug signals, streamed in real time from any Yellowstone gRPC or Solana RPC.<br>
  <b>Bring your own key:</b> paste it in the browser of your own copy, and it never leaves your machine.
</p>

<p align="center">
  <a href="https://pep3marquez.com/dbc-radar"><b>Live app</b></a> ·
  <a href="https://youtu.be/M3vhqsHJF-0"><b>Demo video</b></a> ·
  <a href="https://pep3marquez.com/dbc-radar/about">Under the hood</a> ·
  <a href="https://t.me/dbcradar_bot">Telegram alerts</a> ·
  <a href="#run-it-locally">Run it locally</a> ·
  <a href="#api">API</a>
</p>

<p align="center">
  <a href="https://youtu.be/M3vhqsHJF-0"><img src="docs/screenshots/demo-video.png" alt="Watch the DBC Radar demo (2:56)" width="720"></a><br>
  <sub>Live on Solana mainnet, recorded on the production site · <a href="https://youtu.be/JSjhEzoZ-vA">versión en español</a></sub>
</p>

---

Hundreds of tokens launch on Meteora's Dynamic Bonding Curve every hour. Most of them never graduate, many of them are rugs, and a few fill their curve in under a minute. DBC Radar watches all of them as it happens and answers, for each launch:

- **How close is it to graduating?** Progress is computed from the swap events themselves (quote reserve vs migration threshold), and the pool page draws the real bonding curve from the pool's on-chain config with every trade plotted on it.
- **Is the flow real?** Buy and sell volume in USD, unique traders, 5-minute and 1-hour flow, 1-minute candles.
- **Who holds it?** Top holders with creator / bot / fresh-wallet tags, top-10 concentration excluding the curve vault.
- **Should I worry?** A 0–100 risk score from six on-chain heuristics: the creator sold, one whale bought most of the supply, wash trading, dumping, concentrated holders, fresh wallets.
- **Tell me when it matters.** Alerts when a pool crosses 80% of its curve, graduates, or raises a strong flag: in-app toasts, browser notifications, a signed webhook and a Telegram bot where every subscriber picks their own threshold and flags.

## Screenshots

| Radar | Pool detail |
|---|---|
| ![Radar](docs/screenshots/radar.png) | ![Pool detail](docs/screenshots/pool.png) |
| **Under the hood** | **Alerts** |
| ![Under the hood](docs/screenshots/under-the-hood.png) | ![Alerts](docs/screenshots/alerts.png) |

<p align="center">
  <img src="docs/screenshots/mobile-radar.png" alt="Radar on mobile" width="260">
  &nbsp;
  <img src="docs/screenshots/mobile-pool.png" alt="Pool on mobile" width="260">
</p>

**Radar.** Every pool of the selected list is a blip on the scope: the radius is curve progress (the outer amber ring is graduation), the angle is age on a log scale, the size is 5-minute volume and the shape is risk. Buys push a blip out, sells pull it in, launches ping, graduations burst. The sweep speed follows the live event rate. Below it: new launches, near graduation, hot and graduated lists, and a live feed of every swap.

**Under the hood.** A real race that runs in your browser for 30 seconds: on the left, a naive client polling the public Solana RPC (`getSignaturesForAddress` + `getTransaction`, one call at a time) until it gets rate limited with HTTP 429; on the right, the decoded events your own stream (Yellowstone gRPC or RPC WebSocket) pushes to this tab over the same window. Below it, the live data path with throughput per source and the gRPC vs Blur latency for every signature.

## Data providers (bring your own key)

DBC Radar doesn't depend on any one vendor. Each person runs it with their own provider, set from the **Connection** page (`/settings`) of their own copy or with env vars:

| Link | What it does | Works with |
|---|---|---|
| **Yellowstone gRPC** (recommended) | The source of truth. One subscription filtered server-side to the DBC program (`dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN`) at `processed` commitment delivers every transaction with its inner instructions, so the indexer decodes the program's `emit_cpi` events (pool created, swaps, curve complete) without a single follow-up call. Reconnects resume from the last slot seen (`fromSlot`). | Helius LaserStream, Triton One, QuickNode (Yellowstone add-on), Shyft, Solami… any endpoint + x-token |
| **Solana RPC** (required, free tiers work) | Without gRPC, the transaction source (`logsSubscribe` + `getTransaction`). Always: token metadata (DAS `getAssetBatch` when available, else on-chain Metaplex / Token-2022 metadata), top holders (`getTokenLargestAccounts`), holder counts (DAS) and each DBC config account, to rebuild the pool's real bonding curve. | Any RPC with WebSocket, e.g. Helius free tier `https://mainnet.helius-rpc.com/?api-key=…`. With nothing set: the public `api.mainnet-beta.solana.com` (rate limited, misses transactions) |
| **Solami extras** (optional) | Blur WebSocket for live market cap and liquidity; Data API for holder counts and bot / fresh-wallet tags. | A [Solami](https://solami.dev) API key |

With Solami's gRPC in production the radar measured ~110 ms from a slot first appearing on the wire to the decoded event (p50). The public RPC fallback drops events as soon as it gets rate limited; the Under the hood page races both live.

## Architecture

```mermaid
flowchart LR
  subgraph Provider["Your provider (bring your own key)"]
    G[Yellowstone gRPC<br/>DBC txs + slots]
    R[Solana RPC<br/>txs fallback, metadata,<br/>holders, DBC configs]
  end
  subgraph Extras["Optional: Solami"]
    B[Blur WebSocket<br/>mcap, liquidity]
    D[Data API<br/>holder tags]
  end
  subgraph Indexer["apps/indexer (Bun)"]
    DEC[Decoder<br/>emit_cpi events via the DBC IDL]
    DB[(SQLite)]
    M[Metrics + risk]
    AL[Alerts engine]
    API[REST + SSE]
  end
  G --> DEC --> DB
  B --> DB
  D --> DB
  R --> DB
  DB --> M --> API
  M --> AL
  AL --> API
  AL --> WH[Webhook]
  AL --> TG[Telegram bot]
  API --> WEB["apps/web (Next.js)"]
  WEB --> U((You))
```

- **`apps/indexer`** (Bun, TypeScript): runtime provider settings with hot-swap (`providers.ts`), sources (`sources/yellowstone.ts`, `sources/rpc.ts`, `sources/blur.ts`), RPC enrichment (`chain/`), the DBC event decoder (`decoder/dbc.ts`, using the IDL from `@meteora-ag/dynamic-bonding-curve-sdk`), ingestion into SQLite (`bun:sqlite`), enrichment, USD prices for quote mints, metrics and risk (`metrics.ts`), the real curve (`dbc-configs.ts`), alerts (`alerts.ts`, `telegram.ts`), telemetry (`telemetry.ts`) and the HTTP API (`api/server.ts`). The types shared with the web live in `src/domain/api.ts`.
- **`apps/web`** (Next.js 16, React 19, Tailwind CSS v4): the radar scope is a single `<canvas>` drawn every frame from a mutable model; one shared Server-Sent Events connection feeds the scope, the feed, the pool page and the alert toasts; DOM updates are batched at 4 Hz. Candles use TradingView `lightweight-charts`.
- **`edge/`**: a Cloudflare Worker that serves the app under `pep3marquez.com/dbc-radar`.

## Run it locally

Requirements: [Bun](https://bun.sh) 1.2+ and git. A provider key is optional but recommended: a free [Helius](https://www.helius.dev) RPC key is enough, and any Yellowstone gRPC endpoint makes it real time.

```bash
git clone https://github.com/Pep3M/dbc-radar.git
cd dbc-radar
bun run setup   # installs deps, creates apps/indexer/.env and data/
bun dev         # indexer on :4000 + web on :3100
```

Open **http://localhost:3100/dbc-radar**. With no key it runs on the free public RPC, so expect gaps.

**Using your key.** Open **http://localhost:3100/dbc-radar/settings** (Connection), paste a Yellowstone gRPC endpoint + token and/or an RPC URL, press **Test** and then **Save & connect**. The indexer validates the provider, switches over without restarting and stores the values in its own SQLite (`data/radar.sqlite`). The key is never kept in the browser and is never sent back: the page shows only its last 4 characters. Prefer files? Set the same values as env vars in `apps/indexer/.env` (see below); values saved from the browser take precedence, and **Reset to env defaults** goes back to them.

The Connection page only accepts changes from localhost or private networks, and never when `ALLOW_SETTINGS=0`. The public deployment runs with it off: nobody should paste a key into somebody else's server.

Run the apps separately if you prefer:

```bash
cd apps/indexer && bun --watch src/index.ts           # API on :4000
cd apps/web && bun --bun next dev -p 3100            # INDEXER_URL defaults to http://localhost:4000
```

Checks: `bunx biome ci .` · `bunx tsc --noEmit -p apps/indexer` · in `apps/web`: `bunx next typegen && bunx tsc --noEmit -p .`

### Environment variables

**Indexer** (`apps/indexer/.env`; all optional, and the provider fields can be set from the browser instead):

| Variable | Default | What it does |
|---|---|---|
| `GRPC_URL` / `GRPC_TOKEN` | | Any Yellowstone gRPC endpoint and its x-token. When set, gRPC is the transaction source. |
| `GRPC_COMMITMENT` | `processed` | `processed` (fastest) or `confirmed` (waits for votes, ~0.5–1 s later). |
| `RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana RPC: transaction source without gRPC, and always used for metadata, holders and DBC configs. |
| `RPC_WS_URL` | derived from `RPC_URL` | WebSocket endpoint for `logsSubscribe`. |
| `RPC_MAX_CONCURRENCY` | `4` | Parallel `getTransaction` calls in RPC mode. |
| `SOURCE` | `grpc` with a gRPC URL, else `rpc` | Forces the transaction source. |
| `SOLAMI_API_KEY` | | Optional extras: Blur (market cap, liquidity) and Data API (holder counts, wallet tags). Without `GRPC_URL` it also enables Solami's gRPC, as before. |
| `SOLAMI_GRPC_URL` / `SOLAMI_BLUR_WS_URL` / `SOLAMI_DATA_API_URL` | solami.dev endpoints | Solami endpoints. |
| `ALLOW_SETTINGS` | `1` | `0` makes the browser Connection page read-only. |
| `PORT` | `4000` | Indexer HTTP port. |
| `DB_PATH` | `../../data/radar.sqlite` | SQLite file (relative to `apps/indexer`). |
| `RETENTION_DAYS` | `14` | Pools idle this long are deleted with their trades, tokens and old alerts, so the database stays bounded (`0` keeps everything). |
| `PUBLIC_URL` | `https://pep3marquez.com/dbc-radar` | Base URL used in alert links. |
| `ALERT_CURVE_THRESHOLD` | `0.8` | Site-wide curve alert level (`0` disables). |
| `ALERT_GRADUATIONS` | `1` | Graduation alerts on/off. |
| `ALERT_SKIP_FAST_GRADUATIONS_MS` | `60000` | Skip graduations faster than this (usually bundles). |
| `ALERT_FLAGS` | `creator_sold` | Risk flags that fire alerts (comma list, `none` disables). |
| `ALERT_WEBHOOK_URL` / `ALERT_WEBHOOK_SECRET` | | POST every alert as JSON, signed with `X-DBC-Signature: sha256=<HMAC>` when a secret is set. |
| `TELEGRAM_BOT_TOKEN` | | Runs the subscriber bot (token from @BotFather). |
| `TELEGRAM_POLLING` | `1` | Only one process may poll a bot: set `0` on every other instance (e.g. local dev while production runs it). |
| `TELEGRAM_CHAT_ID` | | Optional fixed chat or channel that receives every site-wide alert. |

**Web** (`apps/web`): `INDEXER_URL` (default `http://localhost:4000`) and `BASE_PATH` (default `/dbc-radar`).

## API

The indexer exposes everything the UI uses, so the radar doubles as a data stream for terminals and bots. In production it is reachable at `https://pep3marquez.com/dbc-radar/api/…`; locally at `http://localhost:4000/api/…`.

| Endpoint | Returns |
|---|---|
| `GET /api/pools?sort=new\|hot\|progress&limit=50` | Pool summaries: progress, price, mcap, volume, buys/sells, holders, top-10, launchpad, risk score and flags. |
| `GET /api/pools/:pool` | Everything above plus recent trades, 1m candles, real curve samples, top holders, 5m/1h flow, DAMM v2 pool after graduation. |
| `GET /api/graduated?limit=20` | Recently graduated pools with time to graduate. |
| `GET /api/stats` | Launches, graduations, volume, trades and traders (1h / 24h). |
| `GET /api/stream` | Server-Sent Events: `pool_created`, `trade`, `graduated`, `risk`, `alert`. |
| `GET /api/pipeline` | Live throughput and latency per source, gRPC vs Blur per signature. |
| `GET /api/alerts` | Alert rules, destinations (no secrets) and the last 50 alerts with their exact payloads. |
| `GET /api/health` | Source status, reconnects, last event age. |

```bash
curl -N https://pep3marquez.com/dbc-radar/api/stream
# data: {"type":"trade","pool":"…","symbol":"…","side":"buy","usdAmount":24.8,"progress":0.76,…}
```

Types for every response are in [`apps/indexer/src/domain/api.ts`](apps/indexer/src/domain/api.ts).

## Telegram alerts

Open [@dbcradar_bot](https://t.me/dbcradar_bot) and send `/start`. Defaults: curve crossing 80%, graduations (skipping sub-minute bundles) and `creator_sold`. Change them with the inline buttons or with `/threshold 50|70|80|90`, `/flags`, `/grads on|off`; `/status` shows your settings and `/stop` unsubscribes.

## Risk score

| Flag | Weight | Rule |
|---|---|---|
| `creator_sold` | 40 | The pool creator sold any amount. |
| `whale_buyer` | 25 | One wallet made more than 40% of the buy volume. |
| `concentrated` | 25 | Top 10 holders own more than 50% (with at least 20 holders, curve and DAMM vaults excluded). |
| `wash_trading` | 20 | At least 20 trades and fewer than 0.15 unique traders per trade. |
| `dumping` | 15 | 5-minute sells above 1.5× buys. |
| `fresh_wallets` | 15 | At least 5 wallets tagged `fresh` by the Solami Data API in the top 20 holders (needs the optional Solami key). |

The score is capped at 100. These are heuristics over on-chain flow, not financial advice.

## Deployment

GitHub Actions lints and type-checks, builds two images (`ghcr.io/pep3m/dbc-radar/indexer` and `/web`, based on `oven/bun:1-alpine`) and triggers a redeploy of [`docker-compose.prod.yml`](docker-compose.prod.yml) on Dokploy. Only the web container is exposed; it proxies `/dbc-radar/api/*` to the indexer, whose SQLite database lives in a volume. A Cloudflare Worker in [`edge/`](edge) serves it under `pep3marquez.com/dbc-radar`. Provider keys go in Dokploy's environment (`GRPC_URL`, `GRPC_TOKEN`, `RPC_URL`…); the compose sets `ALLOW_SETTINGS=0`, so the public Connection page is read-only.

---

Built for the Colosseum Crypto World's Fair by [pep3marquez](https://pep3marquez.com). Originally streamed with [Solami](https://solami.dev); now runs on any provider.
