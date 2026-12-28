-- Full-form edits must be based on the version the editor saw. RAISE aborts
-- the entire D1 batch, including photo changes and stock movement history.
ALTER TABLE parts ADD COLUMN edit_revision INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER part_edit_guard BEFORE UPDATE OF edit_revision ON parts
WHEN NEW.edit_revision <> OLD.edit_revision + 1
BEGIN
  SELECT RAISE(ABORT, 'PART_EDIT_CONFLICT');
END;

-- Stock adjustments, archive, import undo and photo triggers also change parts.
CREATE TRIGGER part_edit_advance AFTER UPDATE ON parts
WHEN NEW.edit_revision = OLD.edit_revision
BEGIN
  UPDATE parts SET edit_revision = OLD.edit_revision + 1 WHERE id = NEW.id;
END;
