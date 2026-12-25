import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { pageOf, type Named } from "../list";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction } from "./attendance-mock-utils";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import type { JobsOptions, JobStub } from "./jobs";

export type InventoryReorderInsight = ApiSchemas["ReorderInsight"];
export type InventoryMaintenanceInsight = ApiSchemas["MaintenanceInsight"];

/** Each report's wire row (`apps/api/apps/inventory_assets/reports/serializers.py`). */
export interface InventoryReportRowRecords {
  "asset-register": ApiSchemas["AssetRegisterRow"][];
  "stock-valuation": ApiSchemas["StockValuationRow"][];
  "stock-consumption": ApiSchemas["StockConsumptionRow"][];
  procurement: ApiSchemas["ProcurementRow"][];
  "procurement-spend": ApiSchemas["ProcurementSpendRow"][];
  "audit-variance": ApiSchemas["AuditVarianceRow"][];
  "maintenance-cost": ApiSchemas["MaintenanceCostRow"][];
}
export type InventoryReportStubKind = keyof InventoryReportRowRecords;

const PERIOD = ["campus_id", "date_from", "date_to"];
/** `services.REPORTS`: the filters each kind takes and the columns `meta.totals` sums. */
const REPORTS: Record<InventoryReportStubKind, { filters: string[]; money: string[] }> = {
  "asset-register": {
    filters: ["campus_id", "asset_category_id", "status", "holder_staff_id"],
    money: ["purchase_cost", "value"],
  },
  "stock-valuation": { filters: ["campus_id", "as_of"], money: ["value"] },
  "stock-consumption": { filters: PERIOD, money: ["value"] },
  procurement: {
    filters: PERIOD,
    money: ["ordered_value", "received_value", "outstanding_value", "received_not_billed"],
  },
  "procurement-spend": {
    filters: PERIOD,
    money: ["ordered_value", "received_value", "billed_value"],
  },
  "audit-variance": { filters: PERIOD, money: ["variance_value"] },
  "maintenance-cost": { filters: PERIOD, money: ["cost", "tax"] },
};

/** The server's sentences, copied verbatim (L5): `reports/viewset.py`, `insights/views.py`. */
const TOO_LARGE = "This report is too large to return inline. Export it with the same filters.";
const INSIGHT_OFF = "This insight is not enabled for your school.";

type Row = Record<string, unknown>;

export interface InventoryReportCall {
  kind: string;
  params: Record<string, string>;
}

export interface InventoryReportsOptions {
  permissions: PermissionKey[];
  /** Named by the rows' `campus`, so `campus_id` can narrow them. */
  campuses: Named[];
  rows?: Partial<InventoryReportRowRecords>;
  /** The inline ceiling (`services.INLINE_ROW_LIMIT`). */
  rowLimit?: number;
  /** `null`: the insight's flag is off (403 `module_disabled`). */
  reorder?: InventoryReorderInsight[] | null;
  maintenance?: InventoryMaintenanceInsight[] | null;
}

/** What the stub was asked for, and the export jobs it started. */
export class InventoryReportsState {
  readonly runs: InventoryReportCall[] = [];
  readonly exports: (InventoryReportCall & { key: string | undefined })[] = [];
  readonly jobs: Record<string, JobStub[]> = {};
  /** Each job's file, served only by the export's own route. */
  readonly files: Record<string, string> = {};

  constructor(readonly options: InventoryReportsOptions) {}

  jobsOptions(): JobsOptions {
    return { jobs: this.jobs };
  }

  holds(key: PermissionKey): boolean {
    return this.options.permissions.includes(key);
  }

  /** The rows a report's filters leave. Only the campus narrows them: which rows a date, a status
   * or a holder keeps is the API suite's (`inventory_assets/reports/tests`). */
  rowsFor(kind: InventoryReportStubKind, campusId: string | undefined): Row[] {
    const rows = (this.options.rows?.[kind] ?? []) as unknown as Row[];
    if (campusId === undefined) return rows;
    const campus = this.options.campuses.find((option) => option.id === campusId)?.name;
    return rows.filter((row) => !("campus" in row) || row["campus"] === campus);
  }
}

