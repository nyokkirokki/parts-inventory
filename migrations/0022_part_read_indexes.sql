-- Cover the category stock counts without fetching each part row.
CREATE INDEX IF NOT EXISTS idx_parts_category_stock
ON parts(archived_at, category_id, stock_quantity, low_stock_threshold);

-- Exact, case-sensitive lookups for alternative parts.
CREATE INDEX IF NOT EXISTS idx_parts_model_archive ON parts(model_number, archived_at);
CREATE INDEX IF NOT EXISTS idx_parts_name_archive ON parts(name, archived_at);
DROP INDEX IF EXISTS idx_parts_model_number;
