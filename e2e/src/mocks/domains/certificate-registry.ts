import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule, MockRequest } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction } from "./attendance-mock-utils";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import { refuseCertificate, type CertificateDocumentRecord } from "./certificate-documents";
import type { JobsOptions, JobStub } from "./jobs";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type IssuedCertificateRecord = Mutable<ApiSchemas["IssuedCertificate"]>;
type BulkOutcome = ApiSchemas["DocumentBulkOutcome"];

/** The refusals of `registry/services.py` and `documents/rules.py`, word for word. */
export const REGISTRY_MESSAGES = {
  notApproved: "Only an approved document can be issued.",
  noPdf: "This certificate has no PDF yet.",
  hasPdf: "This certificate already has its PDF, which is never replaced.",
  isDuplicate: "This is a duplicate. Issue another one from the original certificate.",
  revokedDuplicate: "A revoked certificate cannot be duplicated.",
  noReason: "Give a reason for revoking this certificate.",
  alreadyRevoked: "This certificate is already revoked.",
} as const;

const VIEW: PermissionKey = "certificates.document.view";
const ISSUE: PermissionKey = "certificates.certificate.issue";
const REVOKE: PermissionKey = "certificates.certificate.revoke";

/** On the platform's app host, with a code of 43 characters, as the server makes it. */
function verificationUrl(id: string): string {
  const hex = id.replaceAll("-", "");
  return `https://app.schoolhub.test/verify?code=${`${hex}${hex}`.slice(0, 43)}`;
}

/** A student's original character certificate, its PDF stored. */
export function buildIssuedCertificate(
  overrides: Partial<IssuedCertificateRecord> = {},
): IssuedCertificateRecord {
  const id = overrides.id ?? uuid();
  return {
    id,
    document_id: uuid(),
    certificate_type: "character_certificate",
    template_code: "character",
    student_id: uuid(),
    staff_id: null,
    holder_name: "Ayesha Khan",
    academic_session_id: null,
    academic_session_name: null,
    one_per_session: false,
    serial_number: "CHR/2026-27/00001",
    verification_url: verificationUrl(id),
    issued_at: "2026-12-10T08:00:00Z",
    approved_by_id: null,
    approved_by_name: null,
    auto_approved: true,
    expires_at: null,
    is_duplicate: false,
    original_certificate_id: null,
    status: "issued",
    revoked_at: null,
    has_pdf: true,
    ...overrides,
  };
}

/** The issued certificates one test's server holds, and the jobs that make their PDFs. A job runs
 * until the spec ends it with `finishRenders` or `failRenders`. */
export class CertificateRegistryStore {
  readonly certificates: IssuedCertificateRecord[];
  readonly jobs: Record<string, JobStub[]> = {};
  /** The `Idempotency-Key` of each issue request, repeats included. */
  readonly issueKeys: (string | undefined)[] = [];
  readonly revokeKeys: (string | undefined)[] = [];
  private readonly rendering = new Map<string, IssuedCertificateRecord[]>();
  private readonly answers = new Map<string, MockResponse>();

  constructor(
    readonly user: AuthenticatedUser,
    certificates: IssuedCertificateRecord[] = [],
  ) {
    this.certificates = certificates;
  }

  jobsOptions(): JobsOptions {
    return { jobs: this.jobs };
  }

  holds(key: PermissionKey): boolean {
    return this.user.permissions.includes(key);
  }

  find(id: string): IssuedCertificateRecord | undefined {
    return this.certificates.find((certificate) => certificate.id === id);
  }

  startRender(certificates: IssuedCertificateRecord[]): string {
    const jobId = uuid();
    this.jobs[jobId] = [{ status: "running", progress: 40 }];
    this.rendering.set(jobId, certificates);
    return jobId;
  }

  finishRenders(): void {
    this.endRenders((certificates) => {
      for (const certificate of certificates) certificate.has_pdf = true;
      return { rendered: certificates.length, failed: 0, failures: [], remaining: [] };
    });
  }

