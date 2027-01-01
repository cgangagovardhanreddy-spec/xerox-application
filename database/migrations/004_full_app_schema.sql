-- =============================================================================
-- Migration: 004_full_app_schema.sql
-- Purpose:   Live PostgreSQL schema used directly by the QuickCopy Express
--            Node.js/Express backend (server.ts + server/databases.ts).
-- Target:    PostgreSQL 14+ (tested with PostgreSQL 16/17)
-- Notes:     * Contains ZERO fake/seed orders, owners, or uploaded files.
--            * Only initializes the single-row configuration tables
--              (shop_settings and rate_card) with default pricing/settings.
--            * File binaries are stored privately on disk (.data/files/) and
--              metadata is tracked in quickcopy.uploaded_files.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS quickcopy;

-- -----------------------------------------------------------------------------
-- 1. Shop Owner Accounts
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.owners (
  id            TEXT          PRIMARY KEY,
  name          VARCHAR(80)   NOT NULL,
  email         VARCHAR(254)  NOT NULL,
  phone         VARCHAR(32)   NOT NULL DEFAULT '',
  password_hash TEXT          NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_owners_name_nonempty CHECK (btrim(name) <> ''),
  CONSTRAINT chk_owners_email_nonempty CHECK (btrim(email) <> '')
);

ALTER TABLE quickcopy.owners
  ADD COLUMN IF NOT EXISTS phone VARCHAR(32) NOT NULL DEFAULT '';

ALTER TABLE quickcopy.owners
  ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_quickcopy_owners_email_lower
  ON quickcopy.owners (LOWER(email));

