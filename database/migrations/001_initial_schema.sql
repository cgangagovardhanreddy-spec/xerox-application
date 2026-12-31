-- =============================================================================
-- Migration: 001_initial_schema.sql
-- Purpose:   Online Xerox Shop — PostgreSQL Schema, Constraints, Indexes,
--            Triggers, Roles, and Row-Level Security (RLS)
-- Target:    PostgreSQL 14+ (compatible with PostgreSQL 15/16/17 & Cloud SQL)
-- Notes:     * Customers do NOT register, log in, or store OTPs/passwords.
--            * Actual PDF binaries live in private Google Cloud Storage (GCS);
--              only private storage paths (gs://...) are stored in PostgreSQL.
--            * Run inside a dedicated schema (xerox_app) with least privilege.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS xerox_app;
SET search_path TO xerox_app, public;

-- -----------------------------------------------------------------------------
-- 1. Enum Type: Token Lifecycle Status
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'token_status'
      AND n.nspname = 'xerox_app'
  ) THEN
    CREATE TYPE xerox_app.token_status AS ENUM (
      'Waiting',
      'Printing',
      'Completed',
      'Cancelled'
    );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Table: tokens
-- Stores customer submission and queue state (zero customer PII/auth columns).
--
-- Daily reset note:
--   When daily sequence reset is enabled, token_number values like 'XRX-001'
--   repeat on different business dates, so uniqueness is enforced on
--   (business_date, token_number).
--   If you configure global non-resetting tokens (reset_daily = FALSE), you may
--   additionally enforce UNIQUE (token_number) (see commented line below).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS xerox_app.tokens (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_number  VARCHAR(24)             NOT NULL,
  business_date DATE                    NOT NULL DEFAULT CURRENT_DATE,
  status        xerox_app.token_status  NOT NULL DEFAULT 'Waiting',
  created_at    TIMESTAMPTZ             NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ             NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_tokens_number_format
    CHECK (token_number ~ '^XRX-[0-9]{3,}$'),
  CONSTRAINT chk_tokens_updated_after_created
    CHECK (updated_at >= created_at),
  CONSTRAINT uq_tokens_business_date_number
    UNIQUE (business_date, token_number)
  -- Uncomment below ONLY if token numbering NEVER resets daily:
  -- , CONSTRAINT uq_tokens_number_global UNIQUE (token_number)
);

COMMENT ON TABLE xerox_app.tokens IS
  'Customer print queue tokens. Historical records are retained permanently unless removed by an authorized retention job.';
COMMENT ON COLUMN xerox_app.tokens.token_number IS
  'Sequential human-readable token (e.g., XRX-001, XRX-002).';
COMMENT ON COLUMN xerox_app.tokens.business_date IS
  'Shop business date (use explicit shop timezone date when calling token generation).';

