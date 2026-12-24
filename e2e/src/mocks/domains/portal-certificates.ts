import type { ApiSchemas } from "@schoolhub/api-client";
import { fail, ok, type MockResponse } from "../envelope";
import { pageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction } from "./attendance-mock-utils";
import { PORTAL_IDS, type PortalStore } from "./portal-store";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type PortalCertificate = Mutable<ApiSchemas["MyCertificate"]>;
export type PortalCertificateOption = ApiSchemas["MyCertificateOption"];

/** The sentences of `my_certificates/services.py`, as the envelope carries them. */
const NOT_REQUESTABLE = "This certificate cannot be requested here.";
export const ALREADY_REQUESTED = "A request for this certificate is already open for this student.";
const NOT_YOURS_TO_FILL = "This certificate has no such field for you to fill in.";
export const NOT_CANCELLABLE =
  "Only a request the office has not sent for approval can be cancelled.";
const NOT_FOUND = "Not found.";

const OPEN_STATUSES: readonly string[] = ["draft", "pending_approval", "approved"];

export const PORTAL_CERTIFICATE_IDS = {
  bonafide: "00000000-0000-4000-b000-000000000081",
  character: "00000000-0000-4000-b000-000000000082",
  request: "00000000-0000-4000-b000-000000000083",
  issued: "00000000-0000-4000-b000-000000000084",
} as const;

/** A request the office has not looked at yet. */
export function buildPortalCertificate(
  overrides: Partial<PortalCertificate> = {},
): PortalCertificate {
  return {
    id: PORTAL_CERTIFICATE_IDS.request,
    template_id: PORTAL_CERTIFICATE_IDS.bonafide,
    template_name: "Bonafide certificate",
    category: "bonafide",
    student_id: PORTAL_IDS.ayesha,
    student_name: "Ayesha Khan",
    purpose: "Bank account",
    status: "draft",
    rejection_reason: "",
    cancel_reason: "",
    can_download: false,
    is_revoked: false,
    issued_on: null,
    created_at: "2026-11-10T08:00:00Z",
    updated_at: "2026-11-10T08:00:00Z",
    ...overrides,
  };
}

/** One the school issued, with its PDF stored. */
export function buildIssuedPortalCertificate(
  overrides: Partial<PortalCertificate> = {},
): PortalCertificate {
  return buildPortalCertificate({
    id: PORTAL_CERTIFICATE_IDS.issued,
    template_id: PORTAL_CERTIFICATE_IDS.character,
    template_name: "Character certificate",
    category: "character_certificate",
    purpose: "",
    status: "issued",
    can_download: true,
    issued_on: "2026-11-12",
    ...overrides,
  });
}

function buildOptions(): PortalCertificateOption[] {
  return [
    {
      id: PORTAL_CERTIFICATE_IDS.bonafide,
      name: "Bonafide certificate",
      category: "bonafide",
      locale: "",
      fields_to_fill: [
        { key: "manual.address", label: "Home address", required: true },
        { key: "manual.passport", label: "Passport number", required: false },
      ],
      purpose_required: true,
    },
    {
      id: PORTAL_CERTIFICATE_IDS.character,
      name: "Character certificate",
      category: "character_certificate",
      locale: "",
      fields_to_fill: [],
      purpose_required: false,
    },
  ];
}

/** Where the stubbed storage serves a certificate's PDF; a spec routes it. */
export function portalCertificateUrl(id: string): string {
  return `https://storage.e2e.test/objects/${id}-certificate.pdf`;
}

/** A `DomainRuleViolation`: a 422 naming each field. */
function refused(issues: Record<string, string>): MockResponse {
  return fail(422, Object.values(issues)[0] ?? "", {
    code: "domain_rule_violation",
    details: Object.entries(issues).map(([field, issue]) => ({ field, issue })),
  });
}

/** What the family's certificates hold, and the body of every request the stub accepted. */
export class PortalCertificatesStore {
  readonly certificates: PortalCertificate[];
  readonly options: PortalCertificateOption[];
  readonly requests: ApiSchemas["MyCertificateCreate"][] = [];

