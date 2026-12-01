import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type AnnouncementRecord } from "@/services";
import { cursorPage, mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { AnnouncementDirectoryTable } from "../announcement-directory-table";

/** Shared setup for the Announcements tests; each file keeps its own `jest.mock` calls. */

export { rowOf, urlParam } from "@/test-fixtures/list-screen";

export const listAnnouncements = mocked(Services.announcements.listAnnouncements);
export const fetchAnnouncement = mocked(Services.announcements.fetchAnnouncement);
export const createAnnouncement = mocked(Services.announcements.createAnnouncement);
export const updateAnnouncement = mocked(Services.announcements.updateAnnouncement);
export const publishAnnouncement = mocked(Services.announcements.publishAnnouncement);
export const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);
export const fetchSections = mocked(Services.schoolOrganization.fetchSections);
export const fetchCampuses = mocked(Services.dashboard.fetchCampuses);

export const DRAFT_ID = "a1111111-1111-4111-8111-111111111111";
export const PUBLISHED_ID = "a2222222-2222-4222-8222-222222222222";
export const CLASS_SIX = { id: "c6666666-6666-4666-8666-666666666666", name: "Class 6" };
export const CLASS_SEVEN = { id: "c7777777-7777-4777-8777-777777777777", name: "Class 7" };
export const SEVEN_A = {
  id: "e7777777-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "7-A",
  campus_id: "d1111111-1111-4111-8111-111111111111",
  class_id: CLASS_SEVEN.id,
};
export const MAIN_CAMPUS = { id: "d1111111-1111-4111-8111-111111111111", name: "Main campus" };

export function announcementRecord(
  overrides: Partial<AnnouncementRecord> = {},
): AnnouncementRecord {
  return {
    id: DRAFT_ID,
    title: "Sports day",
    body: "Friday, on the main field.",
    audience_type: "class",
    audience_filter: { class_ids: [CLASS_SIX.id, CLASS_SEVEN.id] },
    campus_id: MAIN_CAMPUS.id,
    status: "draft",
    is_emergency: false,
    publish_at: null,
    expires_at: null,
    show_on_website: false,
    published_by: null,
    published_at: null,
    created_at: "2026-11-20T09:00:00Z",
    updated_at: "2026-11-20T09:00:00Z",
    ...overrides,
  };
}

export const draft = announcementRecord();
export const published = announcementRecord({
  id: PUBLISHED_ID,
  title: "Term dates",
  audience_type: "staff",
  audience_filter: null,
  campus_id: null,
  status: "published",
  published_at: "2026-11-21T09:00:00Z",
});

const VIEW: PermissionKey = "communication.announcement.view";

/** Signs in with `communication.announcement.view`, `school.campus.view` and
 * `school.class.view`, plus `keys`. */
export function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
    buildUser([VIEW, "school.campus.view", "school.class.view", ...keys]),
  );
}

/** Signs in with exactly `keys`: no school-structure key unless given. */
export function asUserWithOnly(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

/** The `beforeEach` of every Announcements test: a reader, the draft and the published one. */
export function stubAnnouncements() {
  jest.clearAllMocks();
  setUrl("/communication/announcements");
  asUser();
  listAnnouncements.mockResolvedValue(cursorPage([draft, published]));
  fetchAnnouncement.mockImplementation((id) =>
    Promise.resolve(id === PUBLISHED_ID ? published : draft),
  );
  fetchClasses.mockResolvedValue([CLASS_SIX, CLASS_SEVEN]);
  fetchSections.mockImplementation(({ classId }) =>
    Promise.resolve(classId === CLASS_SEVEN.id ? [SEVEN_A] : []),
  );
  mocked(Services.schoolOrganization.fetchActiveSections).mockResolvedValue([SEVEN_A]);
  fetchCampuses.mockResolvedValue([MAIN_CAMPUS] as Awaited<
    ReturnType<typeof Services.dashboard.fetchCampuses>
  >);
}

/** Renders the directory once the user has loaded; hands back the user-event and the client. */
export async function renderAnnouncements() {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      <AnnouncementDirectoryTable />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient };
}
