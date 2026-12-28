-- Substring searches start with a wildcard. The UNIQUE constraint on
-- attribute_definitions already covers (category_id, key).
DROP INDEX IF EXISTS idx_parts_search_text;
DROP INDEX IF EXISTS idx_attribute_definitions_category_key;
DROP INDEX IF EXISTS idx_bug_reports_github_sync_status;

-- Support newest-first history including ties within a single second.
CREATE INDEX IF NOT EXISTS idx_stock_movements_part_time_id
ON stock_movements(part_id, created_at DESC, id DESC);
DROP INDEX IF EXISTS idx_stock_movements_part_id_created_at;
