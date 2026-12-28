-- Keep image bytes out of SELECT p.* and import snapshots.
ALTER TABLE parts ADD COLUMN thumbnail_version TEXT;

CREATE TABLE part_thumbnails (
  part_id INTEGER PRIMARY KEY REFERENCES parts(id) ON DELETE CASCADE,
  version TEXT NOT NULL UNIQUE,
  jpeg TEXT NOT NULL CHECK(length(jpeg) BETWEEN 1 AND 16384)
);

-- Replacements delete and reinsert inside a single D1 batch.
CREATE TRIGGER thumbnail_added AFTER INSERT ON part_thumbnails
BEGIN
  SELECT RAISE(ABORT, 'THUMBNAIL_LIMIT')
    WHERE (SELECT COUNT(*) FROM part_thumbnails) > 2000;
  UPDATE parts SET thumbnail_version = NEW.version WHERE id = NEW.part_id;
END;

CREATE TRIGGER thumbnail_removed AFTER DELETE ON part_thumbnails
BEGIN
  UPDATE parts SET thumbnail_version = NULL WHERE id = OLD.part_id;
END;
