# NebGov Backend API

The backend REST API for NebGov governance, handling authentication, notifications, relayer services, signaling, proposal simulation, voting rewards, leaderboard tracking, treasury management, and scheduled background jobs.

## Overview

The backend provides:
- **Authentication**: Wallet-based login with JWT tokens and refresh tokens
- **Governance Services**: Proposal simulation, voting rewards calculation, treasury stream execution
- **Relayer**: Permit-based transaction relaying for gasless delegation
- **Notifications**: Email/webhook notifications for on-chain events (via indexer integration)
- **Security Monitoring**: Real-time security alert detection and resolution
- **Leaderboard**: User activity tracking and competition management
- **Background Jobs**: Six scheduled jobs for indexing coordination, notifications, and governance tuning

## Setup

### Prerequisites
- **Node.js** 20+
- **PostgreSQL** 14+
- Stellar testnet/mainnet access (via Soroban RPC)
- NebGov Governor contract deployed

### Installation

1. Install dependencies:
```bash
pnpm install
```

2. Set up environment variables:
```bash
cp ../.env.example .env
# Edit .env with your database and Stellar credentials
```

3. Initialize database migrations:
```bash
pnpm migrate
```

4. Start development server:
```bash
pnpm dev
```

The API will be available at `http://localhost:3001` (or the port specified in `PORT`).

## Environment Variables

### Core Configuration (Required)

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `JWT_SECRET` | string | — | Secret key for signing JWT tokens. Use a strong random value in production. |
| `DATABASE_URL` | string | — | PostgreSQL connection URL: `postgresql://user:password@host:port/dbname` |
| `NODE_ENV` | string | `development` | Set to `production` for production deployments. |

### Server & Network

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `PORT` | number | `3001` | HTTP server port. |
| `FRONTEND_URL` | string | `http://localhost:3000` | Frontend URL for CORS whitelist. |
| `BACKEND_URL` | string | — | Backend base URL (used for webhook generation). |
| `STELLAR_NETWORK` | string | `testnet` | Stellar network: `testnet`, `public`, or `futurenet`. |
| `STELLAR_RPC_URL` | string | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint for Stellar operations. |
| `STELLAR_HORIZON_URL` | string | — | Stellar Horizon URL for transaction history (optional). |

### Governance Contracts

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `GOVERNOR_CONTRACT_ID` | string | — | Governor contract address. Required for proposal simulation and voting rewards. |
| `TOKEN_VOTES_CONTRACT_ID` | string | — | Token votes contract address. Optional. |
| `TIMELOCK_CONTRACT_ID` | string | — | Timelock contract address. Optional. |
| `TREASURY_CONTRACT_ID` | string | — | Treasury contract address. Optional. |
| `PROPOSAL_BONDS_ADDRESS` | string | — | Proposal bonds contract address. Optional. |
| `VOTING_REWARDS_ADDRESS` | string | — | Voting rewards contract address. Optional. |
| `CONVICTION_VOTING_ADDRESS` | string | — | Conviction voting contract address. Optional. |
| `SIGNAL_ANCHOR_CONTRACT_ID` | string | — | Signal anchor contract address. Optional. |
| `TREASURY_STREAMS_CONTRACT_ID` | string | — | Treasury streams contract address. Optional. |

### Authentication & Authorization

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `ADMIN_SECRET` | string | — | Admin authorization header value (plain text; hashed on comparison). |
| `RELAYER_SECRET_KEY` | string | — | Stellar private key for relayer permit signing. Base64-encoded. |

### Notifications

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `NOTIFICATION_PROCESSOR_INTERVAL_MS` | number | `10000` | Notification processor polling interval (ms). |
| `DELIVERY_RETRY_INTERVAL_MS` | number | `60000` | Failed notification retry interval (ms). |
| `EMAIL_PROVIDER_API_URL` | string | — | Email provider API endpoint. |
| `EMAIL_PROVIDER_API_KEY` | string | — | Email provider API key. |
| `EMAIL_FROM_ADDRESS` | string | — | Sender email address for notifications. |
| `TELEGRAM_BOT_TOKEN` | string | — | Telegram bot token for push notifications (optional). |

