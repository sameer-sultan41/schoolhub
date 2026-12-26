import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { cursorPageOf } from "../list";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction } from "./attendance-mock-utils";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import { buildStaffLeaveType, type StaffLeaveTypeRecord } from "./hr-leave";
import type { FileDownloadStub, JobsOptions, JobStub } from "./jobs";

export type HrReportRowRecord = ApiSchemas["HrReportRow"];
export type HrReportSummaryRecord = ApiSchemas["HrReportSummary"];
export type HrAnomaliesRecord = ApiSchemas["HrAnomalies"];
export type LopRowRecord = ApiSchemas["LopRow"];

/** The server's sentences, copied verbatim (L5): `core/api/exceptions.py`'s `ModuleDisabled`
 * default and `analytics/viewset.py`'s `DETECTOR_OFF`. */
export const HR_REPORT_MESSAGES = {
  aiOff: "This module is not enabled for your school.",
  detectorOff: "Staff anomaly detection is not enabled for your school.",
} as const;

/** One parsed request the stub answered, for a spec to assert what the screen sent. */
export interface HrReportCall {
  kind: string;
  params: Record<string, string>;
}

export interface HrReportsOptions {
  permissions: PermissionKey[];
  /** Each kind's rows, returned as seeded: the stub does not filter them. */
  rows?: Partial<Record<string, HrReportRowRecord[]>>;
  lop?: LopRowRecord[];
  /** `null`: the AI summary flag is off (403 `module_disabled`). */
  summary?: HrReportSummaryRecord | null;
  budgetWarning?: boolean;
  /** `null`: the anomaly detector is off (403 `module_disabled`). */
  anomalies?: HrAnomaliesRecord | null;
  leaveTypes?: StaffLeaveTypeRecord[];
}

/**
 * `GET /hr-reports/{kind}` (rows inline), `POST /hr-reports/{kind}:export` (a 202 + a job whose
 * file the spec serves), `POST /hr-reports/{kind}:summarize`, `GET /lop-summary`,
 * `GET /hr-anomalies` and `GET /leave-types` (the form's leave type filter), each behind its
 * §4 key. `files` and `jobs` go to `jobsModule` through `jobsOptions()`: the job runs once, then
 * succeeds with a file.
 *
 * What it does not do: filter or scope rows, or decide the inline ceiling. Whether the server
 * narrows the rows as the screen asks is the backend tests' (`apps/hr_leave/reports/tests`).
 */
export class HrReportsState {
  readonly runs: HrReportCall[] = [];
  readonly exports: (HrReportCall & { format: string })[] = [];
  readonly summaries: HrReportCall[] = [];
  readonly lopRuns: Record<string, string>[] = [];
  readonly jobs: Record<string, JobStub[]> = {};
  readonly files: FileDownloadStub[] = [];
  readonly leaveTypes: StaffLeaveTypeRecord[];

  constructor(readonly options: HrReportsOptions) {
    this.leaveTypes = options.leaveTypes ?? [buildStaffLeaveType()];
  }

  jobsOptions(): JobsOptions {
    return { jobs: this.jobs, files: this.files, downloadRoute: "hr-report-exports" };
  }

  holds(key: PermissionKey): boolean {
    return this.options.permissions.includes(key);
  }
}

const bodyParams = (body: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries((body as Record<string, unknown> | null) ?? {}).map(([key, value]) => [
      key,
      String(value),
    ]),
  );

export function hrReportsModule(state: HrReportsState): MockModule {
  const forbidden = (): MockResponse => fail(403, PERMISSION_DENIED);
  const disabled = (message: string): MockResponse =>
    fail(403, message, { code: "module_disabled" });

  return (api) => {
    api.get("/hr-reports/:kind", (request) => {
      if (!state.holds("hr.report.view")) return forbidden();
      const kind = request.params["kind"] ?? "";
      state.runs.push({ kind, params: Object.fromEntries(request.searchParams) });
      const rows = state.options.rows?.[kind] ?? [];
      return ok(rows, { meta: { kind, row_count: rows.length } });
    });

    api.post("/hr-reports/:kindAction", (request) => {
      const { id: kind, action } = colonAction(request.params["kindAction"]);
      const params = bodyParams(request.json());
      if (action === "export") {
        if (!state.holds("hr.report.export")) return forbidden();
        const format = params["format"] ?? "csv";
        state.exports.push({ kind, params, format });
        const jobId = uuid();
        const fileId = uuid();
        state.jobs[jobId] = [
          { status: "running", progress: 40 },
          { status: "succeeded", progress: 100, result: { result_file_id: fileId, format } },
        ];
        state.files.push({
          id: fileId,
          downloadUrl: `${REPORT_EXPORT_GLOB.slice(0, -2)}${fileId}.${format}`,
        });
        return ok(
          { job_id: jobId, status: "queued" },
          { status: 202, meta: { message: `Report queued: ${kind}.` } },
        );
      }
      if (action === "summarize") {
        if (!state.holds("hr.report.summarize")) return forbidden();
        if (!state.options.summary) return disabled(HR_REPORT_MESSAGES.aiOff);
        state.summaries.push({ kind, params });
        return ok(state.options.summary, {
          meta: { budget_warning: state.options.budgetWarning ?? false },
        });
      }
      return fail(404, "Not found.");
    });

    api.get("/lop-summary", (request) => {
      if (!state.holds("hr.report.view")) return forbidden();
      state.lopRuns.push(Object.fromEntries(request.searchParams));
      return ok(state.options.lop ?? []);
    });

    api.get("/hr-anomalies", () => {
      if (!state.holds("hr.report.view")) return forbidden();
      if (!state.options.anomalies) return disabled(HR_REPORT_MESSAGES.detectorOff);
      return ok(state.options.anomalies);
    });

    api.get("/leave-types", (request) => cursorPageOf(state.leaveTypes, request.searchParams));
  };
}
