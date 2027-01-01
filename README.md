# QuickCopy Express

QuickCopy Express is a QR-based print and binding counter queue application backed by PostgreSQL. Customers scan a shop's QR code to upload documents (up to 9 files / 50 MB total), choose print options and optional binding, see instant pricing calculated on the server, and receive a live counter token. Shop owners manage the queue, QR poster, earnings, and rate card from a protected portal, and the platform host monitors registered owners and database usage from `/host`.

## How It Works

1. **Landing Page (`/`)**: Public hero page introducing QuickCopy Express with **Login** and **Create Account** buttons for owners.
2. **Owner Setup & Login (`/owner`)**:
   - First-time owner setup (password or Google Sign-In) is allowed **only** for the email configured in `OWNER_EMAIL`. Setup is blocked if `OWNER_EMAIL` is not set.
   - Requires **Shop Name**, **Owner Name**, **Owner Phone Number**, and **Shop Address**.
   - Owner sessions persist across page refreshes until explicit logout (or host pause/deletion).
3. **Owner Portal**:
   - **Queue (`/owner`)**: Shows **Waiting**, **Active in Queue**, and **Completed** counts plus the live print queue. Each uploaded file gets a sequential token + alphabet label (`#XRX-001A`, `#XRX-001B`, …) and its own 90%+ viewport PDF preview/download button.
   - **Shop QR (`/owner/qr`)**: Printable permanent shop QR poster (`/?shop=<code>`) with Copy Link, Download PNG, Print Poster, and Regenerate QR.
   - **Earnings (`/owner/earnings`)**: Daily and weekly (Mon–Sun) paid earnings with customer details grouped **Per Day** and **Per Week**. Uploaded files are permanently deleted 5 minutes after **Paid at Counter** while keeping customer name, phone, specs, and amount paid. Supports automatic Monday resets and manual weekly reset.
   - **Shop Profile (`/owner/profile`)**: Hero profile banner showing Shop Name, Owner Name, Phone, and Address, plus editable profile and Rate Card settings.
4. **Customer Order Page (`/?shop=<code>`)**:
   - Accessible only via the shop's QR link; no customer login required.
   - Supports uploading **1–9 files** (up to **50 MB combined**) with live `0–100%` upload progress bars.
   - **PDF page counts are always verified on the server** using `pdf-lib` before pricing. Unreadable, corrupted, or password-protected PDFs are rejected.
   - Uploads and form drafts survive page refreshes; once a token is generated, the live tracking screen stays locked until the order is marked **Paid at Counter**.
5. **Host Admin Console (`/host`)**:
   - Accessed via the subtle **`Cole`** creator link in the hero page footer.
   - Shows all registered owners (shop name, live MB storage usage, owner name, phone, email, address, joined date, order counts), supports **Pause/Resume** and **Delete** per owner, **Delete All Orders & Files**, and changing the host username/password.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, `qrcode`, `lucide-react`
- **Backend:** Express 4, TypeScript (`tsx`), `pdf-lib` (server-side PDF page counting), `dotenv`
- **Database:** PostgreSQL 14+ (`pg`)
- **Authentication:** `scrypt` password hashing, SHA-256 hashed DB sessions, optional Firebase Google Sign-In (`firebase-applet-config.json`)

## Environment Variables

Copy `.env.example` to `.env` for local development (never commit `.env`):

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (`postgresql://user:pass@host:5432/db`). SSL is auto-enabled for `.render.com` / `sslmode=require` or `DB_SSL=true`. |
| `OWNER_EMAIL` | Yes (for setup) | Exact email address permitted to create the first owner account (password or Google Sign-In). If unset, owner setup is blocked. |
| `POSTGRES_USER` | Local Docker | Username used by `docker-compose.yml` (default: `quickcopy`). |
| `POSTGRES_PASSWORD` | Local Docker | Password used by `docker-compose.yml`. |
| `POSTGRES_DB` | Local Docker | Database name used by `docker-compose.yml` (default: `quickcopy`). |
| `HOST_INITIAL_USERNAME` | Optional | Initial host username seeded only when `quickcopy.host_account` is empty. |
| `HOST_INITIAL_PASSWORD` | Optional | Initial host password seeded only when `quickcopy.host_account` is empty. |
| `FILES_DIR` | Optional | Directory for uploaded customer files (defaults to `.data/files`). Use this to point to a persistent disk in production. |
| `PORT` | Optional | HTTP port (defaults to `3000`). |

## Local Setup

Prerequisites: **Node.js** (20+) and **PostgreSQL 14+** (or Docker Desktop).

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env with your DATABASE_URL, POSTGRES_PASSWORD, and OWNER_EMAIL

# 3. Start PostgreSQL (via Docker Compose)
docker compose up -d --wait postgres

# 4. Run database migrations (also runs automatically on server startup)
npm run db:migrate

# 5. Start the development server (Express API + Vite frontend)
npm run dev
```

Open `http://localhost:3000` for the landing page, `http://localhost:3000/owner` for owner setup/login, and `http://localhost:3000/host` for the host admin console.

## Scripts

- `npm run dev` — Start Express API + Vite dev server (`tsx server.ts`)
- `npm run build` — Build frontend production bundle into `dist/`
- `npm start` — Run server (`tsx server.ts`; serves `dist/` when `NODE_ENV=production`)
- `npm run db:migrate` — Apply `database/migrations/004_full_app_schema.sql`
- `npm run lint` — TypeScript check (`tsc --noEmit`)

## Deployment (Render)

The repo includes `render.yaml` defining the `quickcopy-express` web service and `quickcopy-db` PostgreSQL database. Set `OWNER_EMAIL` (and optionally `HOST_INITIAL_USERNAME`, `HOST_INITIAL_PASSWORD`, and `FILES_DIR`) in Render's Environment settings before running first-time owner setup.
