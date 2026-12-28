-- Preserve all existing photos and their cache keys in slot 1.
DROP TRIGGER thumbnail_added;
DROP TRIGGER thumbnail_removed;
ALTER TABLE part_thumbnails RENAME TO single_thumbnails;
CREATE TABLE part_thumbnails (
  part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  version TEXT NOT NULL UNIQUE,
  jpeg TEXT NOT NULL CHECK(length(jpeg) BETWEEN 1 AND 16384),
  slot INTEGER NOT NULL DEFAULT 1 CHECK(slot IN (1,2,3)),
  PRIMARY KEY(part_id, slot)
);
INSERT INTO part_thumbnails (part_id, version, jpeg)
  SELECT part_id, version, jpeg FROM single_thumbnails;
DROP TABLE single_thumbnails;

CREATE TRIGGER thumbnail_added AFTER INSERT ON part_thumbnails
BEGIN
  SELECT RAISE(ABORT, 'THUMBNAIL_LIMIT')
    WHERE (SELECT COUNT(*) FROM part_thumbnails) > 2000;
  UPDATE parts SET thumbnail_version = (
    SELECT version FROM part_thumbnails WHERE part_id = NEW.part_id ORDER BY slot LIMIT 1
  ) WHERE id = NEW.part_id;
END;

CREATE TRIGGER thumbnail_removed AFTER DELETE ON part_thumbnails
BEGIN
  UPDATE parts SET thumbnail_version = (
    SELECT version FROM part_thumbnails WHERE part_id = OLD.part_id ORDER BY slot LIMIT 1
  ) WHERE id = OLD.part_id;
END;