  /** The job itself still succeeds: its result names the PDFs it could not make. */
  failRenders(): void {
    this.endRenders((certificates) => ({
      rendered: 0,
      failed: certificates.length,
      failures: certificates.map(({ id, serial_number }) => ({
        certificate_id: id,
        serial_number,
        reason: "render_failed",
      })),
      remaining: [],
    }));
  }

  private endRenders(resultOf: (rows: IssuedCertificateRecord[]) => Record<string, unknown>) {
    for (const [jobId, certificates] of this.rendering) {
      this.jobs[jobId] = [{ status: "succeeded", progress: 100, result: resultOf(certificates) }];
    }
    this.rendering.clear();
  }

  /** `POST /generated-documents/{id}:issue`. */
  issue(document: CertificateDocumentRecord, request: MockRequest): MockResponse {
    if (!this.holds(ISSUE)) return fail(403, PERMISSION_DENIED);
    this.issueKeys.push(request.headers["idempotency-key"]);
    return this.replayOrRun(request, () => {
      if (document.status !== "approved")
        return refuseCertificate("status", REGISTRY_MESSAGES.notApproved);
      const body = request.json() as { expires_at?: string } | null;
      return this.accepted(
        this.add(document, body?.expires_at),
        "Certificate issued. Its PDF is being made.",
      );
    });
  }

  /** `POST /generated-documents:bulk-issue`: every id has its own outcome, in the order sent. */
  bulkIssue(
    targets: { id: string; document: CertificateDocumentRecord | undefined }[],
    request: MockRequest,
  ): MockResponse {
    if (!this.holds(ISSUE)) return fail(403, PERMISSION_DENIED);
    this.issueKeys.push(request.headers["idempotency-key"]);
    return this.replayOrRun(request, () => {
      const issued: IssuedCertificateRecord[] = [];
      const results = targets.map(({ id, document }): BulkOutcome => {
        if (!document) return { id, outcome: "not_found", code: null, message: null };
        if (document.status !== "approved") {
          const message = REGISTRY_MESSAGES.notApproved;
          return { id, outcome: "refused", code: "domain_rule_violation", message };
        }
        issued.push(this.add(document));
        return { id, outcome: "issued", code: null, message: null };
      });
      const jobId = issued.length > 0 ? this.startRender(issued) : null;
      return ok({ results, render_job_id: jobId });
    });
  }

  duplicate(original: IssuedCertificateRecord, request: MockRequest): MockResponse {
    return this.replayOrRun(request, () => {
      if (original.is_duplicate) {
        return refuseCertificate("original_certificate_id", REGISTRY_MESSAGES.isDuplicate);
      }
      if (original.status === "revoked") {
        return refuseCertificate("status", REGISTRY_MESSAGES.revokedDuplicate);
      }
      const copy = buildIssuedCertificate({
        ...original,
        ...this.fresh(),
        is_duplicate: true,
        original_certificate_id: original.id,
      });
      this.certificates.push(copy);
      return this.accepted(copy, "Duplicate issued. Its PDF is being made.");
    });
  }

  revoke(certificate: IssuedCertificateRecord, request: MockRequest): MockResponse {
    this.revokeKeys.push(request.headers["idempotency-key"]);
    return this.replayOrRun(request, () => {
      const body = request.json() as { reason?: string } | null;
      return this.markRevoked(certificate, body?.reason ?? "");
    });
  }

  private markRevoked(certificate: IssuedCertificateRecord, reason: string): MockResponse {
    if (!reason.trim()) return refuseCertificate("reason", REGISTRY_MESSAGES.noReason);
    if (certificate.status === "revoked")
      return refuseCertificate("status", REGISTRY_MESSAGES.alreadyRevoked);
    for (const row of this.certificates) {
      if (row === certificate || row.original_certificate_id === certificate.id) {
        row.status = "revoked";
        row.revoked_at = "2026-12-12T08:00:00Z";
      }
    }
    return ok(certificate, { meta: { message: "Certificate revoked." } });
  }

