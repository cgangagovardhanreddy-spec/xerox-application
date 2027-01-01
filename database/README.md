# QuickCopy Express — PostgreSQL Database

The backend (`server.ts` and `server/databases.ts`) connects directly to PostgreSQL using `DATABASE_URL`. Migrations run automatically on server startup and can be executed manually with `npm run db:migrate`.

## Schema (`quickcopy`)

Defined in [`migrations/004_full_app_schema.sql`](migrations/004_full_app_schema.sql). Contains no fake or seed orders, owners, or uploaded files — only the single-row configuration tables (`shop_settings` and `rate_card`) are initialized with defaults.

| Table | Purpose |
| --- | --- |
| `quickcopy.owners` | Owner account(s): `id`, `name`, `email`, `phone`, `is_paused`, `password_hash` (`scrypt`), `created_at`. |
| `quickcopy.owner_sessions` | Active owner bearer sessions (stored only as SHA-256 hashes; cascades on owner delete). |
| `quickcopy.shop_settings` | Single-row (`id = 1`) shop name, shop address, active QR code/version, counter open/paused flag, token prefix/reset settings, and `last_weekly_reset_key`. |
| `quickcopy.rate_card` | Single-row (`id = 1`) B&W/color rates, paper multipliers, and binding charges. |
| `quickcopy.token_counters` | Row-locked atomic sequence counter for `#XRX-001`, `#XRX-002`, etc. |
| `quickcopy.uploaded_files` | Metadata for uploaded customer files (up to 50 MB / `52,428,800` bytes). File binaries are stored privately on disk (`FILES_DIR`, default `.data/files/`). |
| `quickcopy.orders` | Customer print orders, authoritative server-calculated pricing, optional `needed_by` deadline, `status`, `paid_at`, and `file_deleted_at`. |
| `quickcopy.order_files` | 1:N mapping from `orders` to uploaded files (up to 9 files per order). Assigns each file a sequential label (`#XRX-001A` … `#XRX-001I`), original name, size, server-verified PDF page count, and `file_deleted_at`. |
| `quickcopy.host_account` | Single-row (`id = 1`) platform host admin credentials (`username`, `scrypt` `password_hash`). |
| `quickcopy.host_sessions` | Active host bearer sessions (stored only as SHA-256 hashes). |

## Retention & Cleanup Behavior

- **5-minute file deletion after payment:** `purgeExpiredPaidFiles()` runs on startup, every 30 seconds, and on owner order refreshes. Once `status = 'completed'` and `paid_at <= NOW() - 5 minutes`, it detaches `file_id`, sets `file_deleted_at`, deletes rows from `quickcopy.uploaded_files`, and removes the binary files from disk. Customer details (`customer_name`, `customer_phone`, specs, `total_cost`, `paid_at`) remain intact for earnings tracking.
- **Weekly reset:** `checkAndRunWeeklyReset()` runs at the start of each new week (Monday 00:00 in `shop_timezone`, default `Asia/Kolkata`) to delete completed orders and files from previous weeks. Active (`pending`, `printing`, `ready`) orders are kept intact.

## Running Migrations Locally

```bash
# Start PostgreSQL via Docker Compose
docker compose up -d --wait postgres

# Apply schema migration
npm run db:migrate

# Inspect tables
docker exec -it quickcopy-postgres psql -U quickcopy -d quickcopy
```

See [`queries/transactions_and_samples.sql`](queries/transactions_and_samples.sql) for read-only inspection queries.
