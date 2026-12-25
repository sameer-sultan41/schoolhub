import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). `depreciation_rate` is a decimal string, in percent. */
export type AssetCategoryRecord = ApiSchemas["AssetCategory"];

type AssetCategoryServerField = "id" | "created_at" | "updated_at";

export type AssetCategoryInput = Omit<AssetCategoryRecord, AssetCategoryServerField>;
export type AssetCategoryUpdateInput = Omit<
  ApiSchemas["PatchedAssetCategory"],
  AssetCategoryServerField
>;

/** A category with its subcategories, as the tree shows it. */
export interface AssetCategoryNode {
  record: AssetCategoryRecord;
  children: AssetCategoryNode[];
}
