import { ApiError } from "@schoolhub/api-client";
import type { ApiMeta } from "@schoolhub/types";

import { copyMappedFields } from "@/lib/helpers";
import { ASSET_STATUSES } from "@/services/modules/inventory/assets/assets-constant";
import type { AssetStatus } from "@/services/modules/inventory/assets/assets-type";
import {
  INVENTORY_REPORT_FILENAME_PREFIX,
  INVENTORY_REPORT_KIND_FIELDS,
  INVENTORY_REPORT_QUERY_FIELDS,
  INVENTORY_REPORT_ROW_LIMIT_META_KEY,
} from "./inventory-reports-constant";
import type {
  InventoryReportFormValues,
  InventoryReportKind,
  InventoryReportQuery,
  ReportFormat,
} from "./inventory-reports-type";

/** The inventory reports' pure helpers: plain data in, plain data out. */

export function isInventoryReportKind(value: string): value is InventoryReportKind {
  return Object.hasOwn(INVENTORY_REPORT_KIND_FIELDS, value);
}

const isAssetStatus = (value: string): value is AssetStatus =>
  (ASSET_STATUSES as readonly string[]).includes(value);

/** The report the form describes, or `null` while it cannot run (an unknown kind, a period that
 * ends before it starts). A filter the kind does not take is left out: the server refuses it. */
export function toInventoryReportQuery(
  values: InventoryReportFormValues,
): InventoryReportQuery | null {
  if (!isInventoryReportKind(values.kind)) return null;
  const takes = INVENTORY_REPORT_KIND_FIELDS[values.kind];
  if (takes.period && values.from !== "" && values.to !== "" && values.to < values.from) {
    return null;
  }
  const pick = (taken: boolean, value: string) => (taken && value !== "" ? value : undefined);
  return {
    kind: values.kind,
    campusId: pick(true, values.campus),
    assetCategoryId: pick(takes.asset, values.category),
    status: takes.asset && isAssetStatus(values.status) ? values.status : undefined,
    holderStaffId: pick(takes.asset, values.staff),
    asOf: pick(takes.asOf, values.as_of),
    dateFrom: pick(takes.period, values.from),
    dateTo: pick(takes.period, values.to),
  };
}

/** The blanks a change to `kind` writes, so the URL never keeps a filter the report ignores. */
export function inventoryReportKindResets(kind: string): Partial<InventoryReportFormValues> {
  if (!isInventoryReportKind(kind)) return {};
  const takes = INVENTORY_REPORT_KIND_FIELDS[kind];
  return {
    ...(takes.asset ? {} : { category: "", status: "", staff: "" }),
    ...(takes.asOf ? {} : { as_of: "" }),
    ...(takes.period ? {} : { from: "", to: "" }),
  };
}

/** The report's query string, and the export's body beside its `format`. */
export function toInventoryReportParams(query: InventoryReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, INVENTORY_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

/** `meta.totals`, read without trusting its shape: only the decimal strings are kept. */
export function inventoryReportTotals(meta: ApiMeta | undefined): Record<string, string> {
  const totals = meta?.totals;
  if (typeof totals !== "object" || totals === null) return {};
  return Object.fromEntries(
    Object.entries(totals).filter((entry): entry is [string, string] => {
      return typeof entry[1] === "string";
    }),
  );
}

/** The inline ceiling a too-large report was refused at (`meta.row_limit` on the 422), or `null`
 * for any other error. */
export function inventoryReportRowLimit(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const limit = error.meta[INVENTORY_REPORT_ROW_LIMIT_META_KEY];
  return typeof limit === "number" ? limit : null;
}

/** The downloaded file's name hint, e.g. `inventory-report-stock-valuation-2027-03-31.csv`. */
export function inventoryReportFilename(query: InventoryReportQuery, format: ReportFormat): string {
  const day = query.asOf ?? query.dateTo;
  const suffix = day === undefined ? "" : `-${day}`;
  return `${INVENTORY_REPORT_FILENAME_PREFIX}-${query.kind}${suffix}.${format}`;
}