  constructor({
    certificates = [],
    options = buildOptions(),
  }: { certificates?: PortalCertificate[]; options?: PortalCertificateOption[] } = {}) {
    this.certificates = certificates;
    this.options = options;
  }
}

/**
 * A family's certificates: `/my-certificates` with `:options`, `:cancel` and `:download`, for the
 * children in `portal`. A request is refused as `services.request_certificate` refuses it, except
 * for a certificate already issued this session, as the stub knows no session.
 */
export function portalCertificatesModule(
  portal: PortalStore,
  store: PortalCertificatesStore,
): MockModule {
  const childOf = (id: string | null | undefined) =>
    portal.children.find((child) => child.student.id === id)?.student;

  return (api) => {
    api.get("/my-certificates", (request) => {
      const studentId = request.searchParams.get("student");
      const rows = store.certificates
        .filter((row) => !studentId || row.student_id === studentId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return pageOf(rows, request.searchParams);
    });

    api.get("/my-certificates:options", (request) =>
      childOf(request.searchParams.get("student"))
        ? pageOf(store.options, request.searchParams)
        : fail(404, NOT_FOUND),
    );

    api.post("/my-certificates", (request) => {
      const body = request.json() as ApiSchemas["MyCertificateCreate"];
      const student = childOf(body.student_id);
      if (!student) return fail(404, NOT_FOUND);
      const option = store.options.find((candidate) => candidate.id === body.template_id);
      if (!option) return refused({ template_id: NOT_REQUESTABLE });
      const manual = body.manual ?? {};
      const fillable = option.fields_to_fill.map((field) => field.key);
      if (Object.keys(manual).some((key) => !fillable.includes(key))) {
        return refused({ manual: NOT_YOURS_TO_FILL });
      }
      const isOpen = store.certificates.some(
        (row) =>
          row.student_id === student.id &&
          row.template_id === option.id &&
          OPEN_STATUSES.includes(row.status),
      );
      if (isOpen) return refused({ template_id: ALREADY_REQUESTED });
      const blanks: Record<string, string> = {};
      for (const field of option.fields_to_fill) {
        if (field.required && !manual[field.key]?.trim()) {
          blanks[field.key] = `${field.label} has no value.`;
        }
      }
      if (option.purpose_required && !body.purpose.trim()) {
        blanks["purpose"] = "Purpose has no value.";
      }
      if (Object.keys(blanks).length > 0) return refused(blanks);

      store.requests.push(body);
      const now = new Date().toISOString();
      const created = buildPortalCertificate({
        id: `00000000-0000-4000-b000-0000000009${String(store.certificates.length).padStart(2, "0")}`,
        template_id: option.id,
        template_name: option.name,
        category: option.category,
        student_id: student.id,
        student_name: `${student.first_name} ${student.last_name}`,
        purpose: body.purpose,
        created_at: now,
        updated_at: now,
      });
      store.certificates.push(created);
      return ok(created, { status: 201 });
    });

    api.post("/my-certificates/:requestAction", (request) => {
      const { id, action } = colonAction(request.params["requestAction"]);
      const row = store.certificates.find((candidate) => candidate.id === id);
      if (action !== "cancel" || !row) return fail(404, NOT_FOUND);
      if (row.status !== "draft") return refused({ status: NOT_CANCELLABLE });
      row.status = "cancelled";
      return ok(row, { meta: { message: "Request cancelled." } });
    });

    api.get("/my-certificates/:certificateAction", (request) => {
      const { id, action } = colonAction(request.params["certificateAction"]);
      const row = store.certificates.find((candidate) => candidate.id === id);
      if (action !== "download" || !row) return fail(404, NOT_FOUND);
      if (!row.can_download) return fail(404, "This certificate cannot be downloaded.");
      return ok({ download_url: portalCertificateUrl(id) });
    });
  };
}
