import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type NoticeRecord, type PortalNoticeRecord } from "@/services";
import { cursorPage, mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { NoticeDirectoryTable } from "../notice-directory-table";

/** Shared setup for the staff Notices tests; each file keeps its own `jest.mock` calls. */

export { rowOf, urlParam } from "@/test-fixtures/list-screen";

export const listNotices = mocked(Services.notices.listNotices);
export const fetchNotice = mocked(Services.notices.fetchNotice);
export const publishNotice = mocked(Services.notices.publishNotice);
export const returnNoticeToDraft = mocked(Services.notices.returnNoticeToDraft);
export const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);

/** The signed-in user's id (`buildUser`'s). */
export const ME = buildUser([]).id;
export const SOMEONE_ELSE = "e7777777-7777-4777-8777-777777777777";
export const DRAFT_ID = "b1111111-1111-4111-8111-111111111111";
export const PENDING_ID = "b2222222-2222-4222-8222-222222222222";
export const MINE_PENDING_ID = "b3333333-3333-4333-8333-333333333333";
export const PUBLISHED_ID = "b4444444-4444-4444-8444-444444444444";

export function noticeRecord(overrides: Partial<NoticeRecord> = {}): NoticeRecord {
  return {
    id: DRAFT_ID,
    notice_no: null,
    title: "Exam timetable",
    body: "Exams start on the 3rd.",
    notice_type: "circular",
    audience_type: "guardians",
    audience_filter: null,
    status: "draft",
    requires_acknowledgment: true,
    publish_at: null,
    valid_until: null,
    show_on_website: false,
    submitted_by: null,
    approved_by: null,
    published_at: null,
    created_at: "2026-11-20T09:00:00Z",
    updated_at: "2026-11-20T09:00:00Z",
    ...overrides,
  };
}

export const draft = noticeRecord();
/** Submitted by someone else: the viewer may approve it. */
export const pending = noticeRecord({
  id: PENDING_ID,
  title: "Winter uniform",
  status: "pending_approval",
  submitted_by: SOMEONE_ELSE,
});
/** Drafted by someone else but submitted by the viewer: they may not approve it (G6). */
export const minePending = noticeRecord({
  id: MINE_PENDING_ID,
  title: "Sports week",
  status: "pending_approval",
  submitted_by: ME,
});
export const published = noticeRecord({
  id: PUBLISHED_ID,
  title: "Fee schedule",
  status: "published",
  notice_no: "NTC-2026-0007",
  submitted_by: SOMEONE_ELSE,
  approved_by: ME,
  published_at: "2026-11-21T09:00:00Z",
});

export const portalShaped: PortalNoticeRecord = {
  id: "b5555555-5555-4555-8555-555555555555",
  notice_no: "NTC-2026-0001",
  title: "Portal row",
  body: "Not for staff.",
  notice_type: "general",
  published_at: "2026-11-01T08:00:00Z",
  requires_acknowledgment: false,
  acknowledged_at: null,
};

const BY_ID: Record<string, NoticeRecord> = {
  [DRAFT_ID]: draft,
  [PENDING_ID]: pending,
  [MINE_PENDING_ID]: minePending,
  [PUBLISHED_ID]: published,
};

/** Signs in with `communication.notice.view` plus `keys`. */
export function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
    buildUser(["communication.notice.view", ...keys]),
  );
}

export function stubNotices() {
  jest.clearAllMocks();
  setUrl("/communication/notices");
  asUser();
  listNotices.mockResolvedValue(cursorPage([draft, pending, minePending, published]));
  fetchNotice.mockImplementation((id) => Promise.resolve(BY_ID[id] ?? draft));
  fetchClasses.mockResolvedValue([]);
}

export async function renderNotices() {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      <NoticeDirectoryTable />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient };
}

/** Opens one notice's sheet from its link. */
export async function openNotice(id: string) {
  setUrl(`/communication/notices?id=${id}`);
  const rendered = await renderNotices();
  await screen.findByRole("dialog");
  return rendered;
}
