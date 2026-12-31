-- =============================================================================
-- Migration: 002_token_generation.sql
-- Purpose:   Transaction-safe sequential token generation, atomic multi-PDF
--            submission, and concurrency-safe owner queue transitions.
-- Target:    PostgreSQL 14+
-- =============================================================================

BEGIN;

SET search_path TO xerox_app, public;

-- -----------------------------------------------------------------------------
-- 1. Helper Function: resolve_business_date()
-- Returns the current calendar date in the shop's configured timezone.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.resolve_business_date()
RETURNS DATE
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = xerox_app, pg_temp
AS $$
  SELECT (NOW() AT TIME ZONE COALESCE(
    (SELECT shop_timezone FROM xerox_app.shop_config WHERE id = 1),
    'UTC'
  ))::DATE;
$$;

-- -----------------------------------------------------------------------------
-- 2. Function: generate_next_token()
-- Safely allocates the next sequential token number (e.g., XRX-001, XRX-002).
--
-- How concurrency safety works:
--   * Uses INSERT ... ON CONFLICT (counter_date) DO UPDATE ... RETURNING.
--   * PostgreSQL takes an exclusive row-level lock on that single counter row
--     until the calling transaction commits or rolls back.
--   * If two customers upload simultaneously, the second waits for the first
--     to finish and receives the next integer — zero duplicate tokens.
--   * If the transaction rolls back (e.g., PDF insert fails), the increment
--     rolls back too — no skipped/orphaned token numbers.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.generate_next_token(
  p_business_date DATE    DEFAULT NULL,
  p_reset_daily   BOOLEAN DEFAULT NULL
)
RETURNS TABLE (
  token_id      BIGINT,
  token_number  VARCHAR(24),
  business_date DATE,
  status        xerox_app.token_status,
  created_at    TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = xerox_app, pg_temp
AS $$
DECLARE
  v_business_date DATE;
  v_reset_daily   BOOLEAN;
  v_prefix        VARCHAR(10);
  v_counter_key   DATE;
  v_next_val      INTEGER;
  v_token_number  VARCHAR(24);
BEGIN
  SELECT c.token_prefix, c.reset_token_daily
    INTO v_prefix, v_reset_daily
    FROM xerox_app.shop_config AS c
   WHERE c.id = 1;

  v_prefix      := COALESCE(v_prefix, 'XRX');
  v_reset_daily := COALESCE(p_reset_daily, v_reset_daily, TRUE);
  v_business_date := COALESCE(p_business_date, xerox_app.resolve_business_date());

  -- Use sentinel date '1970-01-01' when daily reset is disabled
  v_counter_key := CASE
    WHEN v_reset_daily THEN v_business_date
    ELSE DATE '1970-01-01'
  END;

  -- Atomic upsert with row-level lock (prevents duplicates under heavy load)
  INSERT INTO xerox_app.token_counters (counter_date, last_value, updated_at)
  VALUES (v_counter_key, 1, NOW())
  ON CONFLICT (counter_date)
  DO UPDATE SET
    last_value = xerox_app.token_counters.last_value + 1,
    updated_at = NOW()
  RETURNING last_value INTO v_next_val;

  -- Zero-pad to at least 3 digits (XRX-001 ... XRX-999, XRX-1000 ...)
  v_token_number := v_prefix || '-' || LPAD(v_next_val::TEXT, GREATEST(3, length(v_next_val::TEXT)), '0');

  RETURN QUERY
  INSERT INTO xerox_app.tokens (token_number, business_date, status)
  VALUES (v_token_number, v_business_date, 'Waiting')
  RETURNING
    xerox_app.tokens.id,
    xerox_app.tokens.token_number,
    xerox_app.tokens.business_date,
    xerox_app.tokens.status,
    xerox_app.tokens.created_at;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Function: create_token_with_pdfs()
-- Call this ONLY AFTER all PDF files have been uploaded to private GCS.
-- Validates the entire PDF array BEFORE allocating a token number, then inserts
-- the token and all pdf_files rows atomically inside the caller's transaction.
--
-- Expected p_files JSONB shape:
--   [
--     {
--       "original_filename": "thesis.pdf",
--       "storage_path": "gs://xerox-private-pdfs/2026-12-31/uuid-1.pdf",
--       "file_size": 2481024
--     }
--   ]
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.create_token_with_pdfs(
  p_files         JSONB,
  p_business_date DATE    DEFAULT NULL,
  p_reset_daily   BOOLEAN DEFAULT NULL
)
RETURNS TABLE (
  token_id      BIGINT,
  token_number  VARCHAR(24),
  business_date DATE,
  status        xerox_app.token_status,
  created_at    TIMESTAMPTZ,
  pdf_count     INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = xerox_app, pg_temp
AS $$
DECLARE
  v_file_count INTEGER;
  v_bad_count  INTEGER;
  v_token      RECORD;
BEGIN
  IF p_files IS NULL OR jsonb_typeof(p_files) <> 'array' THEN
    RAISE EXCEPTION 'p_files must be a non-empty JSON array of uploaded PDF metadata.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_file_count := jsonb_array_length(p_files);
  IF v_file_count < 1 THEN
    RAISE EXCEPTION 'At least one uploaded PDF is required to generate a token.'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Pre-validate every PDF entry BEFORE locking token_counters
  SELECT COUNT(*)
    INTO v_bad_count
    FROM jsonb_array_elements(p_files) AS elem
   WHERE COALESCE(btrim(elem->>'original_filename'), '') = ''
      OR (elem->>'original_filename') !~* '\.pdf$'
      OR COALESCE(elem->>'storage_path', '') !~ '^gs://[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]/.+\.pdf$'
      OR COALESCE(elem->>'storage_path', '') ~ '\.\.'
      OR jsonb_typeof(elem->'file_size') <> 'number'
      OR (elem->>'file_size')::BIGINT <= 0
      OR (elem->>'file_size')::BIGINT > 52428800;

  IF v_bad_count > 0 THEN
    RAISE EXCEPTION 'One or more PDF metadata records failed validation.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Allocate sequential token (locked per business date)
  SELECT *
    INTO v_token
    FROM xerox_app.generate_next_token(p_business_date, p_reset_daily);

  -- Insert all PDF rows atomically; any failure rolls back the token counter too
  INSERT INTO xerox_app.pdf_files (
    token_id,
    original_filename,
    storage_path,
    file_size
  )
  SELECT
    v_token.token_id,
    btrim(elem->>'original_filename'),
    elem->>'storage_path',
    (elem->>'file_size')::BIGINT
  FROM jsonb_array_elements(p_files) AS elem;

  RETURN QUERY
  SELECT
    v_token.token_id,
    v_token.token_number,
    v_token.business_date,
    v_token.status,
    v_token.created_at,
    v_file_count;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Function: claim_next_waiting_token()
-- Atomically moves the oldest Waiting token to Printing.
-- FOR UPDATE SKIP LOCKED guarantees two concurrent owner tabs/printers never
-- claim the exact same token.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.claim_next_waiting_token(
  p_business_date DATE DEFAULT NULL
)
RETURNS TABLE (
  token_id      BIGINT,
  token_number  VARCHAR(24),
  business_date DATE,
  status        xerox_app.token_status,
  created_at    TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = xerox_app, pg_temp
AS $$
DECLARE
  v_date DATE := COALESCE(p_business_date, xerox_app.resolve_business_date());
BEGIN
  RETURN QUERY
  WITH next_job AS (
    SELECT t.id
      FROM xerox_app.tokens AS t
     WHERE t.business_date = v_date
       AND t.status = 'Waiting'
     ORDER BY t.created_at ASC, t.id ASC
     LIMIT 1
     FOR UPDATE SKIP LOCKED
  )
  UPDATE xerox_app.tokens AS t
     SET status = 'Printing'
    FROM next_job
   WHERE t.id = next_job.id
  RETURNING
    t.id,
    t.token_number,
    t.business_date,
    t.status,
    t.created_at,
    t.updated_at;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Function: transition_token_status()
-- Safely updates a specific token's status with an explicit row-level lock.
-- Enforces expected current status (optimistic concurrency guard) and relies
-- on trg_tokens_enforce_transition for valid state transitions.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xerox_app.transition_token_status(
  p_token_id        BIGINT,
  p_expected_status xerox_app.token_status,
  p_new_status      xerox_app.token_status
)
RETURNS TABLE (
  token_id      BIGINT,
  token_number  VARCHAR(24),
  business_date DATE,
  status        xerox_app.token_status,
  updated_at    TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = xerox_app, pg_temp
AS $$
DECLARE
  v_current xerox_app.token_status;
BEGIN
  SELECT t.status
    INTO v_current
    FROM xerox_app.tokens AS t
   WHERE t.id = p_token_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Token id % not found.', p_token_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_current <> p_expected_status THEN
    RAISE EXCEPTION 'Concurrent state conflict for token id %: expected %, found %.',
      p_token_id, p_expected_status, v_current
      USING ERRCODE = 'serialization_failure';
  END IF;

  RETURN QUERY
  UPDATE xerox_app.tokens AS t
     SET status = p_new_status
   WHERE t.id = p_token_id
  RETURNING
    t.id,
    t.token_number,
    t.business_date,
    t.status,
    t.updated_at;
END;
$$;

-- Lock down execute privileges explicitly
REVOKE ALL ON FUNCTION xerox_app.resolve_business_date() FROM PUBLIC;
REVOKE ALL ON FUNCTION xerox_app.generate_next_token(DATE, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION xerox_app.claim_next_waiting_token(DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION xerox_app.transition_token_status(BIGINT, xerox_app.token_status, xerox_app.token_status) FROM PUBLIC;

-- Customers can ONLY call create_token_with_pdfs() after GCS upload succeeds
GRANT EXECUTE ON FUNCTION xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN)
  TO xerox_customer_app, xerox_owner_app;

-- Only authenticated owners can claim or transition queue tokens
GRANT EXECUTE ON FUNCTION xerox_app.claim_next_waiting_token(DATE)
  TO xerox_owner_app;
GRANT EXECUTE ON FUNCTION xerox_app.transition_token_status(BIGINT, xerox_app.token_status, xerox_app.token_status)
  TO xerox_owner_app;

COMMIT;
