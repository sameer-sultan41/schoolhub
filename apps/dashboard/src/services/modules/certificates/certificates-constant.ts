import type {
  CertificateCategory,
  CertificateHeaderAlign,
  CertificateNameSource,
  CertificateOrientation,
  CertificatePaperSize,
  CertificateSubjectType,
  CertificateTemplatePageQuery,
  CertificateTemplateStatus,
} from "./certificates-type";

/** The certificates module's constants. */

export const CERTIFICATES_QUERY_MODULE = "certificates";
export const CERTIFICATE_TEMPLATES_RESOURCE = "templates";
/** One template, body included, under its own key: a list row has none. */
export const CERTIFICATE_TEMPLATE_DETAIL_RESOURCE = "template";
export const CERTIFICATE_ACTIVE_VERSION_RESOURCE = "active-version";
/** Every active template with its merge fields: what a document can be prepared from. */
export const CERTIFICATE_ACTIVE_TEMPLATES_RESOURCE = "active-templates";
export const CERTIFICATE_STARTERS_RESOURCE = "starters";
export const CERTIFICATE_MERGE_FIELDS_RESOURCE = "merge-fields";
export const CERTIFICATE_APPROVER_ROLES_RESOURCE = "approver-roles";
/** Remembers, until sign-out or a reload, that the school has AI drafting switched off. */
export const CERTIFICATE_AI_DRAFT_OFF_RESOURCE = "ai-draft-off";
export const CERTIFICATE_SETTINGS_RESOURCE = "settings";
/** One settings object per school, so a fixed id for its cache entry. */
export const CERTIFICATE_SETTINGS_ID = "current";
export const CERTIFICATE_TEMPLATES_ACTIONS_COLUMN_ID = "actions";

/** Column id -> `?ordering=` field (`DocumentTemplateViewSet.ordering_fields`). */
export const CERTIFICATE_TEMPLATES_SORT_FIELD: Record<string, string> = {
  name: "name",
  category: "category",
  status: "status",
  updatedAt: "updated_at",
};
export const CERTIFICATE_TEMPLATES_SORTABLE_IDS = Object.keys(CERTIFICATE_TEMPLATES_SORT_FIELD);
export const CERTIFICATE_TEMPLATES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];

/** Every value of each enum, keyed so the compiler checks them against the API's. */
const CATEGORY_SET: Record<CertificateCategory, true> = {
  bonafide: true,
  transfer_certificate: true,
  character_certificate: true,
  staff_experience_letter: true,
  staff_appointment_letter: true,
  staff_noc: true,
  custom: true,
};
export const CERTIFICATE_CATEGORIES = Object.keys(CATEGORY_SET) as CertificateCategory[];
const SUBJECT_SET: Record<CertificateSubjectType, true> = {
  student: true,
  staff: true,
  other: true,
};
export const CERTIFICATE_SUBJECT_TYPES = Object.keys(SUBJECT_SET) as CertificateSubjectType[];
const STATUS_SET: Record<CertificateTemplateStatus, true> = {
  draft: true,
  active: true,
  superseded: true,
  deactivated: true,
};
export const CERTIFICATE_TEMPLATE_STATUSES = Object.keys(STATUS_SET) as CertificateTemplateStatus[];
const PAPER_SET: Record<CertificatePaperSize, true> = { A4: true, Letter: true };
export const CERTIFICATE_PAPER_SIZES = Object.keys(PAPER_SET) as CertificatePaperSize[];
const ORIENTATION_SET: Record<CertificateOrientation, true> = { portrait: true, landscape: true };
export const CERTIFICATE_ORIENTATIONS = Object.keys(ORIENTATION_SET) as CertificateOrientation[];
const ALIGN_SET: Record<CertificateHeaderAlign, true> = { start: true, center: true, end: true };
export const CERTIFICATE_HEADER_ALIGNS = Object.keys(ALIGN_SET) as CertificateHeaderAlign[];
const NAME_SOURCE_SET: Record<CertificateNameSource, true> = { approver: true, fixed: true };
export const CERTIFICATE_NAME_SOURCES = Object.keys(NAME_SOURCE_SET) as CertificateNameSource[];

/** The subject each category is about; `custom` may be about any (`templates/services.py`). */
export const CERTIFICATE_CATEGORY_SUBJECT: Record<
  CertificateCategory,
  CertificateSubjectType | null
> = {
  bonafide: "student",
  transfer_certificate: "student",
  character_certificate: "student",
  staff_experience_letter: "staff",
  staff_appointment_letter: "staff",
  staff_noc: "staff",
  custom: null,
};
/** The only category whose approval step may be switched off. */
export const CERTIFICATE_NO_APPROVAL_CATEGORY: CertificateCategory = "bonafide";
/** The category that is always one per student per session. */
export const CERTIFICATE_ONE_PER_SESSION_CATEGORY: CertificateCategory = "transfer_certificate";

const isOneOf = (values: readonly string[]) => (value: string) => values.includes(value);

export const CERTIFICATE_TEMPLATES_URL_FILTERS = {
  status: { default: "", isValid: isOneOf(CERTIFICATE_TEMPLATE_STATUSES) },
  category: { default: "", isValid: isOneOf(CERTIFICATE_CATEGORIES) },
  subject: { default: "", isValid: isOneOf(CERTIFICATE_SUBJECT_TYPES) },
};

/** A camelCase query key and the list's query param for it. */
export const CERTIFICATE_TEMPLATES_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof CertificateTemplatePageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["category", "category"],
  ["subjectType", "subject_type"],
  ["code", "code"],
];

/** The API's length caps (`models.py`, `templates/serializers.py`). */
export const CERTIFICATE_TEMPLATE_LIMITS = {
  name: 150,
  code: 60,
  body: 100_000,
  mergeFields: 60,
  label: 100,
  manualKey: 40,
  headerTitle: 150,
  headerSubtitle: 200,
  signatories: 4,
  signatoryName: 150,
  serialFormat: 60,
} as const;

/** The API's cap on what the AI is told (`templates/serializers.py`). */
export const CERTIFICATE_AI_INSTRUCTIONS_MAX = 1000;

/** Where a manual field's key starts; every other key is read from the school's records. */
export const CERTIFICATE_MANUAL_PREFIX = "manual.";

/** The form fields the API may name in a refusal, once a nested name is folded to its field. */
export const CERTIFICATE_TEMPLATE_ERROR_FIELDS = [
  "name",
  "code",
  "locale",
  "category",
  "subject_type",
  "body_html",
  "merge_fields",
  "paper_size",
  "orientation",
  "header_config",
  "signatory_config",
  "requires_approval",
  "approval_chain",
  "one_per_session",
  "requestable_in_portal",
  "serial_format",
] as const;

/** The settings fields the API may name in a refusal. */
export const CERTIFICATE_SETTINGS_ERROR_FIELDS = [
  "default_approval_chain",
  "tc_requires_clear_dues",
] as const;
