"use client";

import { useTranslations } from "next-intl";

import { SpreadsheetImportButton } from "@/features/inventory/shared/spreadsheet-import-button";
import { Services } from "@/services";
import {
  STOCK_IMPORT_JOB_STORAGE_PREFIX,
  STOCK_IMPORT_OPTIONAL_COLUMNS,
  STOCK_IMPORT_REQUIRED_COLUMNS,
} from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_IMPORT_MAX_ROWS } from "@/services/shared/inventory";

/** Import stock items with their opening stock (`inventory.stock-item.import`). */
export function StockImportButton() {
  const t = useTranslations("inventory.stock.import");
  return (
    <SpreadsheetImportButton
      permission="inventory.stock-item.import"
      label={t("open")}
      title={t("title")}
      description={t("description", { max: INVENTORY_IMPORT_MAX_ROWS })}
      partialNote={t("partialNote")}
      requiredColumns={STOCK_IMPORT_REQUIRED_COLUMNS}
      optionalColumns={STOCK_IMPORT_OPTIONAL_COLUMNS}
      describeColumn={(column) => t(`columns.${column}`)}
      storageKeyPrefix={STOCK_IMPORT_JOB_STORAGE_PREFIX}
      start={Services.stockItems.triggerStockItemImport}
    />
  );
}
