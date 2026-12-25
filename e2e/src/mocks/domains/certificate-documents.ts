import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import type { CertificateRegistryStore } from "./certificate-registry";
import type { CertificateTemplateRecord } from "./certificates";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type CertificateDocumentRecord = Mutable<ApiSchemas["GeneratedDocument"]>;
export type CertificateStepRecord = ApiSchemas["CertificateApproval"];
type BulkOutcome = ApiSchemas["CertificateBulkApproveResult"]["results"][number];

/** What the document actions send. */
interface ActionBody {
  level?: number;
  note?: string;
  reason?: string;
  assignee_user_id?: string;
  items?: ApiSchemas["DocumentBulkApproveItem"][];
  ids?: string[];
}

/** The refusals of `documents/services.py`, `approvals/services.py` and `approvals/eligibility.py`,
 * word for word. */
export const CERTIFICATE_MESSAGES = {
  notPending: "This document is not waiting for approval.",
  movedOn: "This document changed since you opened it. Load it again.",
  subjectNeeded: "Choose the person this document is about.",
  preparedIt: "Someone who prepared this document cannot decide it.",
  alreadyDecided: "One person cannot decide two steps of a document.",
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
    is_closed: false,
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
    merge_data: { "student.full_name": "Ayesha Khan" },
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
  /** Where `:issue` and `:bulk-issue` put the certificates. */
  registry?: CertificateRegistryStore;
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

  /** Why the viewer may not decide the current step, checked in the server's order. */
  decisionRefusal(document: CertificateDocumentRecord): string | undefined {
    const { id: viewerId } = this.options.user;
    const step = this.currentStep(document);
    if (!step) return CERTIFICATE_MESSAGES.notPending;
    if (document.preparer_ids.includes(viewerId)) return CERTIFICATE_MESSAGES.preparedIt;
    if (
      document.approvals.some(({ id, approver_id }) => id !== step.id && approver_id === viewerId)
    ) {
      return CERTIFICATE_MESSAGES.alreadyDecided;
    }
    if (step.assignee_user_id !== null && step.assignee_user_id !== viewerId) {
      return CERTIFICATE_MESSAGES.assignedElsewhere;
    }
    return undefined;
  }

  isWaitingForViewer(document: CertificateDocumentRecord): boolean {
    return this.decisionRefusal(document) === undefined;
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
      document.approvals = document.approvals.map((step) =>
        step.decision === "pending"
          ? {
              ...step,
              decision: "skipped",
              decided_at: "2026-12-12T08:00:00Z",
              note: "Closed: the document was rejected.",
              is_closed: true,
            }
          : step,
      );
    } else if (!this.currentStep(document)) {
      document.status = "approved";
      document.approved_at = "2026-12-12T08:00:00Z";
    }
  }
}

export function refuseCertificate(field: string, message: string): MockResponse {
  return fail(422, message, {
    code: "domain_rule_violation",
    details: [{ field, issue: message }],
  });
}

/** The 422 naming every required field the office left blank, or `undefined` when there is none. */
function refuseBlanks(
  template: CertificateTemplateRecord,
  { purpose, manual }: Pick<ApiSchemas["GeneratedDocumentCreate"], "purpose" | "manual">,
): MockResponse | undefined {
  const typed: Record<string, string | undefined> = { ...manual, "document.purpose": purpose };
  const details = (template.merge_fields ?? [])
    .filter(({ key, required }) => required && (key.startsWith("manual.") || key in typed))
    .filter(({ key }) => !typed[key]?.trim())
    .map(({ key, label }) => ({
      field: key === "document.purpose" ? "purpose" : key,
      issue: `${label} has no value.`,
    }));
  if (details.length === 0) return undefined;
  return fail(422, details[0]?.issue ?? "", { code: "domain_rule_violation", details });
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
  const subjectType = params.get("subject_type");
  const requestedInPortal = params.get("requested_in_portal");
  const search = params.get("search")?.toLowerCase();
  const rows = documents.filter(
    (document) =>
      (!status || document.status === status) &&
      (!category || document.category === category) &&
      (!subjectType || document.subject_type === subjectType) &&
      (!requestedInPortal || String(document.requested_in_portal) === requestedInPortal) &&
      (!search || document.subject_name.toLowerCase().includes(search)),
  );
  return ordered(rows, params.get("ordering") ?? "-created_at");
}

