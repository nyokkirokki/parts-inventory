import type { AttributeDefinition, Category, CategoryListHeader } from "@shared/types";
import { AppError } from "../../middleware/error-handler";
import type { DbAttributeDefinitionRow, DbCategoryListHeaderRow, DbCategoryRow } from "../../types";
import { mapAttributeDefinition, mapCategory, mapCategoryListHeader, slugify } from "../../utils";
import type { AttributeDefinitionInput, CategoryConfigurationInput, CategoryListHeaderInput, CategoryWriteInput } from "./categories.schemas";

export class CategoriesRepository {
  constructor(private readonly db: D1Database) {}

  async list(): Promise<Category[]> {
    const { results } = await this.db
      .prepare(
        `WITH part_stats AS (
           SELECT category_id, COUNT(id) AS part_count,
             SUM(CASE WHEN stock_quantity = 0 THEN 1 ELSE 0 END) AS out_of_stock_count,
             SUM(CASE WHEN stock_quantity <= low_stock_threshold AND low_stock_threshold > 0 THEN 1 ELSE 0 END) AS low_stock_count
           FROM parts
           WHERE archived_at IS NULL
           GROUP BY category_id
         ),
         category_map AS (
           SELECT id AS target_id, id AS source_id FROM categories
           UNION
           SELECT parent_id, id FROM categories WHERE parent_id IS NOT NULL
         )
         SELECT c.*,
           COALESCE(SUM(ps.part_count), 0) AS part_count,
           COALESCE(SUM(ps.out_of_stock_count), 0) AS out_of_stock_count,
           COALESCE(SUM(ps.low_stock_count), 0) AS low_stock_count
         FROM categories c
         LEFT JOIN category_map cm ON cm.target_id = c.id
         LEFT JOIN part_stats ps ON ps.category_id = cm.source_id
         GROUP BY c.id
         ORDER BY c.sort_order, c.name COLLATE NOCASE`,
      )
      .all<DbCategoryRow>();
    return results.map(mapCategory);
  }

  async findById(id: number): Promise<Category | null> {
    const row = await this.db.prepare("SELECT * FROM categories WHERE id = ?").bind(id).first<DbCategoryRow>();
    return row ? mapCategory(row) : null;
  }

  async findByName(name: string): Promise<Category | null> {
    const { results } = await this.db.prepare("SELECT * FROM categories WHERE name = ? COLLATE NOCASE LIMIT 2")
      .bind(name).all<DbCategoryRow>();
    if (results.length > 1) throw new AppError("AMBIGUOUS_CATEGORY", "同名のカテゴリがあります。カテゴリのslugを指定してください。", 409);
    return results[0] ? mapCategory(results[0]) : null;
  }

  async findBySlug(slug: string): Promise<Category | null> {
    const row = await this.db.prepare("SELECT * FROM categories WHERE slug = ?").bind(slug).first<DbCategoryRow>();
    return row ? mapCategory(row) : null;
  }

  private async validateParent(parentId: number | null, id?: number): Promise<void> {
    if (parentId === null) return;
    if (parentId === id) throw new AppError("INVALID_CATEGORY_PARENT", "自身を親カテゴリにはできません。", 400);
    const parent = await this.findById(parentId);
    if (!parent || parent.parentId != null) {
      throw new AppError("INVALID_CATEGORY_PARENT", "親カテゴリには最上位のカテゴリを指定してください。", 400);
    }
    if (id !== undefined) {
      const child = await this.db.prepare("SELECT id FROM categories WHERE parent_id = ? LIMIT 1").bind(id).first();
      if (child) throw new AppError("CATEGORY_HAS_CHILDREN", "子カテゴリがあるカテゴリは移動できません。", 409);
    }
  }

  private generatedSlug(name: string, parentId: number | null): string {
    return parentId === null ? slugify(name) : `parent-${parentId}-${slugify(name)}`;
  }

