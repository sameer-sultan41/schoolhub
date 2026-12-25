import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, harnessError, ok } from "../envelope";
import { pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type CertificateTemplateRecord = Mutable<ApiSchemas["DocumentTemplate"]>;
export type CertificateSettingsRecord = ApiSchemas["CertificateSettings"];
export type CertificateDraftRecord = ApiSchemas["TemplateDraft"];

const STUDENT_NAME = {
  key: "student.full_name",
  label: "Student name",
  source: "record",
  required: true,
  requester_may_fill: false,
} as const;

/** `GET /certificate-merge-fields`: every record field a template may print. */
const MERGE_FIELDS: ApiSchemas["CertificateMergeField"][] = [
  {
    key: "student.full_name",
    label: "Student name",
    subject_type: "student",
    sample: "Ayesha Khan",
  },
  { key: "tenant.name", label: "School name", subject_type: null, sample: "City School" },
];

const PDF_PREVIEW = "%PDF-1.4 e2e certificate preview";

/** A draft character certificate for a student, on the school's default chain. */
export function buildCertificateTemplate(
  overrides: Partial<CertificateTemplateRecord> = {},
): CertificateTemplateRecord {
  return {
    id: uuid(),
    name: "Good character",
    code: "character",
    category: "character_certificate",
    subject_type: "student",
    body_html: "<p>{{student.full_name}} is of good character.</p>",
    merge_fields: [STUDENT_NAME],
    paper_size: "A4",
    orientation: "portrait",
    header_config: {
      show_logo: true,
      show_school_name: true,
      title: "",
      subtitle: "",
      align: "center",
    },
    signatory_config: [],
    locale: "",
    version: 1,
    status: "draft",
    requires_approval: true,
    approval_chain: null,
    one_per_session: false,
    requestable_in_portal: false,
    serial_format: "",
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-02T08:00:00Z",
    ...overrides,
  };
}

/** Wording as `:draft-with-ai` answers it. */
export function buildCertificateDraft(
  overrides: Partial<CertificateDraftRecord> = {},
): CertificateDraftRecord {
  return {
    body_html: "<p>We found {{student.full_name}} honest and polite.</p>",
    merge_fields: [STUDENT_NAME],
    model: "claude-test",
    prompt_version: "1",
    ai_request_id: uuid(),
    ai_generated: true,
    ...overrides,
  };
}

export interface CertificatesOptions {
  templates?: CertificateTemplateRecord[];
  settings?: CertificateSettingsRecord;
  roles?: ApiSchemas["ApproverRole"][];
  draft?: CertificateDraftRecord;
}

/** The templates and settings one test's server holds. */
export class CertificatesStore {
  readonly templates: CertificateTemplateRecord[];
  settings: CertificateSettingsRecord;
  readonly roles: ApiSchemas["ApproverRole"][];
  readonly draft: CertificateDraftRecord;

  constructor(options: CertificatesOptions = {}) {
    this.templates = options.templates ?? [];
    this.settings = options.settings ?? {
      default_approval_chain: [{ kind: "any" }],
      tc_requires_clear_dues: true,
    };
    this.roles = options.roles ?? [];
    this.draft = options.draft ?? buildCertificateDraft();
  }

  /** `:activate` as the service applies it: the active version of the same code and language is
   * superseded. */
  activate(template: CertificateTemplateRecord): void {
    for (const other of this.templates) {
      const sameTemplate = other.code === template.code && other.locale === template.locale;
      if (sameTemplate && other.status === "active") other.status = "superseded";
    }
    template.status = "active";
  }
}

/**
 * Certificate templates and settings: `/document-templates` (page-numbered, filtered by `status`
 * and `code`) with a draft's PATCH, `:activate`, `:preview` and `:draft-with-ai`, the editor's
 * reference data, and `GET/PATCH /certificate-settings`. Whether the server agrees is the Django
 * suite's job (`apps/certificates_documents/`).
 */
export function certificatesModule(store: CertificatesStore): MockModule {
  const find = (id: string | undefined) => store.templates.find((row) => row.id === id);

  return (api) => {
    api.get("/certificate-merge-fields", () => ok(MERGE_FIELDS));
    api.get("/document-template-starters", () => ok([]));

    api.get("/document-templates", (request) => {
      const status = request.searchParams.get("status");
      const code = request.searchParams.get("code");
      const rows = store.templates.filter(
        (row) => (!status || row.status === status) && (!code || row.code === code),
      );
      return pageOf(rows, request.searchParams);
    });

    api.get("/document-templates/:id", (request) => {
      const template = find(request.params["id"]);
      return template ? ok(template) : fail(404, "Not found.");
    });

    api.patch("/document-templates/:id", (request) => {
      const template = find(request.params["id"]);
      if (!template) return fail(404, "Not found.");
      Object.assign(template, request.json());
      return ok(template);
    });

    api.post("/document-templates/:action", (request) => {
      const { id, action } = colonAction(request.params["action"]);
      const template = find(id);
      if (!template) return fail(404, "Not found.");
      if (action === "activate") {
        store.activate(template);
        return ok(template);
      }
      if (action === "preview") {
        return { status: 200, body: PDF_PREVIEW, headers: { "content-type": "application/pdf" } };
      }
      return harnessError(`No mock for document template :${action ?? ""}`);
    });

    api.post("/document-templates:draft-with-ai", (request) => {
      const body = (request.json() as Record<string, unknown> | null) ?? {};
      return body["instructions"] ? ok(store.draft) : fieldError("instructions", REQUIRED);
    });

    // After `/:id`, which would otherwise answer it: the later route wins.
    api.get("/document-templates/approver-roles", (request) =>
      pageOf(store.roles, request.searchParams),
    );

    api.get("/certificate-settings", () => ok(store.settings));

    api.patch("/certificate-settings", (request) => {
      const body = (request.json() as Partial<CertificateSettingsRecord> | null) ?? {};
      store.settings = { ...store.settings, ...body };
      return ok(store.settings);
    });
  };
}
