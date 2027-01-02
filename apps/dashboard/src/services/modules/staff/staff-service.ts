import { collectNumberedPages, fetchPage, type Page } from "@schoolhub/api-client";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted, StartedFileJob } from "@/services/modules/jobs/jobs-service";
import type { StaffRoleGrantInput } from "@/services/modules/staff-roles/staff-roles-type";
import { fetchSignedDownloadUrl } from "@/services/shared/signed-download";
import {
  ACTIVE_EMPLOYMENT_STATUS,
  MAX_PAGE_SIZE,
  STAFF_ACCOUNT_SEARCH_PAGE_SIZE,
  STAFF_OPTIONS_MAX_PAGES,
} from "./staff-constant";
import {
  toInterviewerOptions,
  toStaffAccountOptions,
  toStaffCreateBody,
  toStaffQueryParams,
  toStaffUpdateBody,
} from "./staff-helper";
import type {
  CreateStaffInput,
  InterviewerOption,
  ExitStaffInput,
  StaffAccountOption,
  StaffAccountRecord,
  StaffDetailRecord,
  StaffDirectoryQuery,
  StaffDirectoryRecord,
  UpdateStaffInput,
} from "./staff-type";

export type {
  CreateStaffInput,
  InterviewerOption,
  ExitStaffInput,
  StaffAccountOption,
  StaffDetailRecord,
  StaffDirectoryQuery,
  StaffDirectoryRecord,
  UpdateStaffInput,
} from "./staff-type";

/**
 * The staff domain's API calls. Every consumer reaches these through
 * `Services.staff.*` (see `@/services`) — never by importing this file directly and
 * never by importing `@schoolhub/api-client` directly.
 */

/**
 * Every staff member, up to one page. `/staff` is page-number paginated, not cursor —
 * `collectPages` only walks cursors, so it silently returned page one only; this reads
 * one large page directly instead. A school with more than 100 staff loses the rest for
 * now, same trade-off `PENDING_PREVIEW_SIZE`-style caps make elsewhere in this app.
 */
export async function fetchStaffDirectory(): Promise<StaffDirectoryRecord[]> {
  const { items } = await fetchPage<StaffDirectoryRecord>(apiClient, endpoints.dashboard.staff, {
    query: { page_size: MAX_PAGE_SIZE },
  });
  return items;
}

/**
 * One page of the staff directory, server-paginated/sorted/searched — the `/staff`
 * page's own fetch, distinct from `fetchStaffDirectory`'s fixed one-page preview (used
 * by the dashboard-home Teams widget, which never changes page/search/sort). `search`
 * and `ordering` are passed straight through to `/staff`'s own DRF `SearchFilter`/
 * `OrderingFilter` — confirmed fields, `apps/api/apps/staff_management/views.py`'s
 * `search_fields`/`ordering_fields` — never invented client-side. `employmentStatus`
 * is sent as `employment_status`, `/staff`'s real exact-match filter.
 */
export async function fetchStaffPage(
  query: StaffDirectoryQuery = {},
): Promise<Page<StaffDirectoryRecord>> {
  return fetchPage<StaffDirectoryRecord>(apiClient, endpoints.dashboard.staff, {
    query: toStaffQueryParams(query),
  });
}

/**
 * Every active teaching staff member, for a teacher picker. `/staff` is page-number paginated,
 * so this drains it with `collectNumberedPages`, bounded by `STAFF_OPTIONS_MAX_PAGES`.
 */
export async function fetchTeachingStaffOptions(): Promise<StaffDirectoryRecord[]> {
  return collectNumberedPages<StaffDirectoryRecord>(apiClient, endpoints.dashboard.staff, {
    query: toStaffQueryParams({
      staffType: "teaching",
      employmentStatus: ACTIVE_EMPLOYMENT_STATUS,
      pageSize: MAX_PAGE_SIZE,
    }),
    maxPages: STAFF_OPTIONS_MAX_PAGES,
  });
}

/**
 * Everyone who can be booked as an interviewer: active staff with a portal account, from every
 * page of `/staff`, bounded by `STAFF_OPTIONS_MAX_PAGES`.
 */
export async function fetchInterviewerOptions(): Promise<InterviewerOption[]> {
  const staff = await collectNumberedPages<StaffAccountRecord>(
    apiClient,
    endpoints.dashboard.staff,
    {
      query: toStaffQueryParams({
        employmentStatus: ACTIVE_EMPLOYMENT_STATUS,
        pageSize: MAX_PAGE_SIZE,
      }),
      maxPages: STAFF_OPTIONS_MAX_PAGES,
    },
  );
  return toInterviewerOptions(staff);
}

/**
 * Active staff members who can sign in, matching `search` (name or employee number), for a
 * person picker such as a leave step's reassignment. One page of
 * `STAFF_ACCOUNT_SEARCH_PAGE_SIZE`: the picker narrows by typing.
 */
export async function searchStaffAccounts(search: string): Promise<StaffAccountOption[]> {
  const { items } = await fetchPage<StaffAccountRecord>(apiClient, endpoints.dashboard.staff, {
    query: toStaffQueryParams({
      search,
      employmentStatus: ACTIVE_EMPLOYMENT_STATUS,
      pageSize: STAFF_ACCOUNT_SEARCH_PAGE_SIZE,
    }),
  });
  return toStaffAccountOptions(items);
}

