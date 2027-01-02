/**
 * API contract primitives — the response envelope, error shape, and pagination
 * defined in `DOCS/docs/02-architecture/api-architecture.md` §2.3–§2.4.
 *
 * Field names are snake_case because they mirror the wire format exactly; do not
 * camelCase them on the way in.
 */

/** Cursor pagination is the default; `?cursor=…&page_size=25` (max 100). */
export interface CursorPagination {
  /** Opaque cursor for the next page, or `null` on the last page. */
  next_cursor: string | null;
  /** Opaque cursor for the previous page, or `null` on the first page. */
  previous_cursor: string | null;
  /** Page size the server actually applied (may be clamped to the 100 max). */
  page_size: number;
  /**
   * Total across the whole narrowed set — filters, tenant scope and record scope all
   * applied — not the page.
   *
   * Optional because counting is opt-in per endpoint server-side
   * (`CountedCursorPagination`): cursor pagination earns its cheapness by never
   * counting, so only bounded lists a person actually asks the size of turn it on.
   * An endpoint that does not count omits the key rather than sending null — absent
   * means "no total is reported here", which is a different fact from "unknown".
   */
  total_count?: number;
}

/** Offset pagination is allowed only on small admin lists. */
export interface OffsetPagination {
  page: number;
  page_size: number;
  total_count: number;
  total_pages: number;
}

export type Pagination = CursorPagination | OffsetPagination;

export function isCursorPagination(pagination: Pagination): pagination is CursorPagination {
  return "next_cursor" in pagination;
}

/**
 * Discriminates the other arm of the union.
 *
 * Keyed on `total_pages` rather than `page`: `page_size` is on both arms, and `page` is
 * near enough to it to invite a typo that would silently match a cursor envelope.
 * `total_pages` exists only where the server counted, which is exactly what page-number
 * pagination means.
 */
export function isOffsetPagination(pagination: Pagination): pagination is OffsetPagination {
  return "total_pages" in pagination;
}

export interface ApiMeta {
  pagination?: Pagination;
  [key: string]: unknown;
}

/** Success envelope: `{ "data": …, "meta": { … } }`. */
export interface ApiSuccessEnvelope<TData> {
  data: TData;
  meta?: ApiMeta;
}

/** One field-level problem inside an error envelope. */
export interface ApiErrorDetail {
  /** Dotted path of the offending field, e.g. `guardians.0.email`. */
  field?: string;
  issue: string;
  code?: string;
}

/**
 * Error envelope (RFC 9457 problem-details style):
 * `{ "error": { "code", "message", "details", "request_id" } }`.
 */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: ApiErrorDetail[];
  request_id: string;
  /**
   * Structured context for failures a client has to act on rather than merely
   * display — present only when the server had some, absent on ordinary
   * validation errors.
   *
   * It exists because `details` is a flat list of `{field, issue}` strings, and
   * flattening destroys anything with shape: a timetable publish refusal hands
   * back every clashing cell so the grid can highlight both sides of a double
   * booking, and as `details` that arrived as `conflicts[0].slot_ids` repeated
   * once per id, of which `fieldErrors()` keeps only the first.
   *
   * Untyped on purpose — the shape is the endpoint's, not the envelope's.
   */
  meta?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export type ApiEnvelope<TData> = ApiSuccessEnvelope<TData> | ApiErrorEnvelope;

/**
 * Narrows an arbitrary parsed response body to the error envelope shape.
 *
 * Takes `unknown`, not `ApiEnvelope<TData>`: a caller with an already-typed envelope has
 * nothing to narrow (`envelope.data`/`envelope.error` already discriminate it) — this
 * exists for the actual use case, checking a value straight out of `response.json()`,
 * which is untyped. Typing the parameter as `ApiEnvelope<TData>` made every runtime check
 * here tautological, since the type already guaranteed the shape.
 */
export function isErrorEnvelope(payload: unknown): payload is ApiErrorEnvelope {
  return typeof payload === "object" && payload !== null && "error" in payload;
}

/** A page of results plus the pagination metadata that produced it. */
export interface Page<TItem> {
  items: TItem[];
  pagination?: Pagination;
}