-- -----------------------------------------------------------------------------
-- 2. Owner Sessions (only SHA-256 hash of bearer token is stored)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.owner_sessions (
  token_hash  TEXT         PRIMARY KEY,
  owner_id    TEXT         NOT NULL REFERENCES quickcopy.owners (id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ  NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quickcopy_owner_sessions_expires
  ON quickcopy.owner_sessions (expires_at);

-- -----------------------------------------------------------------------------
-- 3. Shop Settings (single configuration row, id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.shop_settings (
  id                    SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shop_name             VARCHAR(120) NOT NULL DEFAULT 'QuickCopy Express',
  shop_address          TEXT         NOT NULL DEFAULT '',
  qr_code               VARCHAR(32)  NOT NULL DEFAULT 'XRX-MAIN',
  qr_version            INTEGER      NOT NULL DEFAULT 1 CHECK (qr_version >= 1),
  counter_open          BOOLEAN      NOT NULL DEFAULT TRUE,
  token_prefix          VARCHAR(10)  NOT NULL DEFAULT 'XRX',
  reset_token_daily     BOOLEAN      NOT NULL DEFAULT FALSE,
  shop_timezone         VARCHAR(64)  NOT NULL DEFAULT 'Asia/Kolkata',
  last_weekly_reset_key VARCHAR(16)  NOT NULL DEFAULT '',
  updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE quickcopy.shop_settings
  ADD COLUMN IF NOT EXISTS shop_address TEXT NOT NULL DEFAULT '';

ALTER TABLE quickcopy.shop_settings
  ADD COLUMN IF NOT EXISTS last_weekly_reset_key VARCHAR(16) NOT NULL DEFAULT '';

INSERT INTO quickcopy.shop_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 4. Rate Card Settings (single pricing configuration row, id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.rate_card (
  id             SMALLINT       PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  bw_single      NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (bw_single >= 0),
  bw_double      NUMERIC(10, 2) NOT NULL DEFAULT 1.50 CHECK (bw_double >= 0),
  color_single   NUMERIC(10, 2) NOT NULL DEFAULT 10.00 CHECK (color_single >= 0),
  color_double   NUMERIC(10, 2) NOT NULL DEFAULT 8.00 CHECK (color_double >= 0),
  paper_a4       NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (paper_a4 >= 0),
  paper_a3       NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (paper_a3 >= 0),
  paper_legal    NUMERIC(10, 2) NOT NULL DEFAULT 1.20 CHECK (paper_legal >= 0),
  binding_none   NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (binding_none >= 0),
  binding_staple NUMERIC(10, 2) NOT NULL DEFAULT 5.00 CHECK (binding_staple >= 0),
  binding_tape   NUMERIC(10, 2) NOT NULL DEFAULT 25.00 CHECK (binding_tape >= 0),
  binding_spiral NUMERIC(10, 2) NOT NULL DEFAULT 40.00 CHECK (binding_spiral >= 0),
  updated_at     TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

INSERT INTO quickcopy.rate_card (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Atomic Token Counter (prevents duplicate tokens under concurrent orders)
--    Uses sentinel date '1970-01-01' when reset_token_daily = FALSE.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.token_counters (
  counter_date  DATE         PRIMARY KEY,
  last_value    INTEGER      NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 6. Uploaded Files Metadata (private files live in .data/files/)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.uploaded_files (
  id             TEXT          PRIMARY KEY,
  original_name  VARCHAR(120)  NOT NULL,
  stored_name    VARCHAR(255)  NOT NULL UNIQUE,
  mime_type      VARCHAR(100)  NOT NULL,
  size_bytes     BIGINT        NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Upgrade existing deployments from 15 MB to 50 MB max upload size safely
ALTER TABLE quickcopy.uploaded_files
  DROP CONSTRAINT IF EXISTS uploaded_files_size_bytes_check;
ALTER TABLE quickcopy.uploaded_files
  ADD CONSTRAINT uploaded_files_size_bytes_check
  CHECK (size_bytes > 0 AND size_bytes <= 52428800);

-- -----------------------------------------------------------------------------
-- 7. Print Orders (real customer submissions only)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.orders (
  id                TEXT           PRIMARY KEY,
  token             VARCHAR(24)    NOT NULL,
  business_date     DATE           NOT NULL DEFAULT CURRENT_DATE,
  customer_name     VARCHAR(80)    NOT NULL,
  customer_phone    VARCHAR(32)    NOT NULL,
  file_id           TEXT           NULL REFERENCES quickcopy.uploaded_files (id) ON DELETE RESTRICT,
  file_name         VARCHAR(120)   NOT NULL,
  file_size_bytes   BIGINT         NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  file_source_label VARCHAR(80)    NOT NULL DEFAULT 'Uploaded document',
  mime_type         VARCHAR(100)   NULL,
  pages             INTEGER        NOT NULL CHECK (pages BETWEEN 1 AND 2000),
  color             VARCHAR(10)    NOT NULL CHECK (color IN ('bw', 'color')),
  sides             VARCHAR(10)    NOT NULL CHECK (sides IN ('single', 'double')),
  paper_size        VARCHAR(10)    NOT NULL CHECK (paper_size IN ('A4', 'A3', 'Legal')),
  binding           VARCHAR(16)    NOT NULL CHECK (binding IN ('none', 'staple', 'tape', 'spiral')),
  copies            INTEGER        NOT NULL CHECK (copies BETWEEN 1 AND 200),
  instructions      TEXT           NOT NULL DEFAULT '',
  needed_by         TIMESTAMPTZ    NULL,
  print_cost        NUMERIC(10, 2) NOT NULL CHECK (print_cost >= 0),
  binding_cost      NUMERIC(10, 2) NOT NULL CHECK (binding_cost >= 0),
  total_cost        NUMERIC(10, 2) NOT NULL CHECK (total_cost >= 0),
  status            VARCHAR(16)    NOT NULL DEFAULT 'pending'
                                   CHECK (status IN ('pending', 'printing', 'ready', 'completed')),
  created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  paid_at           TIMESTAMPTZ    NULL,
  file_deleted_at   TIMESTAMPTZ    NULL,
  payment_method    VARCHAR(16)    NULL CHECK (payment_method IS NULL OR payment_method IN ('Cash', 'UPI')),
  updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_quickcopy_orders_date_token UNIQUE (business_date, token)
);

ALTER TABLE quickcopy.orders
  ADD COLUMN IF NOT EXISTS file_deleted_at TIMESTAMPTZ NULL;

ALTER TABLE quickcopy.orders
  ADD COLUMN IF NOT EXISTS invoice_id VARCHAR(48) NOT NULL DEFAULT '';

-- Expand total pages check cleanly for multi-PDF orders (up to 9 files)
ALTER TABLE quickcopy.orders
  DROP CONSTRAINT IF EXISTS orders_pages_check;
ALTER TABLE quickcopy.orders
  ADD CONSTRAINT orders_pages_check
  CHECK (pages BETWEEN 1 AND 5000);

-- -----------------------------------------------------------------------------
-- 7b. Order Files (1:N — supports up to 9 PDFs per order with #XRX-001A..I IDs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.order_files (
  id               TEXT          PRIMARY KEY,
  order_id         TEXT          NOT NULL REFERENCES quickcopy.orders (id) ON DELETE CASCADE,
  file_id          TEXT          NULL REFERENCES quickcopy.uploaded_files (id) ON DELETE RESTRICT,
  file_label       VARCHAR(32)   NOT NULL,
  original_name    VARCHAR(120)  NOT NULL,
  mime_type        VARCHAR(100)  NULL,
  size_bytes       BIGINT        NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  pages            INTEGER       NOT NULL DEFAULT 1 CHECK (pages BETWEEN 1 AND 2000),
  print_mode       VARCHAR(16)   NOT NULL DEFAULT 'all',
  page_range       VARCHAR(120)  NOT NULL DEFAULT 'all',
  color_mode       VARCHAR(16)   NOT NULL DEFAULT 'bw',
  color_pages      VARCHAR(120)  NOT NULL DEFAULT '',
  bw_page_count    INTEGER       NOT NULL DEFAULT 0,
  color_page_count INTEGER       NOT NULL DEFAULT 0,
  sort_order       SMALLINT      NOT NULL DEFAULT 0,
  file_deleted_at  TIMESTAMPTZ   NULL,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS print_mode VARCHAR(16) NOT NULL DEFAULT 'all';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS page_range VARCHAR(120) NOT NULL DEFAULT 'all';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS color_mode VARCHAR(16) NOT NULL DEFAULT 'bw';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS color_pages VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS bw_page_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS color_page_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS sides_mode VARCHAR(16) NOT NULL DEFAULT 'double';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS double_sided_pages VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS bw_single_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS bw_double_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS color_single_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE quickcopy.order_files
  ADD COLUMN IF NOT EXISTS color_double_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_quickcopy_order_files_order_id
  ON quickcopy.order_files (order_id, sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_quickcopy_order_files_file_id
  ON quickcopy.order_files (file_id)
  WHERE file_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quickcopy_orders_status
  ON quickcopy.orders (status);

CREATE INDEX IF NOT EXISTS idx_quickcopy_orders_token_upper
  ON quickcopy.orders (UPPER(token));

CREATE INDEX IF NOT EXISTS idx_quickcopy_orders_created_at
  ON quickcopy.orders (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quickcopy_orders_needed_by
  ON quickcopy.orders (needed_by ASC NULLS LAST)
  WHERE status IN ('pending', 'printing');

-- -----------------------------------------------------------------------------
-- 8. Trigger: keep updated_at current on row modification
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION quickcopy.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quickcopy_orders_updated_at ON quickcopy.orders;
CREATE TRIGGER trg_quickcopy_orders_updated_at
  BEFORE UPDATE ON quickcopy.orders
  FOR EACH ROW
  EXECUTE FUNCTION quickcopy.set_updated_at();

DROP TRIGGER IF EXISTS trg_quickcopy_shop_settings_updated_at ON quickcopy.shop_settings;
CREATE TRIGGER trg_quickcopy_shop_settings_updated_at
  BEFORE UPDATE ON quickcopy.shop_settings
  FOR EACH ROW
  EXECUTE FUNCTION quickcopy.set_updated_at();

DROP TRIGGER IF EXISTS trg_quickcopy_rate_card_updated_at ON quickcopy.rate_card;
CREATE TRIGGER trg_quickcopy_rate_card_updated_at
  BEFORE UPDATE ON quickcopy.rate_card
  FOR EACH ROW
  EXECUTE FUNCTION quickcopy.set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. Host Admin Account & Sessions (single platform host account, id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.host_account (
  id            SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  username      VARCHAR(80)  NOT NULL,
  password_hash TEXT         NOT NULL,
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_host_username_nonempty CHECK (btrim(username) <> '')
);

CREATE TABLE IF NOT EXISTS quickcopy.host_sessions (
  token_hash  TEXT         PRIMARY KEY,
  expires_at  TIMESTAMPTZ  NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quickcopy_host_sessions_expires
  ON quickcopy.host_sessions (expires_at);

DROP TRIGGER IF EXISTS trg_quickcopy_host_account_updated_at ON quickcopy.host_account;
CREATE TRIGGER trg_quickcopy_host_account_updated_at
  BEFORE UPDATE ON quickcopy.host_account
  FOR EACH ROW
  EXECUTE FUNCTION quickcopy.set_updated_at();

-- -----------------------------------------------------------------------------
-- 10. Multi-Shop Tenant Support (each owner has their own isolated shop)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quickcopy.shops (
  id                    TEXT           PRIMARY KEY,
  owner_id              TEXT           NOT NULL UNIQUE REFERENCES quickcopy.owners (id) ON DELETE CASCADE,
  shop_name             VARCHAR(120)   NOT NULL DEFAULT 'QuickCopy Express',
  shop_address          TEXT           NOT NULL DEFAULT '',
  qr_code               VARCHAR(32)    NOT NULL UNIQUE,
  qr_version            INTEGER        NOT NULL DEFAULT 1 CHECK (qr_version >= 1),
  counter_open          BOOLEAN        NOT NULL DEFAULT TRUE,
  token_prefix          VARCHAR(10)    NOT NULL DEFAULT 'XRX',
  reset_token_daily     BOOLEAN        NOT NULL DEFAULT FALSE,
  shop_timezone         VARCHAR(64)    NOT NULL DEFAULT 'Asia/Kolkata',
  last_weekly_reset_key VARCHAR(16)    NOT NULL DEFAULT '',
  bw_single             NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (bw_single >= 0),
  bw_double             NUMERIC(10, 2) NOT NULL DEFAULT 1.50 CHECK (bw_double >= 0),
  color_single          NUMERIC(10, 2) NOT NULL DEFAULT 10.00 CHECK (color_single >= 0),
  color_double          NUMERIC(10, 2) NOT NULL DEFAULT 8.00 CHECK (color_double >= 0),
  paper_a4              NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (paper_a4 >= 0),
  paper_a3              NUMERIC(10, 2) NOT NULL DEFAULT 2.00 CHECK (paper_a3 >= 0),
  paper_legal           NUMERIC(10, 2) NOT NULL DEFAULT 1.20 CHECK (paper_legal >= 0),
  binding_none          NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (binding_none >= 0),
  binding_staple        NUMERIC(10, 2) NOT NULL DEFAULT 5.00 CHECK (binding_staple >= 0),
  binding_tape          NUMERIC(10, 2) NOT NULL DEFAULT 25.00 CHECK (binding_tape >= 0),
  binding_spiral        NUMERIC(10, 2) NOT NULL DEFAULT 40.00 CHECK (binding_spiral >= 0),
  created_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quickcopy_shops_qr_upper
  ON quickcopy.shops (UPPER(qr_code));

DROP TRIGGER IF EXISTS trg_quickcopy_shops_updated_at ON quickcopy.shops;
CREATE TRIGGER trg_quickcopy_shops_updated_at
  BEFORE UPDATE ON quickcopy.shops
  FOR EACH ROW
  EXECUTE FUNCTION quickcopy.set_updated_at();

CREATE TABLE IF NOT EXISTS quickcopy.shop_token_counters (
  shop_id       TEXT         NOT NULL REFERENCES quickcopy.shops (id) ON DELETE CASCADE,
  counter_date  DATE         NOT NULL,
  last_value    INTEGER      NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shop_id, counter_date)
);

ALTER TABLE quickcopy.orders
  ADD COLUMN IF NOT EXISTS shop_id TEXT NULL REFERENCES quickcopy.shops (id) ON DELETE CASCADE;

ALTER TABLE quickcopy.uploaded_files
  ADD COLUMN IF NOT EXISTS shop_id TEXT NULL REFERENCES quickcopy.shops (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_quickcopy_orders_shop_id
  ON quickcopy.orders (shop_id);

CREATE INDEX IF NOT EXISTS idx_quickcopy_uploaded_files_shop_id
  ON quickcopy.uploaded_files (shop_id);

-- Replace global token uniqueness with per-shop token uniqueness so multiple shops
-- can each have their own #XRX-001, #XRX-002, ...
ALTER TABLE quickcopy.orders
  DROP CONSTRAINT IF EXISTS uq_quickcopy_orders_date_token;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_quickcopy_orders_shop_date_token'
  ) THEN
    ALTER TABLE quickcopy.orders
      ADD CONSTRAINT uq_quickcopy_orders_shop_date_token
      UNIQUE (shop_id, business_date, token);
  END IF;
END
$$;

COMMIT;
