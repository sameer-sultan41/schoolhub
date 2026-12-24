import type { ApiSchemas } from "@schoolhub/api-client";

import type { AssetStatus } from "@/services/modules/inventory/assets/assets-type";

/** Each report's generated row shape (ADR-0017), by the kind in its path. */
export interface InventoryReportRows {
  "asset-register": ApiSchemas["AssetRegisterRow"];
  "stock-valuation": ApiSchemas["StockValuationRow"];
  "stock-consumption": ApiSchemas["StockConsumptionRow"];
  procurement: ApiSchemas["ProcurementRow"];
  "procurement-spend": ApiSchemas["ProcurementSpendRow"];
  "audit-variance": ApiSchemas["AuditVarianceRow"];
  "maintenance-cost": ApiSchemas["MaintenanceCostRow"];
}

export type InventoryReportKind = keyof InventoryReportRows;

/** The row type of one report. */
export type InventoryReportRowOf<K extends InventoryReportKind> = InventoryReportRows[K];

/** The status a procurement row groups its orders by. */
export type ProcurementOrderStatus = ApiSchemas["ProcurementRow"]["status"];

/** Shared with every report module (`services/shared/report-export.ts`). */
export type { ReportFormat } from "@/services/shared/report-export";

/** A report's parameters. A kind takes only some of them (`INVENTORY_REPORT_KIND_FIELDS`), and the
 * server refuses any other with a 400. */
export interface InventoryReportQuery {
  kind: InventoryReportKind;
  campusId?: string;
  assetCategoryId?: string;
  status?: AssetStatus;
  holderStaffId?: string;
  /** `YYYY-MM-DD`; the stock as it was at the end of that day. */
  asOf?: string;
  /** `YYYY-MM-DD`, both days included. */
  dateFrom?: string;
  dateTo?: string;
}

/** An inline report: its rows in the server's order, typed by its kind, and the server's sums of
 * its money columns as decimal strings, by column. */
export type InventoryReportRun = {
  [K in InventoryReportKind]: {
    kind: K;
    rows: InventoryReportRows[K][];
    totals: Record<string, string>;
  };
}[InventoryReportKind];

/** The inputs a kind takes beyond the campus, which every kind takes. */
export interface InventoryReportKindFields {
  /** A period: `date_from` and `date_to`. */
  period: boolean;
  /** One day: `as_of`. */
  asOf: boolean;
  /** An asset's category, status and holder. */
  asset: boolean;
}

/** The report form as the URL holds it (`INVENTORY_REPORT_URL_FILTERS`), blanks as `""`. */
export interface InventoryReportFormValues {
  kind: string;
  campus: string;
  category: string;
  status: string;
  staff: string;
  as_of: string;
  from: string;
  to: string;
}
