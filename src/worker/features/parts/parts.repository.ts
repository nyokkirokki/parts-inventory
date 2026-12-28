import type { PartDetail, PartAlternative, PartAttribute, PartSummary, StockMovement } from "@shared/types";
import { quantity } from "@shared/engineering";
import type { DbPartRow, DbStockMovementRow } from "../../types";
import { mapMovement, toSearchText } from "../../utils";
import { AppError } from "../../middleware/error-handler";
import type { PartWriteInput, StockChangeInput } from "./parts.schemas";
import type { D1BindValue, PartListFilters } from "./parts.filters";
import { getAnalytics, getStats } from "./parts.analytics";
import { hydrateParts, list, listAll, listWithOverview } from "./parts.list";

export type { PartListFilters } from "./parts.filters";

type PartRecordInput = PartWriteInput & {
  searchText: string;
};

type StockMovementInput = {
  movementType: StockMovement["movementType"];
  quantityDelta: number;
  quantityBefore: number;
  quantityAfter: number;
  reason?: string | null;
  memo?: string | null;
};

// Shared column order for INSERT and UPDATE, before their operation-specific parameters.
function partValues(input: PartRecordInput): D1BindValue[] {
  return [
    input.categoryId, input.modelNumber, input.name, input.description ?? null,
    input.manufacturer ?? null, input.footprint ?? null, input.stockQuantity, input.price ?? null,
    input.locationId ?? null, input.caseNumber ?? null, input.purchaseUrl || null,
    input.datasheetUrl || null, input.memo ?? null, input.lowStockThreshold, input.searchText,
    input.statusId ?? null,
  ];
}

export class PartsRepository {
  constructor(private readonly db: D1Database) {}

  list(filters: PartListFilters) {
    return list(this.db, filters);
  }

  listWithOverview(filters: PartListFilters) {
    return listWithOverview(this.db, filters);
  }

  listAll(filters: PartListFilters) {
    return listAll(this.db, filters);
  }

  getStats(filters: PartListFilters) {
    return getStats(this.db, filters);
  }

  getAnalytics(filters: PartListFilters) {
    return getAnalytics(this.db, filters);
  }

  async findByModelNumberAndCategory(categoryId: number, modelNumber: string): Promise<{ id: number; stockQuantity: number } | null> {
    const row = await this.db
      .prepare("SELECT id, stock_quantity FROM parts WHERE category_id = ? AND model_number = ? LIMIT 1")
      .bind(categoryId, modelNumber)
      .first<{ id: number; stock_quantity: number }>();
    return row ? { id: row.id, stockQuantity: row.stock_quantity } : null;
  }

  async getById(id: number): Promise<(PartSummary & Pick<PartDetail, "photoVersions"> & { editRevision: number }) | null> {
    const row = await this.db
      .prepare(
        `SELECT p.*,
                (SELECT json_group_object(slot, version) FROM part_thumbnails WHERE part_id=p.id) AS photos_json,
                c.name AS category_name, parent.name AS category_parent_name, c.slug AS category_slug, l.name AS location_name, l.code AS location_code,
                s.name AS status_name, s.slug AS status_slug, s.color AS status_color
         FROM parts p
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN categories parent ON parent.id = c.parent_id
         LEFT JOIN locations l ON l.id = p.location_id
         LEFT JOIN part_statuses s ON s.id = p.status_id
         WHERE p.id = ?`,
      )
      .bind(id)
      .first<DbPartRow & { photos_json: string; edit_revision: number }>();
    if (!row) return null;
    const [part] = await hydrateParts(this.db, [row]);
    return {
      ...part, editRevision: row.edit_revision,
      ...(row.thumbnail_version ? { photoVersions: JSON.parse(row.photos_json) } : {}),
    };
  }