-- -----------------------------------------------------------------------------
-- 3. Table: pdf_files
-- Stores private Google Cloud Storage object metadata linked to a token.
-- One token -> many PDF files. Each PDF -> exactly one token.
-- ON DELETE RESTRICT prevents accidental deletion of tokens with attached PDFs.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS xerox_app.pdf_files (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id          BIGINT        NOT NULL,
  original_filename VARCHAR(255)  NOT NULL,
  storage_path      TEXT          NOT NULL,
  file_size         BIGINT        NOT NULL,
  uploaded_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT fk_pdf_files_token
    FOREIGN KEY (token_id)
    REFERENCES xerox_app.tokens (id)
    ON DELETE RESTRICT
    ON UPDATE CASCADE,

  CONSTRAINT uq_pdf_files_storage_path
    UNIQUE (storage_path),

  CONSTRAINT chk_pdf_filename_valid
    CHECK (
      btrim(original_filename) <> ''
      AND original_filename ~* '\.pdf$'
    ),

  -- Reject public HTTP(S) URLs; require a private GCS URI (gs://<bucket>/<object>)
  CONSTRAINT chk_pdf_private_gcs_path
    CHECK (
      storage_path ~ '^gs://[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]/.+\.pdf$'
      AND storage_path !~* '^https?://'
      AND storage_path !~ '\.\.'
    ),

  -- Positive size up to 50 MiB (52,428,800 bytes)
  CONSTRAINT chk_pdf_file_size_range
    CHECK (file_size > 0 AND file_size <= 52428800)
);

COMMENT ON TABLE xerox_app.pdf_files IS
  'Metadata for PDFs stored in private Google Cloud Storage buckets. Never store PDF binaries or public URLs here.';

-- -----------------------------------------------------------------------------
-- 4. Table: owners
-- Separate table for authenticated Xerox shop owners.
-- Customers NEVER have rows in this table.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS xerox_app.owners (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         VARCHAR(254)  NOT NULL,
  password_hash TEXT          NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_owners_email_format
    CHECK (
      btrim(email) = email
      AND email ~* '^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$'
    ),

  -- If password auth is used, enforce non-trivial encoded hash (e.g., Argon2id / bcrypt / scrypt)
  CONSTRAINT chk_owners_password_hash_strength
    CHECK (
      password_hash IS NULL
      OR length(btrim(password_hash)) >= 60
    )
);

-- Case-insensitive uniqueness on owner email
CREATE UNIQUE INDEX IF NOT EXISTS uq_owners_email_lower
  ON xerox_app.owners (LOWER(email));

COMMENT ON TABLE xerox_app.owners IS
  'Authenticated shop owner accounts. password_hash may be NULL only for external OAuth/SSO owners.';

-- -----------------------------------------------------------------------------
-- 5. Table: token_counters (Internal concurrency-safe sequence state)
-- Guarantees gap-free, duplicate-free sequential numbers per business_date
-- (or globally using sentinel date 1970-01-01 when reset_daily = FALSE).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS xerox_app.token_counters (
  counter_date DATE    PRIMARY KEY,
  last_value   INTEGER NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE xerox_app.token_counters IS
  'Atomic row-locked counter per business date (or 1970-01-01 for non-resetting global sequence).';

-- -----------------------------------------------------------------------------
-- 6. Optional Config Table: shop_config
-- Single-row table controlling whether token numbers reset daily.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS xerox_app.shop_config (
  id                 SMALLINT    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  token_prefix       VARCHAR(10) NOT NULL DEFAULT 'XRX' CHECK (token_prefix ~ '^[A-Z0-9]{2,10}$'),
  reset_token_daily  BOOLEAN     NOT NULL DEFAULT TRUE,
  shop_timezone      VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO xerox_app.shop_config (id, token_prefix, reset_token_daily, shop_timezone)
VALUES (1, 'XRX', TRUE, 'Asia/Kolkata')
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 7. Indexes (token_number, business_date, status, token_id, created_at)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_tokens_token_number
  ON xerox_app.tokens (token_number);

CREATE INDEX IF NOT EXISTS idx_tokens_business_date
  ON xerox_app.tokens (business_date);

CREATE INDEX IF NOT EXISTS idx_tokens_status
  ON xerox_app.tokens (status);

CREATE INDEX IF NOT EXISTS idx_tokens_created_at
  ON xerox_app.tokens (created_at);

-- Hot-path index: retrieve waiting queue in strict FIFO order for a date
CREATE INDEX IF NOT EXISTS idx_tokens_waiting_fifo
  ON xerox_app.tokens (business_date, created_at ASC, id ASC)
  WHERE status = 'Waiting';

-- Hot-path index: fetch currently printing token(s) instantly
CREATE INDEX IF NOT EXISTS idx_tokens_printing
  ON xerox_app.tokens (business_date, updated_at DESC, id ASC)
  WHERE status = 'Printing';

-- Fast joins and lookups on pdf_files
CREATE INDEX IF NOT EXISTS idx_pdf_files_token_id
  ON xerox_app.pdf_files (token_id);

-- -----------------------------------------------------------------------------
-- 8. Triggers: Automatic updated_at & Valid Status Transition Enforcement
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.trg_fn_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := GREATEST(NOW(), OLD.updated_at);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tokens_set_updated_at ON xerox_app.tokens;
CREATE TRIGGER trg_tokens_set_updated_at
  BEFORE UPDATE ON xerox_app.tokens
  FOR EACH ROW
  EXECUTE FUNCTION xerox_app.trg_fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_shop_config_set_updated_at ON xerox_app.shop_config;
CREATE TRIGGER trg_shop_config_set_updated_at
  BEFORE UPDATE ON xerox_app.shop_config
  FOR EACH ROW
  EXECUTE FUNCTION xerox_app.trg_fn_set_updated_at();

CREATE OR REPLACE FUNCTION xerox_app.trg_fn_enforce_token_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'Waiting' AND NEW.status IN ('Printing', 'Cancelled') THEN
    RETURN NEW;
  ELSIF OLD.status = 'Printing' AND NEW.status IN ('Completed', 'Cancelled') THEN
    RETURN NEW;
  ELSE
    RAISE EXCEPTION 'Invalid token status transition: % -> % (token_id=%)',
      OLD.status, NEW.status, OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_tokens_enforce_transition ON xerox_app.tokens;
CREATE TRIGGER trg_tokens_enforce_transition
  BEFORE UPDATE OF status ON xerox_app.tokens
  FOR EACH ROW
  EXECUTE FUNCTION xerox_app.trg_fn_enforce_token_transition();

-- -----------------------------------------------------------------------------
-- 9. Least-Privilege Database Roles & Permissions
-- Adjust role names/passwords via secret manager in production; never hardcode
-- credentials in SQL scripts.
-- -----------------------------------------------------------------------------
REVOKE ALL ON SCHEMA xerox_app FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA xerox_app FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xerox_app FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'xerox_customer_app') THEN
    CREATE ROLE xerox_customer_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'xerox_owner_app') THEN
    CREATE ROLE xerox_owner_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'xerox_retention_job') THEN
    CREATE ROLE xerox_retention_job NOLOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA xerox_app TO xerox_customer_app, xerox_owner_app, xerox_retention_job;