/**
 * Well-known `error.code` values. The list is open — always fall back to
 * rendering `error.message` for a code you do not recognise, never invent one.
 */
export const API_ERROR_CODES = [
  // Emitted by the server. Mirrors _CODE_BY_STATUS and the custom exception
  // classes in apps/api/core/api/exceptions.py; a backend test asserts the two
  // lists stay identical.
  "validation_error",
  "unauthenticated",
  "permission_denied",
  "not_found",
  "method_not_allowed",
  "conflict",
  "unprocessable",
  "domain_rule_violation",
  "rate_limited",
  "module_disabled",
  "invalid_link",
  // The caller's school is deleted (404) or suspended (403): `TenantMiddleware` and
  // `TenantScopedViewSetMixin` (apps/api/core/api/viewsets.py), which also covers bearer tokens.
  "tenant_not_found",
  "tenant_suspended",
  // A 409 `Conflict` subclass with a domain code: results can't be processed while marks are
  // outstanding (apps/api/apps/examinations/processing.py `MarksOutstanding`).
  "marks_outstanding",
  // The AI gateway (apps/api/core/ai/exceptions.py): a spent budget (429, `meta.scope` is
  // `tenant` or `user`) and AI being unavailable (503).
  "ai_quota_exceeded",
  "ai_unavailable",
  // A platform console token issued without a second factor (403; apps/api/core/rbac/permissions.py
  // `MfaRequired`, ADR-0036).
  "mfa_required",
  // TOTP sign-in and enrolment (apps/api/core/rbac/mfa.py): a wrong or reused code (400), a
  // sign-in challenge that expired or was used up, so sign in again (400), and an enrolment
  // attempt while MFA is already on (409), and a second factor locked after too many wrong codes
  // in a row (429).
  "invalid_mfa_code",
  "mfa_challenge_invalid",
  "mfa_already_enabled",
  "mfa_locked",
  // Turning two-factor sign-in off, or resetting a colleague's, when it is not on, and resetting
  // one's own that way (409; apps/api/core/rbac/mfa.py, apps/api/apps/staff_management/staff/
  // services/reset_mfa.py).
  "mfa_not_enabled",
  "own_mfa_reset",
  // The platform console's tenant lifecycle (apps/api/apps/platform_admin/tenants): a move the
  // state machine does not allow, a restore after the retention window, a reinstatement with no
  // live subscription to return to, and a delete with neither an export nor a waiver (all 409).
  "invalid_transition",
  "retention_expired",
  "no_live_subscription",
  "export_required",
  // Plans and subscriptions (apps/api/apps/platform_admin): retiring a plan a school is still on,
  // starting a second live subscription for a school, and reinstating a past-due school whose
  // payment grace has run out (all 409).
  "plan_in_use",
  "subscription_exists",
  "grace_expired",
  // The feature-flag console (apps/api/apps/platform_admin/flags): a disable the school still
  // needs (a registered guard objects), or an override switching a kill switch on (409).
  "toggle_refused",
  // Lowering a plan's limit, a school's negotiated limit (subscription override), a `:change-plan` or
  // a paid sign-up (`:activate` on a school with no plan) below a school's latest usage snapshot
  // without `acknowledge_over_usage` (409; apps/api/apps/platform_admin/usage/limits.py, each
  // breach in `meta.over_usage`).
  "limit_below_usage",
  // A create that would take a school past its plan's students, staff or storage limit (409;
  // apps/api/core/tenancy/quotas.py, `meta` is `{metric, limit, usage, adding}`).
  "quota_exceeded",
  // Impersonation (apps/api/core/rbac/impersonation.py, ADR-0037): the session's grant was
  // released, expired or revoked, or its holder lost the right to it (401, never refreshed); and
  // a password or second-factor change refused under impersonation (403).
  "impersonation_ended",
  "impersonation_forbidden",
  // A public form's CAPTCHA token was missing, invalid, spent, or issued for another site or
  // action (400; apps/api/core/integrations/captcha/base.py `CaptchaFailed`, ADR-0041).
  "captcha_failed",
  // A retry-safe public write sent without an `Idempotency-Key` header (400;
  // apps/api/core/idempotency/services.py `IdempotencyKeyRequired`).
  "idempotency_key_required",
  // Approving an accept past an admission campaign's seat target without a
  // `seat_override_reason` (400; apps/api/apps/admissions/admission_decisions/services/approve.py
  // `SeatTargetExceeded`, `meta` is `{seats_target, seats_filled}`).
  "seat_target_exceeded",
  // Enrolling an accepted applicant before the offer is confirmed (409;
  // apps/api/apps/admissions/admission_decisions/services/enroll.py `OfferNotConfirmed`).
  "offer_not_confirmed",
  // Enrolling an applicant who matches a student by name and date of birth without a
  // `duplicate_override_reason` (400; the same file's `DuplicateStudent`).
  "duplicate_student",
  // Enrolling an applicant who is already enrolled (409; the same file's `AlreadyEnrolled`,
  // `meta` is `{enrolled_student_id}` so a retry after a lost response can treat it as done).
  "already_enrolled",
  // A verified application document whose file is not ready or is deleted, refused before
  // any write (409; the same file's `DocumentUnavailable`, `meta` is
  // `{document_id, document_type}`).
  "document_unavailable",
  // Confirming an offer after its `offer_expires_at` (409;
  // apps/api/apps/admissions/admission_decisions/services/offers.py `OfferExpired`).
  "offer_expired",
  // Confirming an offer a second time (409; the same file's `OfferAlreadyConfirmed`,
  // `meta` is `{offer_confirmed_at}` so a retry after a lost response can treat it as done).
  "offer_already_confirmed",
  // An applicant upload past the caps: per type (rejected documents not counted) or per
  // application, counting unconfirmed uploads (409; apps/api/apps/admissions/
  // application_documents/services.py `UploadLimitReached`).
  "upload_limit_reached",
  // The school's anonymous pending uploads hold the most bytes they may reserve (409;
  // apps/api/core/files/services.py `PublicUploadBudgetExhausted`); try again later.
  "public_upload_budget_exhausted",
  // Confirming an applicant upload with nothing at its key yet (409;
  // apps/api/apps/admissions/public/services.py `UploadMissing`); post the file again.
  "upload_missing",
  // Another module recorded an expense while the school's fees and finance module is off (422;
  // apps/api/apps/fees_finance/services.py).
  "finance_disabled",
  // A report over "this term", "last term" or "this session" when the school calendar has none
  // (422; apps/api/apps/reporting_analytics/catalog/periods.py `NoMatchingTerm`).
  "no_matching_term",
  // A report export asked for while the person or their school has the most unfinished ones
  // allowed (429; apps/api/apps/reporting_analytics/exports/services.py `TooManyExports`).
  "too_many_exports",
  // A report schedule made or resumed while the school has the most active ones allowed (409;
  // apps/api/apps/reporting_analytics/schedules/services.py `ScheduleLimitReached`).
  "schedule_limit_reached",
  // The file of a scheduled report, when its recipient's access is not what the file was made with
  // (403; apps/api/apps/reporting_analytics/deliveries/access.py `ReportAccessChanged`).
  "report_access_changed",
  // A staff member's roles (409; apps/api/core/rbac/role_assignments.py).
  "role_already_assigned",
  "own_last_role",
  "last_school_owner",
  // Synthesised by this client when the request never produced an envelope.
  "network_error",
  "server_error",
  "request_failed",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number] | (string & {});

/** Status codes the API uses, per api-architecture.md §2.3. */
export type ApiStatusCode =
  200 | 201 | 202 | 204 | 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503;

/** Long operations return `202 Accepted` + a job resource (api-architecture.md §2.7). */
export type JobStatus = "queued" | "running" | "succeeded" | "failed";

export interface Job {
  id: string;
  status: JobStatus;
  /** 0–100 when the worker reports progress. */
  progress?: number;
  result_url?: string | null;
  error?: ApiErrorBody | null;
  created_at: string;
  updated_at: string;
}
