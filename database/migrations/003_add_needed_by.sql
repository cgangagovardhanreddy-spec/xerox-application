-- =============================================================================
-- Migration: 003_add_needed_by.sql
-- Purpose:   Adds optional customer target print-before deadline (e.g.,
--            "print before 6:00 AM tomorrow morning") to tokens and prioritizes
--            urgent/upcoming deadlines ahead of standard FIFO waiting orders.
-- =============================================================================

BEGIN;

SET search_path TO xerox_app, public;

ALTER TABLE xerox_app.tokens
  ADD COLUMN IF NOT EXISTS needed_by TIMESTAMPTZ NULL;

COMMENT ON COLUMN xerox_app.tokens.needed_by IS
  'Optional deadline requested by the customer (e.g., print before 6:00 AM tomorrow). NULL = standard FIFO queue.';

-- Ensure deadline is not wildly in the past or more than 14 days out when set
ALTER TABLE xerox_app.tokens
  DROP CONSTRAINT IF EXISTS chk_tokens_needed_by_window;
ALTER TABLE xerox_app.tokens
  ADD CONSTRAINT chk_tokens_needed_by_window
  CHECK (
    needed_by IS NULL
    OR (
      needed_by >= created_at - INTERVAL '5 minutes'
      AND needed_by <= created_at + INTERVAL '14 days'
    )
  );

-- Priority queue index: Waiting jobs ordered by soonest needed_by first, then FIFO
DROP INDEX IF EXISTS xerox_app.idx_tokens_waiting_priority;
CREATE INDEX idx_tokens_waiting_priority
  ON xerox_app.tokens (business_date, needed_by ASC NULLS LAST, created_at ASC, id ASC)
  WHERE status = 'Waiting';

-- Update create_token_with_pdfs to accept optional p_needed_by (defaults to NULL)
DROP FUNCTION IF EXISTS xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN);
CREATE OR REPLACE FUNCTION xerox_app.create_token_with_pdfs(
  p_files         JSONB,
  p_business_date DATE        DEFAULT NULL,
  p_reset_daily   BOOLEAN     DEFAULT NULL,
  p_needed_by     TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
  token_id      BIGINT,
  token_number  VARCHAR(24),
  business_date DATE,
  status        xerox_app.token_status,
  needed_by     TIMESTAMPTZ,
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

  IF p_needed_by IS NOT NULL AND (
    p_needed_by < NOW() - INTERVAL '5 minutes'
    OR p_needed_by > NOW() + INTERVAL '14 days'
  ) THEN
    RAISE EXCEPTION 'needed_by must be in the future and within 14 days.'
      USING ERRCODE = 'check_violation';
  END IF;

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

  SELECT *
    INTO v_token
    FROM xerox_app.generate_next_token(p_business_date, p_reset_daily);

  IF p_needed_by IS NOT NULL THEN
    UPDATE xerox_app.tokens
       SET needed_by = p_needed_by
     WHERE id = v_token.token_id;
  END IF;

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
    p_needed_by,
    v_token.created_at,
    v_file_count;
END;
$$;

REVOKE ALL ON FUNCTION xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN, TIMESTAMPTZ)
  TO xerox_customer_app, xerox_owner_app;

COMMIT;
