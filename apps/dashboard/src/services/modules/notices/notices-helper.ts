import type { QueryParams } from "@schoolhub/api-client";
import { FILTER_ALL } from "@/lib/constants";
import {
  ACKNOWLEDGMENT_NOT_REQUIRED,
  ACKNOWLEDGMENT_REQUIRED,
  NOTICE_STATUS_EDITABLE,
  NOTICE_STATUS_PENDING,
  NOTICE_STATUS_SUBMITTABLE,
  NOTICE_STATUSES,
  NOTICE_TYPES,
} from "./notices-constant";
import type {
  NoticeRead,
  NoticeRecord,
  NoticesQuery,
  NoticeStatus,
  NoticeType,
  PortalNoticeRecord,
} from "./notices-type";

/** The list's query string: only the filters given are sent. */
export function toNoticesQueryParams(query: NoticesQuery): QueryParams {
  const params: QueryParams = {};
  if (query.status !== undefined) params.status = query.status;
  if (query.noticeType !== undefined) params.notice_type = query.noticeType;
  if (query.requiresAcknowledgment !== undefined)
    params.requires_acknowledgment = query.requiresAcknowledgment;
  if (query.search) params.search = query.search;
  if (query.ordering) params.ordering = query.ordering;
  if (query.cursor) params.cursor = query.cursor;
  if (query.pageSize) params.page_size = query.pageSize;
  return params;
}

/** Narrows the staff-or-portal union: the staff shape alone carries `status`. */
export function isPortalNotice(notice: NoticeRead): notice is PortalNoticeRecord {
  return !("status" in notice);
}

/** The staff screen's guard: a portal-shaped row never renders as staff data. */
export function isStaffNotice(notice: NoticeRead): notice is NoticeRecord {
  return "status" in notice;
}

export function noticeStatusFilter(value: string): NoticeStatus | undefined {
  return value === FILTER_ALL ? undefined : NOTICE_STATUSES.find((status) => status === value);
}

export function noticeTypeFilter(value: string): NoticeType | undefined {
  return value === FILTER_ALL ? undefined : NOTICE_TYPES.find((type) => type === value);
}

/** The acknowledgment URL value -> the API's boolean (`undefined` for "all"). */
export function acknowledgmentFilter(value: string): boolean | undefined {
  if (value === ACKNOWLEDGMENT_REQUIRED) return true;
  if (value === ACKNOWLEDGMENT_NOT_REQUIRED) return false;
  return undefined;
}

export function canEditNotice(notice: Pick<NoticeRecord, "status">): boolean {
  return notice.status === NOTICE_STATUS_EDITABLE;
}

export function canSubmitNotice(notice: Pick<NoticeRecord, "status">): boolean {
  return notice.status === NOTICE_STATUS_SUBMITTABLE;
}

export function isPendingNotice(notice: Pick<NoticeRecord, "status">): boolean {
  return notice.status === NOTICE_STATUS_PENDING;
}

/** Whether `userId` sent this notice for approval: the server refuses them as its approver (G6). */
export function isNoticeSubmitter(
  notice: Pick<NoticeRecord, "submitted_by">,
  userId: string | undefined,
): boolean {
  return userId !== undefined && notice.submitted_by === userId;
}

/** The PDF's file name, as the server's `Content-Disposition` names it. */
export function noticePdfName(notice: Pick<NoticeRecord, "id" | "notice_no">): string {
  return `notice-${notice.notice_no ?? notice.id}.pdf`;
}
