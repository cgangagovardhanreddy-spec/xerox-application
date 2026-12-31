-- =============================================================================
-- Rollback Migration: 001_initial_schema.down.sql
-- Purpose: Safely drops all xerox_app schema objects in reverse dependency order.
-- WARNING: Destructive — run ONLY in non-production or after taking a backup.
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS xerox_app.transition_token_status(BIGINT, xerox_app.token_status, xerox_app.token_status);
DROP FUNCTION IF EXISTS xerox_app.claim_next_waiting_token(DATE);
DROP FUNCTION IF EXISTS xerox_app.create_token_with_pdfs(JSONB, DATE, BOOLEAN);
DROP FUNCTION IF EXISTS xerox_app.generate_next_token(DATE, BOOLEAN);
DROP FUNCTION IF EXISTS xerox_app.resolve_business_date();

DROP TRIGGER IF EXISTS trg_tokens_enforce_transition ON xerox_app.tokens;
DROP TRIGGER IF EXISTS trg_tokens_set_updated_at ON xerox_app.tokens;
DROP TRIGGER IF EXISTS trg_shop_config_set_updated_at ON xerox_app.shop_config;

DROP FUNCTION IF EXISTS xerox_app.trg_fn_enforce_token_transition();
DROP FUNCTION IF EXISTS xerox_app.trg_fn_set_updated_at();

DROP TABLE IF EXISTS xerox_app.pdf_files;
DROP TABLE IF EXISTS xerox_app.tokens;
DROP TABLE IF EXISTS xerox_app.owners;
DROP TABLE IF EXISTS xerox_app.token_counters;
DROP TABLE IF EXISTS xerox_app.shop_config;

DROP TYPE IF EXISTS xerox_app.token_status;
DROP SCHEMA IF EXISTS xerox_app;

COMMIT;
