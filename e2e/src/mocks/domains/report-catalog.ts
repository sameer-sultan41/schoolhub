import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction } from "./attendance-mock-utils";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import type { JobsOptions, JobStub } from "./jobs";

export type CatalogReport = ApiSchemas["ReportDefinition"];
export type CatalogReportRun = ApiSchemas["ReportRun"];
type ReportConfig = ApiSchemas["ReportConfig"];

/** The server's sentences, copied verbatim (L5): `core/api/permissions.py`,
 * `reporting_analytics/exports/services.py`, `reporting_analytics/catalog/engine.py`. */
const MODULE_OFF = "This module is not enabled for your school.";
const OWN_LIMIT_REACHED = "You have too many exports being made. Try again when one is ready.";
const CHOICE_UNAVAILABLE = "This choice is not available.";

/** `fees.collection-by-method`: a period, a chart and a comparison. */
export function buildCatalogReport(overrides: Partial<CatalogReport> = {}): CatalogReport {
  return {
    key: "fees.collection-by-method",
    title: "Fee collection by payment method",
    description: "Payments received and refunds paid out in the period, by payment method.",
    period: "range",
    max_days: 366,
    filters: [],
    columns: [
      { key: "method", kind: "enum" },
      { key: "count", kind: "integer" },
      { key: "total", kind: "money" },
    ],
    formats: ["csv", "xlsx", "pdf"],
    chart: { kind: "bar", x: "method", series: ["total"] },
    compare_on: "method",
    required_permissions: ["fees.report.view"],
    can_export: true,
    ...overrides,
  };
}

/** One catalog report as the stub serves it. */
export interface CatalogReportStub {
  definition: CatalogReport;
  rows: CatalogReportRun["rows"];
  /** The earlier period's rows, sent when a run asks for a comparison. */
  earlierRows?: CatalogReportRun["rows"];
  truncated?: boolean;
  /** Each reference filter's choices, by its name; a run refuses any other id. */
  options?: Record<string, ApiSchemas["ReportOption"][]>;
}

export interface ReportCatalogOptions {
  permissions: PermissionKey[];
  reports: CatalogReportStub[];
  /** The `module.reports` flag; off answers 403 `module_disabled` everywhere. */
  isModuleOn?: boolean;
  /** Every export is refused: the caller has too many being made. */
  isExportLimitReached?: boolean;
}

/** What the stub was asked for, and the export jobs it started. */
export class ReportCatalogState {
  readonly runs: { report: string; config: ReportConfig }[] = [];
  readonly exports: { report: string; body: unknown; key: string | undefined }[] = [];
  readonly jobs: Record<string, JobStub[]> = {};
  /** Each job's file, served only by the export's own route. */
  readonly files: Record<string, string> = {};

  constructor(readonly options: ReportCatalogOptions) {}

  jobsOptions(): JobsOptions {
    return { jobs: this.jobs };
  }
}

/** The dates the stub resolves every named period to; which dates a name means is the API suite's
 * (`core/reports/tests`). */
const DATES = { start_date: "2026-12-01", end_date: "2026-12-31" };
const EARLIER_DATES = { start_date: "2026-11-01", end_date: "2026-11-30" };

/**
 * `/reports`, one report's definition, choices, run and export, and `/report-exports`
 * (`reporting_analytics/{catalog,exports}`). An export's job runs once, then succeeds. Pass
 * `jobsOptions()` to `jobsModule`.
 */
export function reportCatalogModule(state: ReportCatalogState): MockModule {
  const { permissions, reports, isModuleOn = true, isExportLimitReached = false } = state.options;

  const refused = (key: PermissionKey): MockResponse | null => {
    if (!isModuleOn) return fail(403, MODULE_OFF, { code: "module_disabled" });
    return permissions.includes(key) ? null : fail(403, PERMISSION_DENIED);
  };
  const find = (key: string | undefined) =>
    reports.find(({ definition }) => definition.key === key);

  function run(stub: CatalogReportStub, config: ReportConfig): MockResponse {
    const { definition, rows, earlierRows = [], truncated = false, options = {} } = stub;
    state.runs.push({ report: definition.key, config });
    const details = definition.filters
      .filter(({ name, kind }) => {
        const id = config.filters?.[name];
        if (kind !== "reference" || id === undefined || id === null) return false;
        return !options[name]?.some((option) => option.id === id);
      })
      .map(({ name }) => ({ field: `filters.${name}`, issue: CHOICE_UNAVAILABLE }));
    if (details.length > 0) {
      // As `envelope_exception_handler` words it: the one reason itself, or the status's code.
      const message = details.length === 1 ? CHOICE_UNAVAILABLE : "unprocessable";
      return fail(422, message, { code: "domain_rule_violation", details });
    }
    const answer: CatalogReportRun = {
      columns: definition.columns,
      rows,
      totals: null,
      filters: { ...config.filters, ...(definition.period === "none" ? {} : DATES) },
      comparison: config.compare ? { ...EARLIER_DATES, rows: earlierRows, totals: null } : null,
      truncated,
    };
    return ok(answer);
  }

  function queueExport(report: string, body: unknown, key: string | undefined): MockResponse {
    const denied = refused("reports.report.export");
    if (denied) return denied;
    state.exports.push({ report, body, key });
    if (isExportLimitReached) return fail(429, OWN_LIMIT_REACHED, { code: "too_many_exports" });
    const jobId = uuid();
    const format = (body as { format?: string } | null)?.format ?? "csv";
    state.jobs[jobId] = [
      { status: "running", progress: 40 },
      { status: "succeeded", progress: 100, result: { result_file_id: uuid(), format } },
    ];
    state.files[jobId] = `${REPORT_EXPORT_GLOB.slice(0, -2)}${jobId}.${format}`;
    return ok({ job_id: jobId, status: "queued" }, { status: 202 });
  }

  return (api) => {
    api.get(
      "/reports",
      () => refused("reports.report.run") ?? ok(reports.map(({ definition }) => definition)),
    );

    api.get("/reports/:key", (request) => {
      const stub = find(request.params["key"]);
      return (
        refused("reports.report.run") ?? (stub ? ok(stub.definition) : fail(404, "Not found."))
      );
    });

    api.get("/reports/:key/filter-options", (request) => {
      const denied = refused("reports.report.run");
      if (denied) return denied;
      const params = request.searchParams;
      const search = params.get("search")?.toLowerCase() ?? "";
      const id = params.get("id");
      const options = find(request.params["key"])?.options?.[params.get("filter") ?? ""] ?? [];
      return ok(
        options.filter((option) =>
          id === null ? option.label.toLowerCase().includes(search) : option.id === id,
        ),
      );
    });

    api.post("/reports/:keyAction", (request) => {
      const { id: key, action } = colonAction(request.params["keyAction"]);
      const denied = refused("reports.report.run");
      if (denied) return denied;
      const stub = find(key);
      if (!stub) return fail(404, "Not found.");
      if (action === "run") return run(stub, request.json() as ReportConfig);
      if (action === "export") {
        return queueExport(key, request.json(), request.headers["idempotency-key"]);
      }
      return fail(404, "Not found.");
    });

    api.post("/report-exports/:jobAction", (request) => {
      const { id: jobId, action } = colonAction(request.params["jobAction"]);
      const url = action === "download" ? state.files[jobId] : undefined;
      return url === undefined ? fail(404, "Not found.") : ok({ download_url: url });
    });
  };
}
