import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import type { CertificateTemplateRecord } from "./certificates";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type CertificateDocumentRecord = Mutable<ApiSchemas["GeneratedDocument"]>;
export type CertificateStepRecord = ApiSchemas["CertificateApproval"];
type BulkOutcome = ApiSchemas["CertificateBulkApproveResult"]["results"][number];

/** What the document actions send. */
interface ActionBody {
  note?: string;
  reason?: string;
  assignee_user_id?: string;
  ids?: string[];
}

/** The refusals of `approvals/services.py` and `approvals/eligibility.py`, word for word. */
export const CERTIFICATE_MESSAGES = {
  notPending: "This document is not waiting for approval.",
  assignedElsewhere: "This step is assigned to someone else.",
  preparerChooses:
    "You prepared this document, so you can reassign it only when nobody else can decide this step.",
} as const;

/** The first step of a chain, open to any approver. */
export function buildCertificateStep(
  overrides: Partial<CertificateStepRecord> = {},
): CertificateStepRecord {
  return {
    id: uuid(),
    level: 1,
    step_kind: "any",
    assignee_role_id: null,
    assignee_user_id: null,
    assignee_name: null,
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: "",
    ...overrides,
  };
}

/** An office draft of a student's character certificate, nothing missing. */
export function buildCertificateDocument(
  overrides: Partial<CertificateDocumentRecord> = {},
): CertificateDocumentRecord {
  return {
    id: uuid(),
    document_template_id: uuid(),
    template_name: "Good character",
    template_code: "character",
    category: "character_certificate",
    subject_type: "student",
    student_id: uuid(),
    staff_id: null,
    subject_name: "Ayesha Khan",
    purpose: "",
    status: "draft",
    requested_in_portal: false,
    missing_fields: [],
    rejection_reason: "",
    cancel_reason: "",
    approved_by: null,
    approved_at: null,
    merge_data: { "student.name": "Ayesha Khan" },
    preparer_ids: [],
    approvals: [],
    created_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-10T08:00:00Z",
    ...overrides,
  };
}

export interface CertificateDocumentsOptions {
  /** Who is signed in: the queue, and what a refusal may say, depend on them. */
  user: AuthenticatedUser;
  documents?: CertificateDocumentRecord[];
  /** What `POST /generated-documents` prepares from, and the students it can name. */
  templates?: CertificateTemplateRecord[];
  students?: { id: string; first_name: string; last_name: string }[];
  eligibleApprovers?: ApiSchemas["EligibleApprover"][];
  /** The job a bulk preparation starts; `jobsModule` serves it. */
  bulkJobId?: string;
}

/** The prepared documents one test's server holds, as the signed-in user meets them. */
export class CertificateDocumentsStore {
  readonly documents: CertificateDocumentRecord[];

  constructor(readonly options: CertificateDocumentsOptions) {
    this.documents = options.documents ?? [];
  }

  find(id: string | undefined): CertificateDocumentRecord | undefined {
    return this.documents.find((document) => document.id === id);
  }

  currentStep(document: CertificateDocumentRecord): CertificateStepRecord | undefined {
    if (document.status !== "pending_approval") return undefined;
    return document.approvals.find((step) => step.decision === "pending");
  }

  isWaitingForViewer(document: CertificateDocumentRecord): boolean {
    const step = this.currentStep(document);
    if (!step) return false;
    return step.assignee_user_id === null || step.assignee_user_id === this.options.user.id;
  }

  /** Whether the viewer may read `document` at all: any with the view key, else only the queue's. */
  isVisible(document: CertificateDocumentRecord): boolean {
    const { permissions } = this.options.user;
    return permissions.includes("certificates.document.view") || this.isWaitingForViewer(document);
  }

  updateStep(document: CertificateDocumentRecord, change: Partial<CertificateStepRecord>): void {
    const current = this.currentStep(document);
    document.approvals = document.approvals.map((step) =>
      step.id === current?.id ? { ...step, ...change } : step,
    );
  }

  decide(document: CertificateDocumentRecord, approve: boolean, note: string): void {
    this.updateStep(document, {
      decision: approve ? "approved" : "rejected",
      approver_id: this.options.user.id,
      approver_name: this.options.user.full_name,
      decided_at: "2026-12-12T08:00:00Z",
      note,
    });
    if (!approve) {
      document.status = "rejected";
      document.rejection_reason = note;
    } else if (!this.currentStep(document)) {
      document.status = "approved";
      document.approved_at = "2026-12-12T08:00:00Z";
    }
  }
}

function refuse(field: string, message: string): MockResponse {
  return fail(422, message, {
    code: "domain_rule_violation",
    details: [{ field, issue: message }],
  });
}

/** A document as a list sends it: without its printed values, preparers and steps. */
function toRow({
  merge_data: _mergeData,
  preparer_ids: _preparerIds,
  approvals: _approvals,
  ...row
}: CertificateDocumentRecord) {
  return row;
}

const pdf = (): MockResponse => ({
  status: 200,
  body: "%PDF-1.4 e2e certificate document",
  headers: { "content-type": "application/pdf" },
});

/** The filters both lists share (`GeneratedDocumentFilterSet`). */
function matching(documents: CertificateDocumentRecord[], params: URLSearchParams) {
  const status = params.get("status");
  const category = params.get("category");
  const search = params.get("search")?.toLowerCase();
  const rows = documents.filter(
    (document) =>
      (!status || document.status === status) &&
      (!category || document.category === category) &&
      (!search || document.subject_name.toLowerCase().includes(search)),
  );
  return ordered(rows, params.get("ordering") ?? "-created_at");
}