/**
 * Real headcount for one `staff_type`, for the `/staff` toolbar's "Teaching Staff"
 * stat — same single-`page_size: 1`-request, read-`total_count` pattern
 * `dashboard-service.ts`'s own `fetchTotal` uses, but scoped to one `staff_type`
 * rather than an unfiltered endpoint. `null` means the endpoint didn't report a
 * total — never a fabricated zero.
 */
export async function fetchStaffTypeCount(
  staffType: "teaching" | "non_teaching",
): Promise<number | null> {
  const page = await fetchPage<{ id: string }>(apiClient, endpoints.dashboard.staff, {
    query: { staff_type: staffType, page_size: 1 },
  });
  const pagination = page.pagination;
  if (!pagination || !("total_count" in pagination)) return null;
  return pagination.total_count ?? null;
}

/** `POST /staff` — creates one staff record. */
export async function createStaff(input: CreateStaffInput): Promise<StaffDirectoryRecord> {
  const { data } = await apiClient.post<StaffDirectoryRecord>(
    endpoints.dashboard.staff,
    toStaffCreateBody(input),
  );
  return data;
}

/** `PATCH /staff/{id}` — a plain generic `ModelViewSet` partial update. */
export async function updateStaff(
  id: string,
  input: UpdateStaffInput,
): Promise<StaffDirectoryRecord> {
  const { data } = await apiClient.patch<StaffDirectoryRecord>(
    endpoints.dashboard.staffDetail(id),
    toStaffUpdateBody(input),
  );
  return data;
}

export async function exitStaff(id: string, input: ExitStaffInput): Promise<StaffDirectoryRecord> {
  const { data } = await apiClient.post<StaffDirectoryRecord>(endpoints.dashboard.staffExit(id), {
    exit_date: input.exitDate,
    exit_reason: input.exitReason,
    ...(input.exitType ? { exit_type: input.exitType } : {}),
  });
  return data;
}

/** `DELETE /staff/{id}`: a soft delete. A 409 names what must be handed over first. */
export async function deleteStaff(id: string): Promise<void> {
  await apiClient.delete(endpoints.dashboard.staffDetail(id));
}

/**
 * `POST /staff/{id}:invite` (ADR-0033): creates the staff member's account and emails an
 * invitation, or resends one while the account is pending. `roles` are given to a new account
 * only; a resend ignores them, and they change through `Services.staffRoles`. A 409
 * `already_active` or `email_in_use` comes back as an `ApiError`.
 */
export async function inviteStaff(
  id: string,
  idempotencyKey: string,
  roles: StaffRoleGrantInput[] = [],
): Promise<Omit<StaffDetailRecord, "can_reset_mfa">> {
  const { data } = await apiClient.post<Omit<StaffDetailRecord, "can_reset_mfa">>(
    endpoints.dashboard.staffInvite(id),
    { roles },
    { idempotencyKey },
  );
  return data;
}

/** `POST /staff/{id}:reset-mfa` (ADR-0085): turns this person's second factor off and ends their
 * sessions (204). */
export async function resetStaffMfa(id: string): Promise<void> {
  await apiClient.post(endpoints.dashboard.staffResetMfa(id));
}

/** `GET /staff/{id}` — the one full staff record, for the edit form's pre-fill. */
export async function fetchStaffById(id: string): Promise<StaffDetailRecord> {
  const { data } = await apiClient.get<StaffDetailRecord>(endpoints.dashboard.staffDetail(id));
  return data;
}

/** `POST /staff-exports` -> `202` + job (module doc §16). The job names its own download route,
 * which `useJobFileDownload` uses when its caller passes none. */
export async function triggerStaffExport(): Promise<StartedFileJob> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.dashboard.staffExports);
  return { jobId: data.job_id, fetchDownloadUrl: ({ jobId }) => fetchExportUrl(jobId) };
}

/** The link to a finished directory export, for whoever ran it. */
export async function fetchExportUrl(jobId: string): Promise<string> {
  return fetchSignedDownloadUrl(endpoints.dashboard.staffExportDownload(jobId));
}

/** `POST /staff-imports` (multipart) -> `202` + job. `file` must be `.csv` or
 * `.xlsx`, capped server-side at 5 MB
 * (`apps/api/apps/staff_management/staff/viewset.py`) — a file outside those limits
 * comes back as a real `ApiError` from THIS call. A file that parses but whose rows
 * fail still comes back as a `"succeeded"` job whose `ImportJobResult` has
 * `failed > 0` (rows commit independently) — the two failure modes are genuinely
 * different and are handled separately by `BulkImportDialog`. A file that cannot be
 * parsed at all (encoding, a missing required header column, an unreadable workbook)
 * ends as a `"failed"` job whose `error` says how to fix the file. */
export async function triggerStaffImport(file: File): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  const { data } = await apiClient.post<JobAccepted>(endpoints.dashboard.staffImports, body);
  return { jobId: data.job_id };
}