  private photoStatements(input: PartWriteInput, part: number | string): D1PreparedStatement[] {
    const changes = Object.entries(input.photos ?? (input.thumbnail === undefined ? {} : { 1: input.thumbnail }));
    // Free all changed slots before inserting, even when the global cap is full.
    const statements = typeof part === "number" ? changes.map(([slot]) =>
      this.db.prepare("DELETE FROM part_thumbnails WHERE part_id = ? AND slot = ?").bind(part, Number(slot))
    ) : [];
    for (const [slot, jpeg] of changes) {
      if (!jpeg) continue;
      const key = typeof part === "number" ? "id" : "creation_token";
      statements.push(this.db.prepare(
        "INSERT INTO part_thumbnails (part_id, slot, version, jpeg) SELECT id, ?, ?, ? FROM parts WHERE " + key + " = ?",
      ).bind(Number(slot), crypto.randomUUID(), jpeg, part));
    }
    return statements;
  }

  private async writePart(statements: D1PreparedStatement[]) {
    try {
      return await this.db.batch(statements);
    } catch (error) {
      if (String(error).includes("PART_EDIT_CONFLICT")) {
        throw new AppError("PART_EDIT_CONFLICT", "編集中に部品が更新されました。入力内容を控えてページを再読み込みしてください。", 409);
      }
      if (String(error).includes("THUMBNAIL_LIMIT")) {
        throw new AppError("THUMBNAIL_LIMIT", "画像は全体で2,000枚までです。画像を外して保存してください。", 409);
      }
      throw error;
    }
  }

