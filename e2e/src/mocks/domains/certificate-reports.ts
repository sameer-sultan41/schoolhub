import type { Page } from "@playwright/test";
import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import type { JobsOptions, JobStub } from "./jobs";

export type IssuanceReportRowRecord = ApiSchemas["IssuanceReportRow"];
export type RevocationReportRowRecord = ApiSchemas["RevocationReportRow"];

/** The one key that runs, exports and downloads each report (`reports/viewset.py`). */
const KEYS: Record<string, PermissionKey> = {
  issuance: "certificates.certificate.export",
  "pending-ageing": "certificates.certificate.approve",
  revocations: "certificates.revocation.view",
  "template-usage": "certificates.certificate.export",
};

/** `reports/serializers.py`'s refusal of a range that runs backwards. */
export const REPORT_RANGE_BACKWARDS = "The range ends before it starts.";

/** One certificate as the issuance report lists it. */
export function buildIssuanceReportRow(
  overrides: Partial<IssuanceReportRowRecord> = {},
): IssuanceReportRowRecord {
  return {
    serial_number: "CHR/2026-27/00001",
    certificate_type: "character_certificate",
    holder_name: "Ayesha Khan",
    issued_on: "2026-12-10",
    issued_by: "Sana Malik",
    is_duplicate: false,
    status: "issued",
    ...overrides,
  };
}

export function buildRevocationReportRow(
  overrides: Partial<RevocationReportRowRecord> = {},
): RevocationReportRowRecord {
  return {
    serial_number: "CHR/2026-27/00001",
    certificate_type: "character_certificate",
    holder_name: "Ayesha Khan",
    issued_on: "2026-12-10",
    revoked_on: "2026-12-12",
    revoked_by: "Sana Malik",
    reason: "Printed with the wrong class.",
    ...overrides,
  };
}

export interface CertificateReportCall {
  kind: string;
  params: Record<string, string>;
}

export interface CertificateReportsOptions {
  permissions: PermissionKey[];
  /** Each kind's rows, returned as seeded: the stub does not filter them. */
  rows?: { issuance?: IssuanceReportRowRecord[]; revocations?: RevocationReportRowRecord[] };
}

/** What the reports stub was asked, and the jobs its exports started. */
export class CertificateReportsState {
  readonly runs: CertificateReportCall[] = [];
  readonly exports: CertificateReportCall[] = [];
  readonly downloads: string[] = [];
  readonly jobs: Record<string, JobStub[]> = {};

  constructor(readonly options: CertificateReportsOptions) {}

  jobsOptions(): JobsOptions {
    return { jobs: this.jobs };
  }

  /** Why the caller can't have this report: an unknown kind, or no key for it. */
  refusal(kind: string): MockResponse | undefined {
    const key = KEYS[kind];
    if (!key) return fail(404, "Not found.");
    return this.options.permissions.includes(key) ? undefined : fail(403, PERMISSION_DENIED);
  }
}

function rangeRefusal(kind: string, params: Record<string, string>): MockResponse | undefined {
  if (kind === "pending-ageing") return undefined;
  const { start_date: start, end_date: end } = params;
  if (!start) return fieldError("start_date", REQUIRED);
  if (!end) return fieldError("end_date", REQUIRED);
  return end < start ? fieldError("end_date", REPORT_RANGE_BACKWARDS) : undefined;
}

/**
 * `GET /certificate-reports/{kind}` (rows inline), `POST …:export` (a 202 and a job) and
 * `GET …/exports/{job}:download`, each behind the report's own key. It does not filter rows or
 * decide the inline limit: those are the backend's (`apps/certificates_documents/reports/tests`).
 */
export function certificateReportsModule(state: CertificateReportsState): MockModule {
  return (api) => {
    api.get("/certificate-reports/:kind", (request) => {
      const kind = request.params["kind"] ?? "";
      const params = Object.fromEntries(request.searchParams);
      const refused = state.refusal(kind) ?? rangeRefusal(kind, params);
      if (refused) return refused;
      state.runs.push({ kind, params });
      const rows = state.options.rows?.[kind as "issuance" | "revocations"] ?? [];
      return ok(rows, { meta: { row_count: rows.length } });
    });

    api.post("/certificate-reports/:kindAction", (request) => {
      const { id: kind, action } = colonAction(request.params["kindAction"]);
      const params = (request.json() as Record<string, string> | null) ?? {};
      const refused = state.refusal(kind) ?? rangeRefusal(kind, params);
      if (action !== "export") return fail(404, "Not found.");
      if (refused) return refused;
      state.exports.push({ kind, params });
      const jobId = uuid();
      state.jobs[jobId] = [
        { status: "running", progress: 40 },
        { status: "succeeded", progress: 100, result: { result_file_id: uuid() } },
      ];
      return ok({ job_id: jobId, status: "queued" }, { status: 202 });
    });

    api.get("/certificate-reports/:kind/exports/:jobAction", (request) => {
      const kind = request.params["kind"] ?? "";
      const refused = state.refusal(kind);
      if (refused) return refused;
      const { id: jobId, action } = colonAction(request.params["jobAction"]);
      if (action !== "download" || !state.jobs[jobId]) {
        return fail(404, "This report has no file to download.");
      }
      state.downloads.push(kind);
      return ok({ download_url: `${REPORT_EXPORT_GLOB.slice(0, -2)}${jobId}` });
    });
  };
}

/** Storage's answer to a signed link: a file to save under `filename`. */
export async function serveExportFile(page: Page, filename: string): Promise<void> {
  await page.route(REPORT_EXPORT_GLOB, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/octet-stream",
      headers: { "content-disposition": `attachment; filename="${filename}"` },
      body: "file",
    }),
  );
}