### Background Jobs

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `SIGNAL_ANCHOR_INTERVAL_MS` | number | `60000` | Signal anchor polling interval (ms). |
| `SIGNAL_ANCHOR_ON_CHAIN` | boolean | `false` | Automatically post signaling results on-chain. |
| `SIGNAL_RESULTS_CACHE_TTL_MS` | number | `300000` | Signaling results cache TTL (5 min). |
| `GOVERNANCE_TUNING_ANALYZER_INTERVAL` | number | (dynamic) | Governance tuning analyzer polling interval. |
| `VOTING_REWARDS_INTERVAL_MS` | number | `3600000` | Voting rewards epoch polling interval (1 hour). |
| `VOTING_REWARDS_EPOCH_BUDGET` | bigint | — | Budget allocation for voting rewards epoch. Required to enable the job. |
| `VOTING_REWARDS_AUTO_ROLL` | boolean | `false` | Auto-roll voting rewards epochs when complete. |
| `TREASURY_STREAMS_INTERVAL_MS` | number | `60000` | Treasury streams executor interval (ms). Only runs if `TREASURY_STREAMS_CONTRACT_ID` is set. |

### Proposal Simulation

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `PROPOSAL_SIMULATION_ACCOUNT` | string | — | Funded Stellar account for read-only proposal simulations. |

### Security & Monitoring

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `SECURITY_ALERT_WEBHOOK_URL` | string | — | Webhook URL for security alerts. |
| `SECURITY_SCAN_INTERVAL_MS` | number | `300000` | Security monitor polling interval (5 min). |

### Leaderboard & Snapshots

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `SNAPSHOT_MIN_DELTA` | number | — | Minimum change to trigger leaderboard update. |
| `SNAPSHOT_RETENTION_DAYS` | number | — | Days to retain historical snapshots. |

### Relayer Limits

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `RELAYER_DAILY_PERMIT_LIMIT` | number | — | Maximum permits per delegator per day. |

### Logging

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `LOG_LEVEL` | string | `info` | Pino log level: `debug`, `info`, `warn`, `error`. |
| `LOG_MIGRATIONS` | boolean | `false` | Log database migration details. |

### Indexer Integration

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `INDEXER_URL` | string | — | Indexer API base URL for event polling and verification. |

## Background Jobs

All jobs are started in `src/index.ts` and use the shared job health tracker for monitoring.

### 1. Security Monitor (`securityMonitorService`)
**File**: `src/services/security-monitor.ts`
**Interval**: `SECURITY_SCAN_INTERVAL_MS` (default: 5 min)

Monitors for security anomalies and generates alerts. Sends webhook notifications if `SECURITY_ALERT_WEBHOOK_URL` is configured.

```bash
# Optional: Enable webhook notifications
SECURITY_ALERT_WEBHOOK_URL=https://your-webhook-url
SECURITY_SCAN_INTERVAL_MS=300000
```

### 2. Notification Processor (`notificationProcessor`)
**File**: `src/jobs/notification-processor.ts`
**Interval**: `NOTIFICATION_PROCESSOR_INTERVAL_MS` (default: 10 sec)

Reads events from the indexer's `event_log` table and evaluates notification rules. Sends emails/webhooks to subscribed users. Runs independently from the indexer to avoid blocking chain polling.

```bash
NOTIFICATION_PROCESSOR_INTERVAL_MS=10000
EMAIL_PROVIDER_API_URL=https://api.your-email-provider.com
EMAIL_PROVIDER_API_KEY=your-api-key
EMAIL_FROM_ADDRESS=notifications@nebgov.app
```

### 3. Delivery Retry (`deliveryRetry`)
**File**: `src/jobs/delivery-retry.ts`
**Interval**: `DELIVERY_RETRY_INTERVAL_MS` (default: 60 sec)

Retries failed email/webhook deliveries with exponential backoff. Marks notifications as permanently failed after max retries.

```bash
DELIVERY_RETRY_INTERVAL_MS=60000
```

