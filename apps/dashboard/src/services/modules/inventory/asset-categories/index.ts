import {
  createAssetCategory,
  fetchAssetCategories,
  updateAssetCategory,
} from "./asset-categories-service";

export const AssetCategoriesService = {
  fetchAssetCategories,
  createAssetCategory,
  updateAssetCategory,
};
export type {
  AssetCategoryInput,
  AssetCategoryNode,
  AssetCategoryRecord,
  AssetCategoryUpdateInput,
} from "./asset-categories-type";
