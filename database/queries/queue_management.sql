-- =============================================================================
-- File:    database/queries/queue_management.sql
-- Purpose: Parameterized production SQL queries for owner queue management.
--          Use with bound parameters ($1, $2, ...) — NEVER string interpolation.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Retrieve ALL Waiting tokens in chronological (FIFO) order
--    Parameter: $1 = business_date (DATE, e.g., '2026-12-31')
-- -----------------------------------------------------------------------------
SELECT
  t.id,
  t.token_number,
  t.business_date,
  t.status,
  t.needed_by,
  t.created_at,
  t.updated_at,
  COUNT(p.id) AS pdf_count,
  COALESCE(SUM(p.file_size), 0) AS total_bytes
FROM xerox_app.tokens AS t
LEFT JOIN xerox_app.pdf_files AS p ON p.token_id = t.id
WHERE t.business_date = $1
  AND t.status = 'Waiting'
GROUP BY t.id
ORDER BY t.needed_by ASC NULLS LAST, t.created_at ASC, t.id ASC;

-- -----------------------------------------------------------------------------
-- 2. Retrieve currently Printing token(s) with private PDF metadata
--    Parameter: $1 = business_date (DATE)
-- -----------------------------------------------------------------------------
SELECT
  t.id,
  t.token_number,
  t.business_date,
  t.status,
  t.created_at,
  t.updated_at,
  COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'original_filename', p.original_filename,
        'storage_path', p.storage_path,
        'file_size', p.file_size,
        'uploaded_at', p.uploaded_at
      ) ORDER BY p.uploaded_at ASC, p.id ASC
    ) FILTER (WHERE p.id IS NOT NULL),
    '[]'::jsonb
  ) AS pdf_files
FROM xerox_app.tokens AS t
LEFT JOIN xerox_app.pdf_files AS p ON p.token_id = t.id
WHERE t.business_date = $1
  AND t.status = 'Printing'
GROUP BY t.id
ORDER BY t.updated_at ASC, t.id ASC;

-- -----------------------------------------------------------------------------
-- 3. Retrieve the NEXT Waiting token (non-locking preview for dashboard)
--    Parameter: $1 = business_date (DATE)
-- -----------------------------------------------------------------------------
SELECT
  t.id,
  t.token_number,
  t.business_date,
  t.status,
  t.needed_by,
  t.created_at
FROM xerox_app.tokens AS t
WHERE t.business_date = $1
  AND t.status = 'Waiting'
ORDER BY t.needed_by ASC NULLS LAST, t.created_at ASC, t.id ASC
LIMIT 1;

-- -----------------------------------------------------------------------------
-- 4. Atomically CLAIM the next Waiting token into Printing (concurrency-safe)
--    Prevents two owner tabs/printers from claiming the same token.
--    Parameter: $1 = business_date (DATE)
-- -----------------------------------------------------------------------------
SELECT *
FROM xerox_app.claim_next_waiting_token($1);

-- -----------------------------------------------------------------------------
-- 5. Update a specific token to Printing (guarded against double-claim)
--    Parameter: $1 = token_id (BIGINT)
-- -----------------------------------------------------------------------------
UPDATE xerox_app.tokens
SET status = 'Printing'
WHERE id = $1
  AND status = 'Waiting'
RETURNING id, token_number, business_date, status, updated_at;

-- -----------------------------------------------------------------------------
-- 6. Update a token to Completed (only valid from Printing)
--    Parameter: $1 = token_id (BIGINT)
-- -----------------------------------------------------------------------------
UPDATE xerox_app.tokens
SET status = 'Completed'
WHERE id = $1
  AND status = 'Printing'
RETURNING id, token_number, business_date, status, updated_at;

-- -----------------------------------------------------------------------------
-- 7. Update a token to Cancelled (valid from Waiting or Printing)
--    Parameter: $1 = token_id (BIGINT)
-- -----------------------------------------------------------------------------
UPDATE xerox_app.tokens
SET status = 'Cancelled'
WHERE id = $1
  AND status IN ('Waiting', 'Printing')
RETURNING id, token_number, business_date, status, updated_at;

-- Alternative: use guarded stored function (raises serialization_failure on race)
-- SELECT * FROM xerox_app.transition_token_status($1, 'Waiting', 'Printing');
-- SELECT * FROM xerox_app.transition_token_status($1, 'Printing', 'Completed');
-- SELECT * FROM xerox_app.transition_token_status($1, 'Waiting', 'Cancelled');

-- -----------------------------------------------------------------------------
-- 8. Count pending (Waiting), Printing, Completed, and Cancelled tokens
--    Parameter: $1 = business_date (DATE)
-- -----------------------------------------------------------------------------
SELECT
  COUNT(*) FILTER (WHERE status = 'Waiting')   AS waiting_count,
  COUNT(*) FILTER (WHERE status = 'Printing')  AS printing_count,
  COUNT(*) FILTER (WHERE status = 'Completed') AS completed_count,
  COUNT(*) FILTER (WHERE status = 'Cancelled') AS cancelled_count,
  COUNT(*)                                     AS total_tokens
FROM xerox_app.tokens
WHERE business_date = $1;

-- -----------------------------------------------------------------------------
-- 9. Retrieve a single token + all PDF files for owner download/printing
--    (Backend exchanges private gs:// storage_path for a short-lived signed URL)
--    Parameter: $1 = token_number (VARCHAR), $2 = business_date (DATE)
-- -----------------------------------------------------------------------------
SELECT
  t.id,
  t.token_number,
  t.business_date,
  t.status,
  t.created_at,
  t.updated_at,
  p.id AS pdf_id,
  p.original_filename,
  p.storage_path,
  p.file_size,
  p.uploaded_at
FROM xerox_app.tokens AS t
JOIN xerox_app.pdf_files AS p ON p.token_id = t.id
WHERE t.token_number = $1
  AND t.business_date = $2
ORDER BY p.uploaded_at ASC, p.id ASC;
