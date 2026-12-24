import { isUuid } from "@/lib/helpers";
import { CERTIFICATE_CATEGORIES } from "@/services/modules/certificates/certificates-constant";
import type {
  IssuedCertificatePageQuery,
  IssuedCertificateStatus,
} from "./certificate-registry-type";

/** The registry's constants. Its queries live under `CERTIFICATES_QUERY_MODULE`, so issuing a
 * document refreshes both lists. */

export const CERTIFICATE_REGISTRY_RESOURCE = "issued-certificates";
export const CERTIFICATE_REGISTRY_DETAIL_RESOURCE = "issued-certificate";
export const CERTIFICATE_REGISTRY_ACTIONS_COLUMN_ID = "actions";

/** The longest list page, enough for one person's certificates. */
export const CERTIFICATES_PER_PERSON_MAX = 100;

/** The longest a render job runs (`CERTIFICATE_RENDER_TIME_LIMIT_SECONDS`, `config/settings/base.py`):
 * no PDF after this means that none is being made. */
export const CERTIFICATE_RENDER_LIMIT_MS = 1_800_000;

/** A render job's reason for an unreadable template image (`IMAGE_UNAVAILABLE`,
 * `certificates_documents/registry/pdfs.py`). */
export const CERTIFICATE_IMAGE_UNAVAILABLE = "image_unavailable";

/** `sessionStorage` key of the PDF jobs this tab started. */
export const CERTIFICATE_RENDER_JOBS_KEY = "certificates.render-jobs";

/** Column id -> `?ordering=` field (`IssuedCertificateViewSet.ordering_fields`). */
export const CERTIFICATE_REGISTRY_SORT_FIELD: Record<string, string> = {
  serial: "serial_number",
  issuedAt: "issued_at",
  status: "status",
};
export const CERTIFICATE_REGISTRY_SORTABLE_IDS = Object.keys(CERTIFICATE_REGISTRY_SORT_FIELD);
export const CERTIFICATE_REGISTRY_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "issuedAt", desc: true },
];
/** The default sort as the API's own value, for a list with no sortable columns. */
export const CERTIFICATE_NEWEST_FIRST = "-issued_at";

const STATUS_SET: Record<IssuedCertificateStatus, true> = { issued: true, revoked: true };
export const ISSUED_CERTIFICATE_STATUSES = Object.keys(STATUS_SET) as IssuedCertificateStatus[];

const isOneOf = (values: readonly string[]) => (value: string) => values.includes(value);

export const CERTIFICATE_REGISTRY_URL_FILTERS = {
  status: { default: "", isValid: isOneOf(ISSUED_CERTIFICATE_STATUSES) },
  category: { default: "", isValid: isOneOf(CERTIFICATE_CATEGORIES) },
  session: { default: "", isValid: isUuid },
};

/** A camelCase query key and the list's query param for it. */
export const CERTIFICATE_REGISTRY_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof IssuedCertificatePageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["category", "certificate_type"],
  ["academicSessionId", "academic_session_id"],
  ["studentId", "student_id"],
  ["staffId", "staff_id"],
];