/**
 * Prepared documents and the approval queue: `/generated-documents` with `:preview`, `:approve`,
 * `:reject`, `:reassign`, `eligible-approvers` and the two bulk actions, and
 * `/certificate-approvals`, which lists only what waits for the signed-in user. Whether the server
 * agrees is the Django suite's job (`apps/certificates_documents/`).
 */
export function certificateDocumentsModule(store: CertificateDocumentsStore): MockModule {
  const { options } = store;
  const visible = (id: string) => {
    const document = store.find(id);
    return document && store.isVisible(document) ? document : undefined;
  };

  function act(document: CertificateDocumentRecord, action: string | undefined, body: ActionBody) {
    const step = store.currentStep(document);
    if (!step) return refuse("status", CERTIFICATE_MESSAGES.notPending);
    if (action === "reassign") {
      const assignee = options.eligibleApprovers?.find(
        (person) => person.id === body.assignee_user_id,
      );
      if (!assignee) return refuse("assignee_user_id", "This person cannot approve certificates.");
      if (document.preparer_ids.includes(options.user.id)) {
        return refuse("assignee_user_id", CERTIFICATE_MESSAGES.preparerChooses);
      }
      store.updateStep(document, {
        assignee_user_id: assignee.id,
        assignee_name: assignee.name,
        note: body.reason ?? "",
      });
      return ok(document);
    }
    if (action !== "approve" && action !== "reject") {
      return harnessError(`No mock for generated document :${action ?? ""}`);
    }
    if (!store.isWaitingForViewer(document)) {
      return refuse("status", CERTIFICATE_MESSAGES.assignedElsewhere);
    }
    if (action === "reject" && !body.reason) return fieldError("reason", REQUIRED);
    store.decide(document, action === "approve", body.note ?? body.reason ?? "");
    return ok(document);
  }

  function approveOne(id: string, note: string): BulkOutcome {
    const document = visible(id);
    if (!document) return { id, outcome: "not_found", code: null, message: null };
    if (!store.isWaitingForViewer(document)) {
      return {
        id,
        outcome: "refused",
        code: "domain_rule_violation",
        message: CERTIFICATE_MESSAGES.assignedElsewhere,
      };
    }
    store.decide(document, true, note);
    const outcome = document.status === "approved" ? "approved" : "pending_approval";
    return { id, outcome, code: null, message: null };
  }

  return (api) => {
    api.get("/certificate-approvals", (request) => {
      const waiting = store.documents.filter((document) => store.isWaitingForViewer(document));
      const rows = matching(waiting, request.searchParams).map((document) => ({
        ...toRow(document),
        current_level: store.currentStep(document)?.level ?? null,
        level_count: document.approvals.length,
      }));
      return pageOf(rows, request.searchParams);
    });

    api.get("/certificate-approvals/:id", (request) => {
      const { id, action } = colonAction(request.params["id"]);
      const document = store.find(id);
      if (!document || !store.isWaitingForViewer(document)) return fail(404, "Not found.");
      return action === "preview" ? pdf() : ok(document);
    });

    api.get("/generated-documents", (request) =>
      pageOf(matching(store.documents, request.searchParams).map(toRow), request.searchParams),
    );

    api.get("/generated-documents/:id", (request) => {
      const { id, action } = colonAction(request.params["id"]);
      const document = visible(id);
      if (!document) return fail(404, "Not found.");
      return action === "preview" ? pdf() : ok(document);
    });

    api.get("/generated-documents/:id/eligible-approvers", (request) => {
      const document = store.find(request.params["id"]);
      if (!document) return fail(404, "Not found.");
      return ok(store.currentStep(document) ? (options.eligibleApprovers ?? []) : []);
    });

    api.post("/generated-documents", (request) => {
      const body = (request.json() as ApiSchemas["GeneratedDocumentCreate"] | null) ?? undefined;
      const template = options.templates?.find((row) => row.id === body?.document_template_id);
      const student = options.students?.find((row) => row.id === body?.student_id);
      if (!template) return fieldError("document_template_id", REQUIRED);
      if (!student) return refuse("student_id", "Choose a student.");
      const name = `${student.first_name} ${student.last_name}`;
      const document = buildCertificateDocument({
        document_template_id: template.id,
        template_name: template.name,
        student_id: student.id,
        subject_name: name,
        purpose: body?.purpose ?? "",
        merge_data: { "student.name": name, ...body?.manual },
        preparer_ids: [options.user.id],
      });
      store.documents.push(document);
      return ok(document, { status: 201 });
    });

    api.post("/generated-documents/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      const document = visible(id);
      if (!document) return fail(404, "Not found.");
      return act(document, action, (request.json() as ActionBody | null) ?? {});
    });

    api.post("/generated-documents:bulk-approve", (request) => {
      const { ids = [], note = "" } = (request.json() as ActionBody | null) ?? {};
      return ok({ results: ids.map((id) => approveOne(id, note)) });
    });

    api.post("/generated-documents:bulk-generate", () =>
      options.bulkJobId
        ? ok({ job_id: options.bulkJobId, status: "queued" }, { status: 202 })
        : harnessError("Give the store a bulkJobId to start a bulk preparation"),
    );
  };
}
