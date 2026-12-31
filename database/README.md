# QuickCopy Express — PostgreSQL Database

The backend ([server.ts](file:///f:/Final/server.ts) and [server/databases.ts](file:///f:/Final/server/databases.ts)) connects directly to PostgreSQL using `DATABASE_URL` from `.env`. All fake/seed/baseline data and legacy JSON database files (`.data/*.json`) have been removed.

## Active Schema (`quickcopy`)

Applied automatically on server startup and manually via `npm.cmd run db:migrate` from [`migrations/004_full_app_schema.sql`](migrations/004_full_app_schema.sql):

| Table | Purpose |
| --- | --- |
| `quickcopy.owners` | Shop owner account(s) (email + scrypt password hash, or empty hash for Google OAuth). |
| `quickcopy.owner_sessions` | Active owner bearer sessions (stored only as SHA-256 hashes). |
| `quickcopy.shop_settings` | Single-row (`id = 1`) shop name, active QR code/version, counter open/paused flag, and token settings. |
| `quickcopy.rate_card` | Single-row (`id = 1`) B&W/color print rates, paper multipliers, and binding charges. |
| `quickcopy.token_counters` | Concurrency-safe sequential token counter (`#XRX-001`, `#XRX-002`, ...). |
| `quickcopy.uploaded_files` | Metadata for real customer uploads (file bytes live privately in `.data/files/`). |
| `quickcopy.orders` | Real customer print orders, pricing calculated server-side, deadline (`needed_by`), and status lifecycle. |

> **Note:** Earlier draft SQL files (`001_initial_schema.sql`, `002_token_generation.sql`, `003_add_needed_by.sql`) target a separate `xerox_app` GCS-only design and are not used by the live server.

## Run Locally with Docker Compose

```powershell
# 1. Start PostgreSQL 17
docker compose up -d postgres

# 2. Apply schema migration (also runs automatically on server startup)
npm.cmd run db:migrate

# 3. Start the app (API + Vite frontend)
npm.cmd run dev
```

## Useful Inspection Queries

See [`queries/transactions_and_samples.sql`](queries/transactions_and_samples.sql) for read-only inspection queries (no fake INSERT data).
