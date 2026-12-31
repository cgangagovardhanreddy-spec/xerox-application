-- =============================================================================
-- File:    database/queries/transactions_and_samples.sql
-- Purpose: Parameterized query reference for inspecting real QuickCopy Express
--          PostgreSQL records (all fake/sample INSERT data has been removed).
-- =============================================================================

-- View current shop settings
SELECT * FROM quickcopy.shop_settings;

-- View current rate card
SELECT * FROM quickcopy.rate_card;

-- View registered owner account(s) (never exposes password_hash)
SELECT id, name, email, created_at
FROM quickcopy.owners
ORDER BY created_at ASC;

-- View active print queue ordered by urgency (needed_by) then creation time
SELECT
  id,
  token,
  customer_name,
  customer_phone,
  file_name,
  pages,
  color,
  sides,
  paper_size,
  binding,
  copies,
  total_cost,
  status,
  needed_by,
  created_at
FROM quickcopy.orders
ORDER BY
  CASE status
    WHEN 'printing' THEN 0
    WHEN 'pending'  THEN 0
    WHEN 'ready'    THEN 1
    ELSE 2
  END,
  needed_by ASC NULLS LAST,
  created_at DESC;

-- View uploaded file metadata
SELECT id, original_name, mime_type, size_bytes, created_at
FROM quickcopy.uploaded_files
ORDER BY created_at DESC;

-- Daily summary computed strictly from real orders
SELECT
  COUNT(*) AS total_orders,
  COUNT(*) FILTER (WHERE status IN ('pending', 'printing')) AS active_queue,
  COUNT(*) FILTER (WHERE binding IN ('tape', 'spiral')) AS bound_orders,
  COALESCE(SUM(total_cost), 0) AS total_revenue
FROM quickcopy.orders
WHERE business_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