### 4. Signal Anchor Service (`signalAnchorService`)
**File**: `src/jobs/signal-anchor.ts`
**Interval**: `SIGNAL_ANCHOR_INTERVAL_MS` (default: 60 sec)

Finalizes off-chain signaling polls and optionally posts results on-chain (if `SIGNAL_ANCHOR_ON_CHAIN=true`). Requires the signal-anchor contract and Relayer secret key.

```bash
SIGNAL_ANCHOR_INTERVAL_MS=60000
SIGNAL_ANCHOR_CONTRACT_ID=CXXXXXXX...
SIGNAL_ANCHOR_ON_CHAIN=false
RELAYER_SECRET_KEY=base64-encoded-secret-key
```

**Enable on-chain anchoring** (requires relayer setup):
```bash
SIGNAL_ANCHOR_ON_CHAIN=true
```

### 5. Governance Tuning Analyzer (`governanceTuningAnalyzer`)
**File**: `src/jobs/governance-tuning-analyzer.ts`
**Interval**: Dynamic (tracks historical governance metrics)

Analyzes historical voting data and generates governance tuning recommendations. Triggered by the analyzer's internal logic based on voting patterns.

No configuration needed; starts automatically.

### 6. Voting Rewards Epoch Service (`votingRewardsEpochService`)
**File**: `src/jobs/voting-rewards-epoch.ts`
**Interval**: `VOTING_REWARDS_INTERVAL_MS` (default: 1 hour)

Computes and publishes voting participation reward epochs. Only runs if `VOTING_REWARDS_EPOCH_BUDGET` is set (which enables the job).

```bash
VOTING_REWARDS_INTERVAL_MS=3600000
VOTING_REWARDS_EPOCH_BUDGET=1000000000000  # Minimum to enable
VOTING_REWARDS_AUTO_ROLL=false
VOTING_REWARDS_ADDRESS=CXXXXXXX...
RELAYER_SECRET_KEY=base64-encoded-secret-key
```

### 7. Treasury Streams Executor (`treasuryStreamsExecutor`)
**File**: `src/jobs/treasury-streams-executor.ts`
**Interval**: `TREASURY_STREAMS_INTERVAL_MS` (default: 60 sec)

Executes due treasury stream intervals (payments). Only starts if `TREASURY_STREAMS_CONTRACT_ID` is configured.

```bash
TREASURY_STREAMS_CONTRACT_ID=CXXXXXXX...
TREASURY_STREAMS_INTERVAL_MS=60000
```

## Database Migrations

Migrations are stored in `backend/migrations/` using the `node-pg-migrate` schema.

### Run Migrations

**Up** (apply pending migrations):
```bash
pnpm migrate
```

**Down** (rollback last N migrations):
```bash
pnpm migrate down 1  # Rollback 1 migration
pnpm migrate down 3  # Rollback 3 migrations
```

### Migration Checks

Pre-commit hook validates migration filename prefixes:
```bash
pnpm check:migrations
```

Filenames must follow the pattern: `NNN_description.sql` (e.g., `001_initial_schema.sql`).

## Testing

Tests use **Jest** with **Supertest** for HTTP testing and **PostgreSQL** for database tests. Run migrations before tests.

### Run All Tests
```bash
pnpm test
```

### Run Specific Test Suite
```bash
pnpm test -- auth.test.ts
pnpm test -- security.test.ts
pnpm test -- voting-rewards-routes.test.ts
```

### Setup PostgreSQL for Local Testing

Create a test database:
```bash
psql -U postgres -c "CREATE DATABASE nebgov_test;"
```

Configure in `.env.test`:
```env
DATABASE_URL=postgresql://postgres:password@localhost:5432/nebgov_test
NODE_ENV=test
JWT_SECRET=test-secret
```

Tests automatically run migrations before execution.

## Route Groups

### Authentication (`/auth`)
- `POST /auth/challenge` — Get a login challenge nonce
- `POST /auth/login` — Sign in with wallet signature
- `POST /auth/refresh` — Refresh expired access token

**Rate limit**: Global limiter only (10 req/min recommended via config update)