-- Customer role: can ONLY submit new tokens & PDFs (via SECURITY DEFINER function
-- in 002_token_generation.sql). Cannot read owners, other customers' PDFs, or mutate queue.
GRANT SELECT (id, token_number, business_date, status, created_at)
  ON xerox_app.tokens TO xerox_customer_app;
-- Note: Direct INSERT/UPDATE/DELETE intentionally NOT granted to xerox_customer_app.

-- Owner role: full queue & PDF read access, owner lookup, NO direct DELETE on history.
GRANT SELECT, UPDATE (status, updated_at)
  ON xerox_app.tokens TO xerox_owner_app;
GRANT SELECT
  ON xerox_app.pdf_files TO xerox_owner_app;
GRANT SELECT, INSERT, UPDATE (password_hash)
  ON xerox_app.owners TO xerox_owner_app;
GRANT SELECT, UPDATE
  ON xerox_app.shop_config TO xerox_owner_app;

-- Retention job role: explicitly authorized archival/deletion only.
GRANT SELECT, DELETE
  ON xerox_app.pdf_files, xerox_app.tokens TO xerox_retention_job;

-- -----------------------------------------------------------------------------
-- 10. Row-Level Security (Defense-in-Depth)
-- Restricts pdf_files and owners strictly to authenticated owner/retention roles.
-- -----------------------------------------------------------------------------
ALTER TABLE xerox_app.pdf_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE xerox_app.owners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pdf_files_owner_select ON xerox_app.pdf_files;
CREATE POLICY pdf_files_owner_select
  ON xerox_app.pdf_files
  FOR SELECT
  TO xerox_owner_app, xerox_retention_job
  USING (TRUE);

DROP POLICY IF EXISTS pdf_files_retention_delete ON xerox_app.pdf_files;
CREATE POLICY pdf_files_retention_delete
  ON xerox_app.pdf_files
  FOR DELETE
  TO xerox_retention_job
  USING (TRUE);

DROP POLICY IF EXISTS owners_access_policy ON xerox_app.owners;
CREATE POLICY owners_access_policy
  ON xerox_app.owners
  FOR ALL
  TO xerox_owner_app
  USING (TRUE)
  WITH CHECK (TRUE);

COMMIT;