/** A column's sum in whole cents, so the total carries no float error. */
function total(rows: Row[], column: string): string {
  const cents = rows.reduce((sum, row) => sum + Math.round(Number(row[column] ?? 0) * 100), 0);
  return (cents / 100).toFixed(2);
}

const isKind = (kind: string): kind is InventoryReportStubKind => Object.hasOwn(REPORTS, kind);

/** A 400 naming each filter the kind does not take, as `InventoryReportQuerySerializer` does. */
function untaken(kind: InventoryReportStubKind, names: string[]): MockResponse | null {
  const details = names
    .filter((name) => !REPORTS[kind].filters.includes(name))
    .map((field) => ({ field, issue: `The ${kind} report does not take this filter.` }));
  return details.length > 0 ? fail(400, "Validation failed.", { details }) : null;
}

/**
 * The seven inventory reports, their exports and the two insights (module doc §16), each behind its
 * §4 key. An export's job runs once, then succeeds, and its file comes from
 * `GET /inventory/report-exports/{job_id}/file`. Pass `jobsOptions()` to `jobsModule`.
 */
export function inventoryReportsModule(state: InventoryReportsState): MockModule {
  const forbidden = (): MockResponse => fail(403, PERMISSION_DENIED);

  const insight = (
    rows: { campus_id: string }[] | null | undefined,
    params: URLSearchParams,
  ): MockResponse => {
    if (!state.holds("inventory.insight.view")) return forbidden();
    if (rows === null) return fail(403, INSIGHT_OFF, { code: "module_disabled" });
    const campusId = params.get("campus_id");
    return pageOf(
      (rows ?? []).filter((row) => campusId === null || row.campus_id === campusId),
      params,
    );
  };

  return (api) => {
    api.get("/inventory/reports/:kind", (request) => {
      if (!state.holds("inventory.report.view")) return forbidden();
      const kind = request.params["kind"] ?? "";
      if (!isKind(kind)) return fail(404, "Not found.");
      const params = Object.fromEntries(request.searchParams);
      state.runs.push({ kind, params });
      const refused = untaken(kind, Object.keys(params));
      if (refused) return refused;
      const rows = state.rowsFor(kind, params["campus_id"]);
      const rowLimit = state.options.rowLimit ?? 1000;
      if (rows.length > rowLimit) {
        return fail(422, TOO_LARGE, {
          code: "domain_rule_violation",
          details: [{ field: "non_field", issue: TOO_LARGE }],
          meta: { row_limit: rowLimit },
        });
      }
      const totals = Object.fromEntries(
        REPORTS[kind].money.map((column) => [column, total(rows, column)]),
      );
      return ok(rows, { meta: { kind, row_count: rows.length, totals } });
    });

    api.post("/inventory/reports/:kindAction", (request) => {
      const { id: kind, action } = colonAction(request.params["kindAction"]);
      if (action !== "export" || !isKind(kind)) return fail(404, "Not found.");
      if (!state.holds("inventory.report.export")) return forbidden();
      const params = (request.json() as Record<string, string> | null) ?? {};
      const refused = untaken(
        kind,
        Object.keys(params).filter((name) => name !== "format"),
      );
      if (refused) return refused;
      state.exports.push({ kind, params, key: request.headers["idempotency-key"] });
      const jobId = uuid();
      const format = params["format"] ?? "csv";
      state.jobs[jobId] = [
        { status: "running", progress: 40 },
        { status: "succeeded", progress: 100, result: { result_file_id: uuid(), format } },
      ];
      state.files[jobId] = `${REPORT_EXPORT_GLOB.slice(0, -2)}${jobId}.${format}`;
      return ok(
        { job_id: jobId, status: "queued" },
        { status: 202, meta: { message: "Report export queued." } },
      );
    });

    api.get("/inventory/report-exports/:jobId/file", (request) => {
      if (!state.holds("inventory.report.export")) return forbidden();
      const url = state.files[request.params["jobId"] ?? ""];
      return url === undefined ? fail(404, "Not found.") : ok({ download_url: url });
    });

    api.get("/inventory/insights/reorder", (request) =>
      insight(state.options.reorder, request.searchParams),
    );
    api.get("/inventory/insights/maintenance", (request) =>
      insight(state.options.maintenance, request.searchParams),
    );
  };
}
