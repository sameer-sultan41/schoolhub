import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { withoutUndefined } from "@/lib/helpers";
import { toNoticesQueryParams } from "./notices-helper";
import type {
  NoticeInput,
  NoticeRead,
  NoticeRecord,
  NoticesQuery,
  PortalNoticeRecord,
} from "./notices-type";

/** Notices (`/notices`): a guardian gets the portal shape and acknowledges; staff draft, submit,
 * approve, return and download. Reached through `Services.notices.*`. */

export async function listNotices(query: NoticesQuery = {}): Promise<Page<NoticeRead>> {
  return fetchPage<NoticeRead>(apiClient, endpoints.notices.list, {
    query: toNoticesQueryParams(query),
  });
}

export async function fetchNotice(id: string): Promise<NoticeRead> {
  const { data } = await apiClient.get<NoticeRead>(endpoints.notices.detail(id));
  return data;
}

/** The published notices sent to the caller (`communication.received-notice.view`). */
export async function listMyNotices(query: NoticesQuery = {}): Promise<Page<PortalNoticeRecord>> {
  return fetchPage<PortalNoticeRecord>(apiClient, endpoints.notices.mine, {
    query: toNoticesQueryParams(query),
  });
}

export async function fetchMyNotice(id: string): Promise<PortalNoticeRecord> {
  const { data } = await apiClient.get<PortalNoticeRecord>(endpoints.notices.mineDetail(id));
  return data;
}

/** Idempotent: acknowledging twice is not an error. Answers an enveloped 200 (`Acknowledged.`). */
export async function acknowledgeNotice(id: string): Promise<void> {
  await apiClient.post<unknown>(endpoints.notices.acknowledge(id));
}

/** Saves a draft (`communication.notice.create`). */
export async function createNotice(input: NoticeInput): Promise<NoticeRecord> {
  const { data } = await apiClient.post<NoticeRecord>(endpoints.notices.list, input);
  return data;
}

/** Edits a draft (`.update`); any other status is a 422. */
export async function updateNotice(id: string, input: Partial<NoticeInput>): Promise<NoticeRecord> {
  const { data } = await apiClient.patch<NoticeRecord>(
    endpoints.notices.detail(id),
    withoutUndefined(input),
  );
  return data;
}

/** draft -> pending_approval (`.update`); stamps the caller as the submitter. */
export async function submitNotice(id: string): Promise<NoticeRecord> {
  const { data } = await apiClient.post<NoticeRecord>(endpoints.notices.submit(id));
  return data;
}

/** pending_approval -> published (`.publish`). The submitter approving is a 422 under
 * `approved_by`; an empty audience is a 422 too. */
export async function publishNotice(id: string): Promise<NoticeRecord> {
  const { data } = await apiClient.post<NoticeRecord>(endpoints.notices.publish(id));
  return data;
}

/** pending_approval -> draft (`.publish`). */
export async function returnNoticeToDraft(id: string): Promise<NoticeRecord> {
  const { data } = await apiClient.post<NoticeRecord>(endpoints.notices.returnToDraft(id));
  return data;
}

/** The notice as a PDF, streamed with the bearer token (a bare anchor would send none). */
export async function downloadNotice(id: string): Promise<Blob> {
  return apiClient.downloadBlob(endpoints.notices.download(id));
}
