import { z } from "zod";

export const categoryWriteSchema = z.object({
  name: z.string().trim().min(1),
  slug: z.string().trim().min(1).optional(),
  parentId: z.number().int().positive().nullable().optional(),
});

export const attributeDefinitionSchema = z.object({
  id: z.number().optional(),
  key: z.string().trim().min(1).optional(),
  label: z.string().trim().min(1),
  dataType: z.enum(["text", "number", "boolean", "date"]),
  unit: z.string().trim().optional().nullable(),
  groupName: z.string().trim().optional().nullable(),
  isSearchable: z.boolean().default(true),
  sortOrder: z.number().default(0),
});

export const categoryListHeaderSchema = z.object({
  id: z.number().optional(),
  attributeDefinitionId: z.number().optional().nullable(),
  fieldKey: z.enum(["modelNumber", "name", "description", "manufacturer", "categoryName", "status", "location", "stockQuantity", "price", "footprint", "lowStockThreshold", "purchaseUrl", "datasheetUrl", "memo", "tags", "createdAt", "updatedAt", "archived", "actions"]).optional().nullable(),
  label: z.string().trim().min(1),
  sortOrder: z.number().default(0),
  isVisible: z.boolean().default(true),
});

export type CategoryWriteInput = z.infer<typeof categoryWriteSchema>;
export type AttributeDefinitionInput = z.infer<typeof attributeDefinitionSchema>;
export type CategoryListHeaderInput = z.infer<typeof categoryListHeaderSchema>;

export const categoryConfigurationSchema = z.object({
  deleteAttributeIds: z.array(z.number().int().positive()).max(100).optional(),
  attributes: z.array(attributeDefinitionSchema).max(100),
  headers: z.array(categoryListHeaderSchema.omit({ attributeDefinitionId: true }).extend({
    attributeIndex: z.number().int().nonnegative().optional(),
  }).refine(h => Boolean(h.fieldKey) !== (h.attributeIndex !== undefined), {
    message: "基本列または仕様項目を1つ指定してください。",
  })).max(100),
});
export type CategoryConfigurationInput = z.infer<typeof categoryConfigurationSchema>;