/**
 * Prepared documents and the approval queue: `/generated-documents` with `:preview`, `:approve`,
 * `:reject`, `:reassign`, `:issue`, `eligible-approvers` and the three bulk actions, and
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
    if (!step) return refuseCertificate("status", CERTIFICATE_MESSAGES.notPending);
    if (body.level === undefined) return fieldError("level", REQUIRED);
    if (body.level !== step.level) {
      return fail(409, CERTIFICATE_MESSAGES.movedOn, { code: "conflict" });
    }
    if (action === "reassign") {
      const assignee = options.eligibleApprovers?.find(
        (person) => person.id === body.assignee_user_id,
      );
      if (!assignee)
        return refuseCertificate("assignee_user_id", "This person cannot approve certificates.");
      if (document.preparer_ids.includes(options.user.id)) {
        return refuseCertificate("assignee_user_id", CERTIFICATE_MESSAGES.preparerChooses);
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
    const refusal = store.decisionRefusal(document);
    if (refusal) return refuseCertificate("status", refusal);
    if (action === "reject" && !body.reason) return fieldError("reason", REQUIRED);
    store.decide(document, action === "approve", body.note ?? body.reason ?? "");
    return ok(document);
  }

  function approveOne(id: string, level: number, note: string): BulkOutcome {
    const document = visible(id);
    if (!document) return { id, outcome: "not_found", code: null, message: null };
    const step = store.currentStep(document);
    if (step && step.level !== level) {
      return { id, outcome: "refused", code: "conflict", message: CERTIFICATE_MESSAGES.movedOn };
    }
    const refusal = store.decisionRefusal(document);
    if (refusal) {
      return { id, outcome: "refused", code: "domain_rule_violation", message: refusal };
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
      if (!template) return fieldError("document_template_id", REQUIRED);
      if (!body?.student_id)
        return refuseCertificate("student_id", CERTIFICATE_MESSAGES.subjectNeeded);
      const student = options.students?.find((row) => row.id === body.student_id);
      if (!student) return fail(404, "Not found.");
      const blanks = refuseBlanks(template, body);
      if (blanks) return blanks;
      const name = `${student.first_name} ${student.last_name}`;
      const document = buildCertificateDocument({
        document_template_id: template.id,
        template_name: template.name,
        student_id: student.id,
        subject_name: name,
        purpose: body.purpose ?? "",
        merge_data: { "student.full_name": name, ...body.manual },
        preparer_ids: [options.user.id],
      });
      store.documents.push(document);
      return ok(document, { status: 201 });
    });

    api.post("/generated-documents/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      const document = visible(id);
      if (!document) return fail(404, "Not found.");
      if (action === "issue") {
        if (!options.registry) return harnessError("Give the store a registry to issue into");
        return options.registry.issue(document, request);
      }
      return act(document, action, (request.json() as ActionBody | null) ?? {});
    });

    api.post("/generated-documents:bulk-approve", (request) => {
      const { items = [], note = "" } = (request.json() as ActionBody | null) ?? {};
      // Each document once, at the first step sent for it, as the server does.
      const first = items.filter(
        (item, index) => items.findIndex(({ id }) => id === item.id) === index,
      );
      return ok({ results: first.map(({ id, level }) => approveOne(id, level, note)) });
    });

    api.post("/generated-documents:bulk-issue", (request) => {
      if (!options.registry) return harnessError("Give the store a registry to issue into");
      const { ids = [] } = (request.json() as ActionBody | null) ?? {};
      return options.registry.bulkIssue(
        ids.map((id) => ({ id, document: visible(id) })),
        request,
      );
    });

    api.post("/generated-documents:bulk-generate", () =>
      options.bulkJobId
        ? ok({ job_id: options.bulkJobId, status: "queued" }, { status: 202 })
        : harnessError("Give the store a bulkJobId to start a bulk preparation"),
    );
  };
}
