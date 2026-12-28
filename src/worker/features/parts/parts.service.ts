import type { PartDetail, PartsAnalytics, PartSummary } from "@shared/types";
import type { DbPartRow } from "../../types";
import { CategoriesRepository } from "../categories/categories.repository";
import { TagsRepository } from "../tags/tags.repository";
import { AppError } from "../../middleware/error-handler";
import { toSearchText } from "../../utils";
import type { PartListFilters, PartsRepository } from "./parts.repository";
import type { PartWriteInput, StockChangeInput } from "./parts.schemas";
import { duplicateQuantity, invalidQuantity, splitQuantity } from "@shared/engineering";
import { readPartAttributes } from "@shared/part-attributes";

function prepareAttributes(input: PartWriteInput, previous?: PartSummary) {
  const before = previous ? readPartAttributes(previous) : [];
  const duplicate = duplicateQuantity(input.attributes, before);
  if (duplicate) throw new AppError("DUPLICATE_QUANTITY", duplicate + " が重複しています。", 400);
  const invalid = input.attributes.find(a => invalidQuantity(a, before));
  if (invalid) {
    throw new AppError("INVALID_QUANTITY", (invalid.label || invalid.key) + " の数値・接頭語と単位を確認してください。", 400);
  }
  return {...input, attributes:input.attributes.map(a =>
    before.some(b => b.key === a.key && b.value === a.value && (b.unit ?? "") === (a.unit ?? "")) ? a : splitQuantity(a))};
}

export class PartsService {
  constructor(
    private readonly partsRepository: PartsRepository,
    private readonly categoriesRepository: CategoriesRepository,
    private readonly tagsRepository: TagsRepository,
  ) {}

  listWithOverview(filters: PartListFilters) {
    return this.partsRepository.listWithOverview(filters);
  }

  async list(filters: PartListFilters): Promise<{ items: PartSummary[]; total: number }> {
    return this.partsRepository.list(filters);
  }

  getStats(filters: PartListFilters): Promise<PartsAnalytics["totals"]> {
    return this.partsRepository.getStats(filters);
  }

  async getAnalytics(filters: PartListFilters): Promise<PartsAnalytics> {
    return this.partsRepository.getAnalytics(filters);
  }

  async getDetail(id: number, movementLimit?: number): Promise<PartDetail & { editRevision: number }> {
    const part = await this.partsRepository.getById(id);
    if (!part) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
    const [movements, alternatives] = await Promise.all([
      this.partsRepository.listMovements(id, movementLimit),
      this.partsRepository.listAlternatives(id),
    ]);
    return { ...part, movements, alternatives };
  }

  private async prepareWrite(raw: PartWriteInput, previous?: PartSummary) {
    const input = prepareAttributes(raw, previous);
    const { tagIds, tagNames } = await this.resolveTags(input);
    const category = await this.categoriesRepository.findById(input.categoryId);
    if (!category) throw new AppError("CATEGORY_NOT_FOUND", "Category not found.", 404);
    const locationId =
      input.locationId ??
      (input.locationName ? await this.partsRepository.ensureLocationByName(input.locationName) : null);

    const searchText = toSearchText({ ...input, categoryName: category.name, tagNames });
    return { record: { ...input, locationId, searchText }, tagIds };
  }

  async create(input: PartWriteInput): Promise<PartDetail> {
    const { record, tagIds } = await this.prepareWrite(input);
    return this.getDetail(await this.partsRepository.create(record, tagIds));
  }

  async update(id: number, input: PartWriteInput): Promise<PartDetail> {
    const existing = await this.partsRepository.getById(id);
    if (!existing) throw new AppError("PART_NOT_FOUND", "Part not found.", 404);
    if (input.editRevision !== existing.editRevision) {
      throw new AppError("PART_EDIT_CONFLICT", "編集中に部品が更新されました。入力内容を控えてページを再読み込みしてください。", 409);
    }
    const { record, tagIds } = await this.prepareWrite(input, existing);
    const stockMovement =
      existing.stockQuantity !== input.stockQuantity
        ? {
            movementType: "set" as const,
            quantityDelta: input.stockQuantity - existing.stockQuantity,
            quantityBefore: existing.stockQuantity,
            quantityAfter: input.stockQuantity,
            reason: "edit",
            memo: "Stock changed from edit form",
          }
        : undefined;

    await this.partsRepository.update(id, { ...record, editRevision: existing.editRevision }, tagIds, stockMovement);
    return this.getDetail(id);
  }

  async archive(id: number): Promise<void> {
    await this.partsRepository.archive(id);
  }

  async bulkArchive(ids: number[]): Promise<void> {
    await this.partsRepository.bulkArchive(ids);
  }

  async restore(id: number): Promise<void> {
    await this.partsRepository.restore(id);
  }

  async delete(id: number, archivedOnly = false): Promise<void> {
    await this.partsRepository.delete(id, archivedOnly);
  }

  async bulkDelete(ids: number[]): Promise<void> {
    await this.partsRepository.bulkDelete(ids);
  }

  async bulkUpdate(ids: number[], input: Partial<PartWriteInput>): Promise<void> {
    const data: Partial<DbPartRow> = {};
    if (input.categoryId !== undefined) data.category_id = input.categoryId;
    if (input.manufacturer !== undefined) data.manufacturer = input.manufacturer;
    if (input.footprint !== undefined) data.footprint = input.footprint;
    if (input.locationId !== undefined) data.location_id = input.locationId;
    if (input.locationName !== undefined) {
      const name = input.locationName?.trim();
      data.location_id = name ? await this.partsRepository.ensureLocationByName(name) : null;
    }
    if (input.caseNumber !== undefined) data.case_number = input.caseNumber;
    if (input.lowStockThreshold !== undefined) data.low_stock_threshold = input.lowStockThreshold;
    if (input.statusId !== undefined) data.status_id = input.statusId;
    if (input.memo !== undefined) data.memo = input.memo;

    await this.partsRepository.bulkUpdate(ids, data);
  }


  async changeStock(id: number, input: StockChangeInput, movementLimit?: number): Promise<PartDetail> {
    await this.partsRepository.changeStockAtomically(id, input);
    return this.getDetail(id, movementLimit);
  }

  async listMovements(id: number, limit?: number, before?: number) {
    return this.partsRepository.listMovements(id, limit, before);
  }

  async listDistinctAttributeValues(key: string) {
    return this.partsRepository.listDistinctAttributeValues(key);
  }

  private async resolveTags(input: PartWriteInput): Promise<{ tagIds: number[]; tagNames: string[] }> {
    const tagIds = new Set(input.tagIds);
    const tagNames: string[] = [];

    for (const name of input.tagNames) {
      const tag = await this.tagsRepository.ensureByName(name);
      tagIds.add(tag.id);
      tagNames.push(tag.name);
    }

    for (const tagId of input.tagIds) {
      const tag = await this.tagsRepository.findById(tagId);
      if (tag) tagNames.push(tag.name);
    }

    return { tagIds: [...tagIds], tagNames };
  }
}
