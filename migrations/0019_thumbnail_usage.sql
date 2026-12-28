-- One row shared by all slots. Changes roll back with the photo batch.
CREATE TABLE thumbnail_usage (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  used INTEGER NOT NULL CHECK(used BETWEEN 0 AND 2000)
);
INSERT INTO thumbnail_usage SELECT 1, COUNT(*) FROM part_thumbnails;

DROP TRIGGER thumbnail_added;
DROP TRIGGER thumbnail_removed;
CREATE TRIGGER thumbnail_added AFTER INSERT ON part_thumbnails
BEGIN
  SELECT RAISE(ABORT, 'THUMBNAIL_LIMIT')
    WHERE (SELECT used FROM thumbnail_usage WHERE id = 1) >= 2000;
  UPDATE thumbnail_usage SET used = used + 1 WHERE id = 1;
  UPDATE parts SET thumbnail_version = (
    SELECT version FROM part_thumbnails WHERE part_id = NEW.part_id ORDER BY slot LIMIT 1
  ) WHERE id = NEW.part_id;
END;

CREATE TRIGGER thumbnail_removed AFTER DELETE ON part_thumbnails
BEGIN
  UPDATE thumbnail_usage SET used = used - 1 WHERE id = 1;
  UPDATE parts SET thumbnail_version = (
    SELECT version FROM part_thumbnails WHERE part_id = OLD.part_id ORDER BY slot LIMIT 1
  ) WHERE id = OLD.part_id;
END;
