import {
  assignAsset,
  bulkAssignAssets,
  createAsset,
  disposeAsset,
  fetchAsset,
  fetchAssetPage,
  fetchAssetPhotoUrl,
  fetchLabelSheetUrl,
  recoverAsset,
  triggerAssetImport,
  triggerLabelPrint,
  updateAsset,
} from "./assets-service";

export const AssetsService = {
  fetchAssetPage,
  fetchAsset,
  fetchAssetPhotoUrl,
  createAsset,
  updateAsset,
  assignAsset,
  bulkAssignAssets,
  disposeAsset,
  recoverAsset,
  triggerAssetImport,
  triggerLabelPrint,
  fetchLabelSheetUrl,
};
export type {
  AssetCondition,
  AssetDisposalOutcome,
  AssetHandoverInput,
  AssetInput,
  AssetQuery,
  AssetRecord,
  AssetStatus,
  AssetUpdateInput,
} from "./assets-type";