  private async writeCategory(statement: D1PreparedStatement): Promise<DbCategoryRow | null> {
    try {
      return await statement.first<DbCategoryRow>();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("INVALID_CATEGORY_PARENT")) throw new AppError("INVALID_CATEGORY_PARENT", "親カテゴリには最上位のカテゴリを指定してください。", 400);
      if (message.includes("CATEGORY_HAS_CHILDREN")) throw new AppError("CATEGORY_HAS_CHILDREN", "子カテゴリがあるカテゴリは移動できません。", 409);
      if (/UNIQUE constraint failed: categories\.slug/i.test(message)) throw new AppError("CATEGORY_SLUG_CONFLICT", "同じ識別子のカテゴリが存在します。カテゴリ名を変更してください。", 409);
      throw error;
    }
  }

  async create(input: CategoryWriteInput): Promise<Category> {
    await this.validateParent(input.parentId ?? null);
    const slug = input.slug ?? this.generatedSlug(input.name, input.parentId ?? null);
    const row = await this.writeCategory(this.db
      .prepare("INSERT INTO categories (name, slug, parent_id) VALUES (?, ?, ?) RETURNING *")
      .bind(input.name, slug, input.parentId ?? null));
    if (!row) throw new AppError("CATEGORY_CREATE_FAILED", "Failed to create category.", 500);
    return mapCategory(row);
  }

  async update(id: number, input: CategoryWriteInput): Promise<Category> {
    const current = await this.findById(id);
    if (!current) throw new AppError("CATEGORY_NOT_FOUND", "Category not found.", 404);
    const parentId = input.parentId === undefined ? current.parentId ?? null : input.parentId;
    await this.validateParent(parentId, id);
    const slug = input.slug ?? (input.name === current.name && parentId === (current.parentId ?? null) ? current.slug : this.generatedSlug(input.name, parentId));
    const row = await this.writeCategory(this.db
      .prepare("UPDATE categories SET name = ?, slug = ?, parent_id = CASE WHEN ? = 1 THEN ? ELSE parent_id END, updated_at = datetime('now') WHERE id = ? RETURNING *")
      .bind(input.name, slug, input.parentId === undefined ? 0 : 1, parentId, id));
    if (!row) throw new AppError("CATEGORY_NOT_FOUND", "Category not found.", 404);
    return mapCategory(row);
  }

  async delete(id: number, options?: { force?: boolean }): Promise<void> {
    const child = await this.db.prepare("SELECT id FROM categories WHERE parent_id = ? LIMIT 1").bind(id).first();
    if (child) throw new AppError("CATEGORY_HAS_CHILDREN", "子カテゴリを移動または削除してから親カテゴリを削除してください。", 409);
    const usage = await this.db
      .prepare(
        `SELECT
          SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS active_cnt,
          SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) AS archived_cnt
         FROM parts WHERE category_id = ?`,
      )
      .bind(id)
      .first<{ active_cnt: number | null; archived_cnt: number | null }>();
    if ((usage?.active_cnt ?? 0) > 0) {
      throw new AppError(
        "CATEGORY_IN_USE",
        "このカテゴリには部品が登録されているため削除できません。",
        409,
      );
    }
    if ((usage?.archived_cnt ?? 0) > 0) {
      if (options?.force) {
        await this.db.batch([
          this.db.prepare("DELETE FROM parts WHERE category_id = ? AND archived_at IS NOT NULL").bind(id),
          this.db.prepare("DELETE FROM categories WHERE id = ?").bind(id),
        ]);
        return;
      }

      const archived = await this.db
        .prepare("SELECT id, name, model_number FROM parts WHERE category_id = ? AND archived_at IS NOT NULL ORDER BY id")
        .bind(id)
        .all<{ id: number; name: string; model_number: string }>();
      throw new AppError(
        "CATEGORY_HAS_ARCHIVED_PARTS",
        "このカテゴリにはアーカイブ(削除)済みの部品が残っています。削除するとこれらも完全に削除されます。",
        409,
        { archivedParts: archived.results.map((r) => ({ id: r.id, name: r.name, modelNumber: r.model_number })) },
      );
    }

    try {
      const result = await this.db.prepare("DELETE FROM categories WHERE id = ?").bind(id).run();
      if (result.meta.changes === 0) throw new AppError("CATEGORY_NOT_FOUND", "Category not found.", 404);
    } catch (error) {
      if (/FOREIGN KEY constraint failed/i.test(String(error))) throw new AppError("CATEGORY_IN_USE", "関連する部品または子カテゴリがあるため削除できません。", 409);
      throw error;
    }
  }

  async listAttributeDefinitions(categoryId: number): Promise<AttributeDefinition[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM attribute_definitions WHERE category_id = ? ORDER BY sort_order, label")
      .bind(categoryId)
      .all<DbAttributeDefinitionRow>();
    return results.map(mapAttributeDefinition);
  }


  private async attributeStatements(categoryId: number, inputs: AttributeDefinitionInput[], preserveDefinitions = false): Promise<D1PreparedStatement[]> {
    if (!(await this.findById(categoryId))) {
      throw new AppError("CATEGORY_NOT_FOUND", "Category not found.", 404);
    }
    const existing = await this.listAttributeDefinitions(categoryId);
    const byId = new Map(existing.map((item) => [item.id, item]));
    const ids = inputs.flatMap((item) => item.id === undefined ? [] : [item.id]);
    if (new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) {
      throw new AppError("INVALID_ATTRIBUTE_ID", "Unknown or duplicate attribute definition ID.", 400);
    }
    const existingKeys = new Set<string>();
    for (const item of inputs) {
      if (!item.key || existingKeys.has(item.key)) {
        throw new AppError("DUPLICATE_ATTRIBUTE_KEY", "Attribute keys must be unique and nonempty.", 400);
      }
      existingKeys.add(item.key);
    }

    // Check semantics in SQL under the same atomic batch as the DDL/DML.
    // Deleting or renaming an in-use key could cascade typed values or strand
    // raw attributes. Refuse the operation instead of silently dropping data.
    const inputJson = JSON.stringify(inputs);
    const oldIds = JSON.stringify(ids);
    const allSql = [
      "SELECT 1 FROM attribute_definitions d WHERE d.category_id=? AND (",
      "(NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE CAST(json_extract(j.value,'$.id') AS INTEGER)=d.id)",
      "AND (EXISTS (SELECT 1 FROM part_attributes pa JOIN parts p ON p.id=pa.part_id",
      "WHERE p.category_id=d.category_id AND pa.key=d.key)",
      "OR EXISTS (SELECT 1 FROM part_attribute_values v WHERE v.attribute_definition_id=d.id)",
      "OR EXISTS (SELECT 1 FROM category_list_headers h WHERE h.attribute_definition_id=d.id)))",
      "OR EXISTS (SELECT 1 FROM json_each(?) j",
      "WHERE CAST(json_extract(j.value,'$.id') AS INTEGER)=d.id AND (",
      "(json_extract(j.value,'$.key') IS NOT d.key AND (",
      "EXISTS (SELECT 1 FROM part_attributes pa JOIN parts p ON p.id=pa.part_id",
      "WHERE p.category_id=d.category_id AND pa.key=d.key)",
      "OR EXISTS (SELECT 1 FROM part_attribute_values v WHERE v.attribute_definition_id=d.id)))",
      "OR (json_extract(j.value,'$.dataType') IS NOT d.data_type",
      "AND EXISTS (SELECT 1 FROM part_attribute_values v WHERE v.attribute_definition_id=d.id))",
      ")))",
    ].join(" ");
    const guard = [
      "INSERT INTO attribute_change_guards (category_id, valid)",
      "VALUES (?, CASE WHEN NOT EXISTS (" + allSql + ") THEN 1 ELSE 0 END)",
    ].join(" ");
    const inputColumns = ["key","label","data_type","unit","group_name","is_searchable","sort_order","updated_at"];
    const inputValues = [
      "json_extract(j.value,'$.key')", "json_extract(j.value,'$.label')",
      "json_extract(j.value,'$.dataType')", "json_extract(j.value,'$.unit')",
      "json_extract(j.value,'$.groupName')", "json_extract(j.value,'$.isSearchable')",
      "json_extract(j.value,'$.sortOrder')", "datetime('now')",
    ];
    const statements: D1PreparedStatement[] = [
      this.db.prepare(guard).bind(categoryId, categoryId, inputJson, inputJson),
      ...(preserveDefinitions ? [] : [this.db.prepare(
        "DELETE FROM attribute_definitions WHERE category_id=? AND id NOT IN " +
        "(SELECT CAST(value AS INTEGER) FROM json_each(?))",
      ).bind(categoryId, oldIds)]),
      this.db.prepare(
        "UPDATE attribute_definitions SET (" + inputColumns.join(",") + ") = " +
        "(SELECT " + inputValues.join(",") + " FROM json_each(?) j " +
        "WHERE CAST(json_extract(j.value,'$.id') AS INTEGER)=attribute_definitions.id) " +
        "WHERE category_id=? AND id IN (SELECT CAST(value AS INTEGER) FROM json_each(?))",
      ).bind(inputJson, categoryId, oldIds),
      this.db.prepare(
        "INSERT INTO attribute_definitions (category_id,key,label,data_type,unit,group_name,is_searchable,sort_order) " +
        "SELECT ?, json_extract(j.value,'$.key'), json_extract(j.value,'$.label'), " +
        "json_extract(j.value,'$.dataType'), json_extract(j.value,'$.unit'), " +
        "json_extract(j.value,'$.groupName'), json_extract(j.value,'$.isSearchable'), " +
        "json_extract(j.value,'$.sortOrder') FROM json_each(?) j " +
        "WHERE json_type(j.value,'$.id') IS NULL",
      ).bind(categoryId, inputJson),
      this.db.prepare(
        "INSERT OR IGNORE INTO part_attribute_values " +
        "(part_id,attribute_definition_id,value_text,value_number,unit,display_value) " +
        "SELECT pa.part_id,d.id,pa.value,CASE WHEN pa.value NOT GLOB '*[^0-9.eE+-]*' " +
        "AND pa.value GLOB '*[0-9]*' THEN CAST(pa.value AS REAL) ELSE NULL END, " +
        "pa.unit,pa.value || coalesce(pa.unit,'') FROM part_attributes pa " +
        "JOIN parts p ON p.id=pa.part_id JOIN attribute_definitions d " +
        "ON d.category_id=p.category_id AND d.key=pa.key WHERE p.category_id=?",
      ).bind(categoryId),
      this.db.prepare("DELETE FROM attribute_change_guards WHERE category_id=?").bind(categoryId),
    ];
    return statements;
  }

  private async commitAttributeChanges(statements: D1PreparedStatement[]): Promise<void> {
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (/attribute_guard_valid|attribute_change_guards|CHECK constraint failed.*valid/i.test(String(error))) {
        throw new AppError(
          "ATTRIBUTE_IN_USE",
          "部品や一覧で使用中の仕様項目は削除・キー変更・データ型変更できません。一覧から外す場合は非表示にしてください。",
          409,
        );
      }
      throw error;
    }
  }

  async updateAttributeDefinitions(categoryId: number, inputs: AttributeDefinitionInput[]): Promise<void> {
    await this.commitAttributeChanges(await this.attributeStatements(categoryId, inputs));
  }

  // Definitions and headers are one D1 transaction. New headers resolve their
  // attribute by category-local key inside the batch, never by display label.
  async updateConfiguration(categoryId: number, input: CategoryConfigurationInput): Promise<void> {
    const attributes = input.attributes;
    const existing = await this.listAttributeDefinitions(categoryId);
    const existingIds = new Set(existing.map(a => a.id));
    const existingByKey = new Map(existing.map(a => [a.key, a.id]));
    // A display-settings save must never delete existing definitions.
    if (existing.some(a => !attributes.some(v => v.id === a.id))) {
      throw new AppError("ATTRIBUTE_IN_USE", "既存の仕様項目は削除せず、一覧を非表示にしてください。", 409);
    }
    const keys = new Set<string>();
    for (const a of attributes) {
      if (a.id !== undefined) {
        const old = existing.find(v => v.id === a.id);
        if (!old || (a.key && a.key !== old.key)) throw new AppError("INVALID_ATTRIBUTE_ID", "仕様項目の参照が不正です。", 400);
        a.key = old.key;
      } else {
        const base = a.key || slugify(a.label);
        let key = base, suffix = 2;
        while (keys.has(key) || existingByKey.has(key)) key = base + "-" + suffix++;
        a.key = key;
      }
      if (!a.key || keys.has(a.key)) throw new AppError("DUPLICATE_ATTRIBUTE_KEY", "仕様項目が重複しています。", 400);
      keys.add(a.key);
    }
    if (attributes.some(a => a.id !== undefined && !existingIds.has(a.id))) throw new AppError("INVALID_ATTRIBUTE_ID", "仕様項目の参照が不正です。", 400);
    const headers = input.headers;
    const oldHeaders = await this.listHeaders(categoryId);
    const headerIds = new Set(oldHeaders.map(h => h.id));
    const ids = headers.flatMap(h => h.id === undefined ? [] : [h.id]);
    if (new Set(ids).size !== ids.length || ids.some(id => !headerIds.has(id))) throw new AppError("INVALID_HEADER_ID", "一覧表示列の参照が不正です。", 400);
    const targets = new Set<string>();
    for (const h of headers) {
      const key = h.attributeIndex === undefined ? null : attributes[h.attributeIndex]?.key;
      if (h.attributeIndex !== undefined && !key) throw new AppError("INVALID_ATTRIBUTE_ID", "仕様項目の参照が不正です。", 400);
      const target = h.fieldKey ? "field:" + h.fieldKey : "attribute:" + key;
      if (targets.has(target)) throw new AppError("DUPLICATE_HEADER", "同じ一覧表示列を複数登録できません。", 400);
      targets.add(target);
    }
    const statements = await this.attributeStatements(categoryId, attributes, true);
    statements.push(this.db.prepare("DELETE FROM category_list_headers WHERE category_id=? AND id NOT IN (SELECT CAST(value AS INTEGER) FROM json_each(?))").bind(categoryId, JSON.stringify(ids)));
    for (const h of headers) {
      const key = h.attributeIndex === undefined ? null : attributes[h.attributeIndex].key!;
      const values = [categoryId, key, h.fieldKey ?? null, h.label, h.sortOrder, h.isVisible ? 1 : 0] as const;
      if (h.id !== undefined) {
        statements.push(this.db.prepare("UPDATE category_list_headers SET attribute_definition_id=(SELECT id FROM attribute_definitions WHERE category_id=? AND key=?), field_key=?, label=?, sort_order=?, is_visible=?, updated_at=datetime('now') WHERE id=? AND category_id=?").bind(...values,h.id,categoryId));
      } else {
        statements.push(this.db.prepare("INSERT INTO category_list_headers (category_id,attribute_definition_id,field_key,label,sort_order,is_visible) VALUES (?,(SELECT id FROM attribute_definitions WHERE category_id=? AND key=?),?,?,?,?)").bind(categoryId,...values));
      }
    }
    await this.commitAttributeChanges(statements);
  }

  async listHeaders(categoryId: number): Promise<CategoryListHeader[]> {
    const { results } = await this.db
      .prepare(
        `SELECT h.*,
                ad.key AS definition_key,
                ad.label AS definition_label,
                ad.data_type AS definition_data_type,
                ad.unit AS definition_unit,
                ad.group_name AS definition_group_name,
                ad.is_searchable AS definition_is_searchable,
                ad.sort_order AS definition_sort_order,
                ad.created_at AS definition_created_at,
                ad.updated_at AS definition_updated_at
         FROM category_list_headers h
         LEFT JOIN attribute_definitions ad ON ad.id = h.attribute_definition_id
         WHERE h.category_id = ?
         ORDER BY h.sort_order, h.id`,
      )
      .bind(categoryId)
      .all<DbCategoryListHeaderRow>();
    return results.map(mapCategoryListHeader);
  }

  async updateHeaders(categoryId: number, inputs: CategoryListHeaderInput[]): Promise<void> {
    const definitions = new Set((await this.listAttributeDefinitions(categoryId)).map(a => a.id));
    const currentIds = new Set((await this.listHeaders(categoryId)).map(h => h.id));
    const seenIds = new Set<number>();
    for (const h of inputs) {
      if (h.id !== undefined && (!currentIds.has(h.id) || seenIds.has(h.id))) throw new AppError("INVALID_HEADER_ID", "一覧表示列の参照が不正です。", 400);
      if (h.id !== undefined) seenIds.add(h.id);
      if (Boolean(h.fieldKey) === (h.attributeDefinitionId != null) || (h.attributeDefinitionId != null && !definitions.has(h.attributeDefinitionId))) {
        throw new AppError("INVALID_HEADER_REFERENCE", "基本列または同じカテゴリの仕様項目を1つ指定してください。", 400);
      }
    }
    const statements: D1PreparedStatement[] = [];

    // Delete headers that are not in the input list
    const incomingIds = inputs.map((i) => i.id).filter((id): id is number => typeof id === "number");
    if (incomingIds.length > 0) {
      statements.push(
        this.db
          .prepare(
            `DELETE FROM category_list_headers
             WHERE category_id = ? AND id NOT IN (${incomingIds.map(() => "?").join(",")})`,
          )
          .bind(categoryId, ...incomingIds),
      );
    } else {
      statements.push(this.db.prepare("DELETE FROM category_list_headers WHERE category_id = ?").bind(categoryId));
    }

    for (const input of inputs) {
      if (input.id) {
        statements.push(
          this.db
            .prepare(
              `UPDATE category_list_headers
               SET attribute_definition_id = ?, field_key = ?, label = ?, sort_order = ?, is_visible = ?, updated_at = datetime('now')
               WHERE id = ? AND category_id = ?`,
            )
            .bind(
              input.attributeDefinitionId ?? null,
              input.fieldKey ?? null,
              input.label,
              input.sortOrder,
              input.isVisible ? 1 : 0,
              input.id,
              categoryId,
            ),
        );
      } else {
        statements.push(
          this.db
            .prepare(
              `INSERT INTO category_list_headers (
                category_id, attribute_definition_id, field_key, label, sort_order, is_visible
              ) VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              categoryId,
              input.attributeDefinitionId ?? null,
              input.fieldKey ?? null,
              input.label,
              input.sortOrder,
              input.isVisible ? 1 : 0,
            ),
        );
      }
    }

    await this.db.batch(statements);
  }
}