  async create(input: PartRecordInput, tagIds: number[]): Promise<number> {
    // A request token lets all child inserts reference the new row in one
    // atomic D1 batch without relying on last_insert_rowid() after child writes.
    const token = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        "INSERT INTO parts (category_id, model_number, name, description, manufacturer, footprint, " +
        "stock_quantity, price, location_id, case_number, purchase_url, datasheet_url, memo, " +
        "low_stock_threshold, search_text, status_id, creation_token) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
      ).bind(...partValues(input), token),
      ...this.photoStatements(input, token),
      ...input.attributes.map((a) => this.db.prepare(
        "INSERT INTO part_attributes (part_id, key, label, value, unit, normalized_value) " +
        "SELECT id, ?, ?, ?, ?, ? FROM parts WHERE creation_token = ?",
      ).bind(a.key, a.label ?? null, a.value, a.unit ?? null,
        a.normalizedValue ?? a.value.toLowerCase(), token)),
      ...input.attributes.map((a) => {
        const numeric = Number(a.value);
        return this.db.prepare(
          "INSERT INTO part_attribute_values (part_id, attribute_definition_id, value_text, value_number, unit, display_value) " +
          "SELECT p.id, ad.id, ?, ?, ?, ? FROM parts p " +
          "JOIN attribute_definitions ad ON ad.category_id = p.category_id AND ad.key = ? " +
          "WHERE p.creation_token = ?",
        ).bind(a.value, Number.isFinite(numeric) ? numeric : null,
          a.unit ?? null, a.value + (a.unit ?? ""), a.key, token);
      }),
      ...[...new Set(tagIds)].map((tagId) => this.db.prepare(
        "INSERT INTO part_tags (part_id, tag_id) SELECT id, ? FROM parts WHERE creation_token = ?",
      ).bind(tagId, token)),
      ...[...new Set(input.alternatives ?? [])].map((text, i) => this.db.prepare(
        "INSERT INTO part_alternatives (part_id, text, sort_order) " +
        "SELECT id, ?, ? FROM parts WHERE creation_token = ?",
      ).bind(text, i, token)),
      this.db.prepare(
        "INSERT INTO stock_movements (part_id, movement_type, quantity_before, quantity_delta, quantity_after, reason, memo) " +
        "SELECT id, 'initial', 0, ?, ?, 'initial', 'Initial stock' FROM parts WHERE creation_token = ?",
      ).bind(input.stockQuantity, input.stockQuantity, token),
    ];
    const output = await this.writePart(statements);
    const id = Number((output[0]?.results?.[0] as { id?: number } | undefined)?.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new AppError("PART_CREATE_FAILED", "Failed to create part.", 500);
    }
    return id;
  }

  async ensureLocationByName(name: string): Promise<number> {
    const trimmed = name.trim();
    const existing = await this.db.prepare("SELECT id FROM locations WHERE name = ?").bind(trimmed).first<{ id: number }>();
    if (existing) return existing.id;
    const code = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `loc-${Date.now()}`;
    const row = await this.db
      .prepare("INSERT INTO locations (name, code) VALUES (?, ?) RETURNING id")
      .bind(trimmed, code)
      .first<{ id: number }>();
    if (!row) throw new AppError("LOCATION_CREATE_FAILED", "Failed to create location.", 500);
    return row.id;
  }


  async update(id: number, input: PartRecordInput & { editRevision: number }, tagIds: number[], movement?: StockMovementInput): Promise<void> {
    const [result] = await this.writePart([
      this.db.prepare(
        "UPDATE parts SET category_id = ?, model_number = ?, name = ?, description = ?, manufacturer = ?, " +
        "footprint = ?, stock_quantity = ?, price = ?, location_id = ?, case_number = ?, purchase_url = ?, " +
        "datasheet_url = ?, memo = ?, low_stock_threshold = ?, search_text = ?, status_id = ?, " +
        "edit_revision = ? + 1, updated_at = datetime('now') WHERE id = ?",
      ).bind(...partValues(input), input.editRevision, id),
      ...this.photoStatements(input, id),
      ...this.replaceAttributesStatements(id, input.attributes),
      ...this.replaceTagsStatements(id, tagIds),
      ...this.replaceAlternativesStatements(id, input.alternatives ?? []),
      ...(movement ? [this.movementStatement(id, movement)] : []),
    ]);
    if (result.meta.changes === 0) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
  }

  async archive(id: number): Promise<void> {
    const result = await this.db
      .prepare("UPDATE parts SET archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND archived_at IS NULL")
      .bind(id)
      .run();
    if (result.meta.changes === 0) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
  }


  async bulkArchive(ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 80) {
      const group = ids.slice(i, i + 80);
      const marks = group.map(() => "?").join(", ");
      await this.db.prepare(
        "UPDATE parts SET archived_at = datetime('now'), updated_at = datetime('now') " +
        "WHERE id IN (" + marks + ") AND archived_at IS NULL",
      ).bind(...group).run();
    }
  }

  async restore(id: number): Promise<void> {
    const result = await this.db
      .prepare("UPDATE parts SET archived_at = NULL, updated_at = datetime('now') WHERE id = ?")
      .bind(id)
      .run();
    if (result.meta.changes === 0) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
  }

  async delete(id: number, archivedOnly = false): Promise<void> {
    try {
      // Keep DB foreign keys intact. The project guard also protects import reversal.
      const result = await this.db
        .prepare(archivedOnly ? "DELETE FROM parts WHERE id = ? AND archived_at IS NOT NULL" : "DELETE FROM parts WHERE id = ?")
        .bind(id).run();
      if (result.meta.changes === 0) {
        const existing = await this.db.prepare("SELECT id FROM parts WHERE id = ?").bind(id).first();
        if (existing && archivedOnly) throw new AppError("PART_NOT_ARCHIVED", "完全削除する前にアーカイブしてください。", 409);
        throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
      }
    } catch (error) {
      if (/PART_IN_PROJECT/i.test(String(error))) {
        throw new AppError("PART_IN_PROJECT", "プロジェクトで使用中です。関連付けを解除してから完全削除してください。", 409);
      }
      if (/FOREIGN KEY constraint failed/i.test(String(error))) {
        throw new AppError("PART_IN_USE", "関連データが残っているため完全削除できません。関連付けを確認してください。", 409);
      }
      throw error;
    }
  }


  async bulkDelete(ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 80) {
      const group = ids.slice(i, i + 80);
      const marks = group.map(() => "?").join(", ");
      await this.db.prepare("DELETE FROM parts WHERE id IN (" + marks + ")").bind(...group).run();
    }
  }


  async bulkUpdate(ids: number[], data: Partial<DbPartRow>): Promise<void> {
    if (ids.length === 0) return;
    const allowed = new Set([
      "category_id","manufacturer","footprint","location_id",
      "case_number","low_stock_threshold","status_id","memo",
    ]);
    const values = Object.entries(data);
    if (!values.length) return;
    for (const [key] of values) {
      if (!allowed.has(key)) throw new AppError("INVALID_BULK_UPDATE_COLUMN", "Column not allowed: " + key, 400);
    }
    const idsJson = JSON.stringify([...new Set(ids)]);
    const selection = "SELECT CAST(value AS INTEGER) FROM json_each(?)";
    const binds = values.map(([, value]) => value as D1BindValue);
    const statements: D1PreparedStatement[] = [];
    if (data.category_id !== undefined) {
      statements.push(this.db.prepare(
        "DELETE FROM part_attribute_values WHERE part_id IN (" + selection + ")",
      ).bind(idsJson));
    }
    statements.push(this.db.prepare(
      "UPDATE parts SET " + values.map(([key]) => key + "=?").join(",") +
      ", updated_at=datetime('now') WHERE id IN (" + selection + ")",
    ).bind(...binds, idsJson));
    if (data.category_id !== undefined) {
      // Preserve ALL raw attributes; only remap typed values whose keys exist
      // in the destination category. Never leave foreign-category typed rows.
      statements.push(this.db.prepare(
        "INSERT OR IGNORE INTO part_attribute_values " +
        "(part_id,attribute_definition_id,value_text,value_number,unit,display_value) " +
        "SELECT pa.part_id,d.id,pa.value,CASE WHEN pa.value NOT GLOB '*[^0-9.eE+-]*' " +
        "AND pa.value GLOB '*[0-9]*' THEN CAST(pa.value AS REAL) ELSE NULL END, " +
        "pa.unit,pa.value || coalesce(pa.unit,'') FROM part_attributes pa " +
        "JOIN parts p ON p.id=pa.part_id JOIN attribute_definitions d " +
        "ON d.category_id=p.category_id AND d.key=pa.key " +
        "WHERE pa.part_id IN (" + selection + ")",
      ).bind(idsJson));
    }
    statements.push(this.db.prepare(
      "UPDATE parts SET search_text=lower(" +
      "coalesce(model_number,'') || ' ' || coalesce(name,'') || ' ' || " +
      "coalesce(description,'') || ' ' || coalesce(manufacturer,'') || ' ' || " +
      "coalesce(footprint,'') || ' ' || coalesce(case_number,'') || ' ' || " +
      "coalesce((SELECT l.name FROM locations l WHERE l.id=parts.location_id),'') || ' ' || " +
      "coalesce(memo,'') || ' ' || " +
      "coalesce((SELECT c.name FROM categories c WHERE c.id=parts.category_id),'') || ' ' || " +
      "coalesce((SELECT group_concat(t.name,' ') FROM part_tags pt " +
      "JOIN tags t ON t.id=pt.tag_id WHERE pt.part_id=parts.id),'') || ' ' || " +
      "coalesce((SELECT group_concat(pa.key || ' ' || coalesce(pa.label,'') || ' ' || " +
      "pa.value || ' ' || coalesce(pa.unit,''),' ') FROM part_attributes pa " +
      "WHERE pa.part_id=parts.id),'')" +
      ") WHERE id IN (" + selection + ")",
    ).bind(idsJson));
    // A single transaction also covers category/typed-value remapping.
    // SQL bind count stays constant even for hundreds of selected IDs.
    await this.db.batch(statements);
  }

  // A D1 batch executes both statements within one transaction. The movement
  // captures the current stock BEFORE an atomic SQL update, not a stale JS read.
  async changeStockAtomically(partId: number, input: StockChangeInput): Promise<void> {
    const isSet = input.type === "set" ? 1 : 0;
    const delta = input.type === "out" || input.type === "use" || input.type === "dispose"
      ? -Math.abs(input.quantity) : input.quantity;
    try {
      const [, updated] = await this.db.batch([
        this.db.prepare(
          "INSERT INTO stock_movements (part_id, movement_type, quantity_before, quantity_delta, quantity_after, reason, memo) " +
          "SELECT id, ?, stock_quantity, CASE WHEN ? = 1 THEN ? - stock_quantity ELSE ? END, " +
          "CASE WHEN ? = 1 THEN ? ELSE stock_quantity + ? END, ?, ? FROM parts WHERE id = ?",
        ).bind(input.type, isSet, input.quantity, delta, isSet, input.quantity, delta,
          input.reason ?? null, input.memo ?? null, partId),
        this.db.prepare(
          "UPDATE parts SET stock_quantity = CASE WHEN ? = 1 THEN ? ELSE stock_quantity + ? END, " +
          "updated_at = datetime('now') WHERE id = ?",
        ).bind(isSet, input.quantity, delta, partId),
      ]);
      if (updated.meta.changes === 0) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
    } catch (error) {
      if (/CHECK constraint failed|constraint failed.*stock_quantity/i.test(String(error))) {
        throw new AppError("NEGATIVE_STOCK", "Stock quantity cannot be negative.", 400);
      }
      throw error;
    }
  }

  async listMovements(partId: number, limit?: number, before?: number): Promise<StockMovement[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM stock_movements WHERE part_id = ?
        ${before ? "AND (created_at, id) < (SELECT created_at, id FROM stock_movements WHERE part_id = ? AND id = ?)" : ""}
        ORDER BY created_at DESC, id DESC LIMIT ?`)
      .bind(partId, ...(before ? [partId, before] : []), limit ?? -1)
      .all<DbStockMovementRow>();
    return results.map(mapMovement);
  }

  async listDistinctAttributeValues(key: string): Promise<{ value: string; unit: string | null; count: number }[]> {
    const keys = quantity(key)?.keys ?? [key];
    const { results } = await this.db
      .prepare(
        `SELECT value, unit, COUNT(*) AS cnt
         FROM part_attributes
         WHERE key IN (${keys.map(() => "?").join(",")})
         GROUP BY value, unit
         ORDER BY cnt DESC, value COLLATE NOCASE`,
      )
      .bind(...keys)
      .all<{ value: string; unit: string | null; cnt: number }>();
    return results.map((row) => ({ value: row.value, unit: row.unit, count: row.cnt }));
  }

  async listPartIdsByTag(tagId: number): Promise<number[]> {
    const { results } = await this.db
      .prepare("SELECT part_id AS id FROM part_tags WHERE tag_id = ?")
      .bind(tagId)
      .all<{ id: number }>();
    return results.map((row) => row.id);
  }

  async rebuildSearchTextForCategory(categoryId: number): Promise<void> {
    const { results } = await this.db
      .prepare(
        `SELECT p.*, c.name AS category_name, parent.name AS category_parent_name, c.slug AS category_slug, l.name AS location_name, l.code AS location_code,
                s.name AS status_name, s.slug AS status_slug, s.color AS status_color
         FROM parts p
         JOIN categories c ON c.id = p.category_id
         LEFT JOIN categories parent ON parent.id = c.parent_id
         LEFT JOIN locations l ON l.id = p.location_id
         LEFT JOIN part_statuses s ON s.id = p.status_id
         WHERE p.category_id = ?`,
      )
      .bind(categoryId)
      .all<DbPartRow>();
    await this.rebuildSearchTextForRows(results);
  }


  async rebuildSearchTextForParts(partIds: number[]): Promise<void> {
    const ids = [...new Set(partIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
    for (let start = 0; start < ids.length; start += 80) {
      const chunk = ids.slice(start, start + 80);
      const marks = chunk.map(() => "?").join(", ");
      const { results } = await this.db.prepare(
        "SELECT p.*, c.name AS category_name, parent.name AS category_parent_name, c.slug AS category_slug, l.name AS location_name, l.code AS location_code, " +
        "s.name AS status_name, s.slug AS status_slug, s.color AS status_color " +
        "FROM parts p JOIN categories c ON c.id = p.category_id LEFT JOIN categories parent ON parent.id = c.parent_id " +
        "LEFT JOIN locations l ON l.id = p.location_id LEFT JOIN part_statuses s ON s.id = p.status_id " +
        "WHERE p.id IN (" + marks + ")",
      ).bind(...chunk).all<DbPartRow>();
      await this.rebuildSearchTextForRows(results);
    }
  }

  async listAlternatives(partId: number): Promise<PartAlternative[]> {
    const { results } = await this.db.prepare(`
      SELECT a.text, (
        SELECT p.id FROM parts p
        WHERE p.archived_at IS NULL AND p.id != a.part_id
          AND p.model_number = a.text
        UNION ALL
        SELECT p.id FROM parts p
        WHERE p.archived_at IS NULL AND p.id != a.part_id AND p.name = a.text
        LIMIT 1
      ) AS linkedPartId
      FROM part_alternatives a WHERE a.part_id = ? ORDER BY a.sort_order, a.id
    `).bind(partId).all<PartAlternative>();
    return results;
  }

  private replaceAttributesStatements(partId: number, attributes: PartAttribute[]): D1PreparedStatement[] {
    return [
      this.db.prepare("DELETE FROM part_attributes WHERE part_id = ?").bind(partId),
      this.db.prepare("DELETE FROM part_attribute_values WHERE part_id = ?").bind(partId),
      ...attributes.map((attribute) =>
        this.db
          .prepare(
            `INSERT INTO part_attributes (part_id, key, label, value, unit, normalized_value)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            partId,
            attribute.key,
            attribute.label ?? null,
            attribute.value,
            attribute.unit ?? null,
            attribute.normalizedValue ?? attribute.value.toLowerCase(),
          ),
      ),
      ...attributes.map((attribute) => {
        const numVal = Number(attribute.value);
        const valueNumber = Number.isFinite(numVal) ? numVal : null;
        const displayValue = attribute.value + (attribute.unit ?? "");
        return this.db
          .prepare(
            `INSERT INTO part_attribute_values (part_id, attribute_definition_id, value_text, value_number, unit, display_value)
             SELECT ?, ad.id, ?, ?, ?, ?
             FROM attribute_definitions ad
             JOIN parts p ON p.id = ? AND p.category_id = ad.category_id
             WHERE ad.key = ?`,
          )
          .bind(
            partId,
            attribute.value,
            valueNumber,
            attribute.unit ?? null,
            displayValue,
            partId,
            attribute.key,
          );
      }),
    ];
  }

  private replaceTagsStatements(partId: number, tagIds: number[]): D1PreparedStatement[] {
    return [
      this.db.prepare("DELETE FROM part_tags WHERE part_id = ?").bind(partId),
      ...[...new Set(tagIds)].map((tagId) =>
        this.db.prepare("INSERT INTO part_tags (part_id, tag_id) VALUES (?, ?)").bind(partId, tagId),
      ),
    ];
  }

  private replaceAlternativesStatements(partId: number, alternatives: string[]): D1PreparedStatement[] {
    return [
      this.db.prepare("DELETE FROM part_alternatives WHERE part_id = ?").bind(partId),
      ...[...new Set(alternatives)].map((text, index) =>
        this.db
          .prepare("INSERT INTO part_alternatives (part_id, text, sort_order) VALUES (?, ?, ?)")
          .bind(partId, text, index),
      ),
    ];
  }

  private movementStatement(partId: number, movement: StockMovementInput): D1PreparedStatement {
    return this.db
      .prepare(
        `INSERT INTO stock_movements (part_id, movement_type, quantity_before, quantity_delta, quantity_after, reason, memo)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        partId,
        movement.movementType,
        movement.quantityBefore,
        movement.quantityDelta,
        movement.quantityAfter,
        movement.reason ?? null,
        movement.memo ?? null,
      );
  }

  private async rebuildSearchTextForRows(rows: DbPartRow[]): Promise<void> {
    const statements: D1PreparedStatement[] = [];

    for (const part of await hydrateParts(this.db, rows)) {
      const searchText = toSearchText({ ...part, tagNames: part.tags.map(tag => tag.name) });
      statements.push(
        this.db.prepare("UPDATE parts SET search_text = ?, updated_at = datetime('now') WHERE id = ?").bind(searchText, part.id),
      );
    }

    if (statements.length > 0) await this.db.batch(statements);
  }
}
