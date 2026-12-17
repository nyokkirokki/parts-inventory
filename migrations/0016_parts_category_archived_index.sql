-- Support category-scoped active/archived list counts and filtering.
CREATE INDEX IF NOT EXISTS idx_parts_category_archived ON parts(category_id, archived_at);