  accepted(certificate: IssuedCertificateRecord, message: string): MockResponse {
    const jobId = this.startRender([certificate]);
    return ok(
      { job_id: jobId, status: "queued", certificate: { ...certificate } },
      { status: 202, meta: { message } },
    );
  }

  private add(document: CertificateDocumentRecord, expiresAt?: string): IssuedCertificateRecord {
    const certificate = buildIssuedCertificate({
      ...this.fresh(),
      document_id: document.id,
      certificate_type: document.category,
      template_code: document.template_code,
      student_id: document.student_id,
      staff_id: document.staff_id,
      holder_name: document.subject_name,
      expires_at: expiresAt ?? null,
    });
    document.status = "issued";
    this.certificates.push(certificate);
    return certificate;
  }

  /** A new certificate's own id, code and number, issued now, with no PDF yet. */
  private fresh() {
    const id = uuid();
    return {
      id,
      verification_url: verificationUrl(id),
      serial_number: `CHR/2026-27/${String(this.certificates.length + 1).padStart(5, "0")}`,
      issued_at: new Date().toISOString(),
      has_pdf: false,
    };
  }

  /** `core.idempotency`: a key's first answer is given again, unless it was a refusal. */
  private replayOrRun(request: MockRequest, run: () => MockResponse): MockResponse {
    const key = request.headers["idempotency-key"];
    const known = key === undefined ? undefined : this.answers.get(`${request.path} ${key}`);
    if (known) return known;
    const answer = run();
    if (key !== undefined && answer.status < 300) {
      this.answers.set(`${request.path} ${key}`, answer);
    }
    return answer;
  }
}

/** The filters of `IssuedCertificateFilterSet` that the screens send. */
function matching(certificates: IssuedCertificateRecord[], params: URLSearchParams) {
  const search = params.get("search")?.toLowerCase();
  const equal = (
    ["status", "certificate_type", "academic_session_id", "student_id", "staff_id"] as const
  ).filter((key) => params.has(key));
  const rows = certificates.filter(
    (row) =>
      equal.every((key) => row[key] === params.get(key)) &&
      (!search || `${row.serial_number} ${row.holder_name}`.toLowerCase().includes(search)),
  );
  return ordered(rows, params.get("ordering") ?? "-issued_at");
}

/** `/issued-certificates`: the list, one certificate, `:download`, `:render`, `:issue-duplicate`
 * and `:revoke`, each behind its key. Issuing is the documents stub's, given this store. */
export function certificateRegistryModule(store: CertificateRegistryStore): MockModule {
  const denied = () => fail(403, PERMISSION_DENIED);

  return (api) => {
    api.get("/issued-certificates", (request) =>
      store.holds(VIEW)
        ? pageOf(matching(store.certificates, request.searchParams), request.searchParams)
        : denied(),
    );

    api.get("/issued-certificates/:id", (request) => {
      if (!store.holds(VIEW)) return denied();
      const { id, action } = colonAction(request.params["id"]);
      const certificate = store.find(id);
      if (!certificate) return fail(404, "Not found.");
      if (action === undefined) return ok(certificate);
      if (!certificate.has_pdf) return fail(404, REGISTRY_MESSAGES.noPdf);
      return ok({ download_url: `${REPORT_EXPORT_GLOB.slice(0, -2)}${id}.pdf` });
    });

    api.post("/issued-certificates/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      if (!store.holds(action === "revoke" ? REVOKE : ISSUE)) return denied();
      const certificate = store.find(id);
      if (!certificate) return fail(404, "Not found.");
      switch (action) {
        case "render":
          return certificate.has_pdf
            ? refuseCertificate("file_id", REGISTRY_MESSAGES.hasPdf)
            : store.accepted(certificate, "The PDF is being made.");
        case "issue-duplicate":
          return store.duplicate(certificate, request);
        case "revoke":
          return store.revoke(certificate, request);
        default:
          return harnessError(`No mock for issued certificate :${action ?? ""}`);
      }
    });
  };
}