### Governance (`/proposals`, `/governance-tuning`, `/proposal-simulation`)
- Proposal listing, voting, and simulation endpoints
- Governance tuning recommendations

### Leaderboard (`/leaderboard`)
- User activity scores and rankings
- Historical snapshots

### Notifications (`/notifications`)
- Subscribe/unsubscribe to events
- Notification history

### Relayer (`/relayer`)
- Submit signed permits for gasless delegation
- Permit daily budget tracking per delegator

**Rate limit**: 10 req/min per IP

### Security (`/security`)
- Security alerts listing and resolution
- Security monitoring stats
- Guardian veto history

### Voting Rewards (`/voting-rewards`)
- Epoch tracking and reward calculations
- User participation rewards

### Treasury (`/treasury`)
- Treasury stream management
- Balance and transaction history

### Signaling (`/signaling`)
- Off-chain polling endpoints
- Poll results and weighted tallies

## OpenAPI / Swagger Documentation

In development mode, Swagger UI is available at `http://localhost:3001/docs` with OpenAPI spec at `http://localhost:3001/openapi.json`.

Disabled in production (`NODE_ENV=production`).

## Error Handling

All routes return JSON error responses:

```json
{ "error": "Description of the error" }
```

Common HTTP status codes:
- **400**: Bad request / validation failure
- **401**: Missing or invalid authentication token
- **403**: Insufficient permissions (admin routes)
- **404**: Resource not found
- **429**: Rate limit exceeded
- **500**: Internal server error

## Health Check

Endpoint: `GET /health`

Returns job health status:
```json
{
  "status": "ok|degraded",
  "timestamp": "2026-12-17T12:00:00Z",
  "ready": true,
  "jobs": {
    "notification-processor": { "lastRun": "...", "healthy": true },
    "signal-anchor": { "lastRun": "...", "healthy": true }
  }
}
```

## Logging

Uses **Pino** for structured logging with `pino-http` middleware.

Configure log level via `LOG_LEVEL`:
```bash
LOG_LEVEL=debug   # Verbose; use in development
LOG_LEVEL=info    # Default; production
LOG_LEVEL=warn    # Warnings and errors
LOG_LEVEL=error   # Errors only
```

Pretty-print logs locally (dev only):
```bash
NODE_ENV=development pnpm dev | npx pino-pretty
```

## Development

### Add a New Route

1. Create a file in `src/routes/` (e.g., `src/routes/my-feature.ts`)
2. Export a Router:
```typescript
import { Router } from "express";
const router = Router();

router.get("/my-endpoint", (req, res) => {
  res.json({ message: "Hello" });
});

export default router;
```

3. Mount in `src/index.ts`:
```typescript
import myFeatureRouter from "./routes/my-feature";
app.use("/my-feature", myFeatureRouter);
```

### Add a New Job

1. Create a file in `src/jobs/` with a service class (e.g., `MyJobService`)
2. Implement `start()` and `stop()` methods
3. Register with `jobHealthTracker` in `start()`
4. Mount in `src/index.ts`'s bootstrap function

### Database Connection

Access the shared Postgres pool:
```typescript
import pool from "../db/pool";

const result = await pool.query("SELECT * FROM users WHERE id = $1", [userId]);
```

## Troubleshooting

### "Missing required environment variable: JWT_SECRET"
Set `JWT_SECRET` in `.env` to any strong random value.

### Database connection fails
Check `DATABASE_URL` format: `postgresql://user:password@host:port/dbname`

### Migrations fail
Ensure PostgreSQL is running and the database exists:
```bash
psql postgresql://user:password@host:port -c "CREATE DATABASE dbname;"
```

### Jobs not running
Check logs: `LOG_LEVEL=debug pnpm dev`

Verify required env vars for each job are set (e.g., `VOTING_REWARDS_EPOCH_BUDGET` for voting rewards).

## Resources

- [Stellar Soroban Docs](https://developers.stellar.org/docs/learn/soroban)
- [Express.js Docs](https://expressjs.com/)
- [Pino Logger Docs](https://getpino.io/)
- [node-pg-migrate Docs](https://salsita.github.io/node-pg-migrate/)
