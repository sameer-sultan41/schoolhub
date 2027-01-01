"use client";

import { useTranslations } from "next-intl";

import { SpreadsheetImportButton } from "@/features/inventory/shared/spreadsheet-import-button";
import { Services } from "@/services";
import {
  ASSET_IMPORT_JOB_STORAGE_PREFIX,
  ASSET_IMPORT_OPTIONAL_COLUMNS,
  ASSET_IMPORT_REQUIRED_COLUMNS,
} from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_IMPORT_MAX_ROWS } from "@/services/shared/inventory";

/** Import assets (`inventory.asset.import`). */
export function AssetImportButton() {
  const t = useTranslations("inventory.assets.import");
  return (
    <SpreadsheetImportButton
      permission="inventory.asset.import"
      label={t("open")}
      title={t("title")}
      description={t("description", { max: INVENTORY_IMPORT_MAX_ROWS })}
      partialNote={t("partialNote")}
      requiredColumns={ASSET_IMPORT_REQUIRED_COLUMNS}
      optionalColumns={ASSET_IMPORT_OPTIONAL_COLUMNS}
      describeColumn={(column) => t(`columns.${column}`)}
      storageKeyPrefix={ASSET_IMPORT_JOB_STORAGE_PREFIX}
      start={Services.assets.triggerAssetImport}
    />
  );
}
