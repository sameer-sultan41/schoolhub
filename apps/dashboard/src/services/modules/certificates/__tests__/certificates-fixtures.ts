import type {
  CertificateDraftResult,
  CertificateMergeField,
  CertificateSettings,
  CertificateTemplate,
  CertificateTemplateRow,
  CertificateTemplateStarter,
} from "@/services";

// UUID-shaped, like every id the server sends.
export const TEMPLATE_ID = "c1a2b3c4-0000-4000-8000-000000000001";
export const OTHER_TEMPLATE_ID = "c1a2b3c4-0000-4000-8000-000000000002";
export const ROLE_ID = "20101010-0000-4000-8000-000000000001";

/** A draft character certificate for a student, on the school's default chain, as the list sends
 * it: without its wording. */
export function certificateTemplateRow(
  overrides: Partial<CertificateTemplateRow> = {},
): CertificateTemplateRow {
  return {
    id: TEMPLATE_ID,
    name: "Good character",
    code: "character",
    category: "character_certificate",
    subject_type: "student",
    merge_fields: [
      {
        key: "student.name",
        label: "Student name",
        source: "record",
        required: true,
        requester_may_fill: false,
      },
    ],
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

/** The same template as its own endpoint sends it. */
export function certificateTemplate(
  overrides: Partial<CertificateTemplate> = {},
): CertificateTemplate {
  return {
    ...certificateTemplateRow(),
    body_html: "<p>{{student.name}} is of good character.</p>",
    ...overrides,
  };
}

export const CATALOGUE: CertificateMergeField[] = [
  { key: "student.name", label: "Student name", subject_type: "student", sample: "Ayesha Khan" },
  { key: "staff.name", label: "Staff name", subject_type: "staff", sample: "Bilal Ahmed" },
  { key: "school.name", label: "School name", subject_type: null, sample: "City School" },
];

export function certificateStarter(
  overrides: Partial<CertificateTemplateStarter> = {},
): CertificateTemplateStarter {
  return {
    code: "leaving",
    name: "Transfer certificate",
    category: "transfer_certificate",
    subject_type: "student",
    body_html: "<p>{{student.name}} has left {{school.name}}.</p>",
    merge_fields: [
      {
        key: "manual.reason",
        label: "Reason",
        source: "manual",
        required: true,
        requester_may_fill: true,
      },
    ],
    header_config: {
      show_logo: true,
      show_school_name: true,
      title: "Leaving certificate",
      subtitle: "",
      align: "center",
    },
    signatory_config: [
      { title: "Principal", name_source: "approver", name: "", signature_file_id: null },
    ],
    ...overrides,
  };
}

/** A leaving certificate the AI provider drafted: one record field and one filled in by hand. */
export function certificateDraft(
  overrides: Partial<CertificateDraftResult["draft"]> = {},
): CertificateDraftResult["draft"] {
  return {
    body_html: "<p>{{student.name}} leaves for {{manual.destination}}.</p>",
    merge_fields: [
      {
        key: "student.name",
        label: "Student name",
        source: "record",
        required: true,
        requester_may_fill: false,
      },
      {
        key: "manual.destination",
        label: "Destination",
        source: "manual",
        required: true,
        requester_may_fill: false,
      },
    ],
    model: "claude-test",
    prompt_version: "1",
    ai_request_id: "a1a2b3c4-0000-4000-8000-000000000001",
    ai_generated: true,
    ...overrides,
  };
}

/** The settings of a school that has never changed them. */
export function certificateSettings(
  overrides: Partial<CertificateSettings> = {},
): CertificateSettings {
  return {
    default_approval_chain: [{ kind: "any" }],
    tc_requires_clear_dues: true,
    ...overrides,
  };
}
