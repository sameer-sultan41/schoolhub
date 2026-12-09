import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { withoutUndefined } from "@/lib/helpers";
import { toAnnouncementsQueryParams } from "./announcements-helper";
import type {
  AnnouncementInput,
  AnnouncementRecord,
  AnnouncementsQuery,
} from "./announcements-type";

/** The announcements API calls (`/announcements`, staff only), reached through
 * `Services.announcements.*`. */

export async function listAnnouncements(
  query: AnnouncementsQuery = {},
): Promise<Page<AnnouncementRecord>> {
  return fetchPage<AnnouncementRecord>(apiClient, endpoints.announcements.list, {
    query: toAnnouncementsQueryParams(query),
  });
}

export async function fetchAnnouncement(id: string): Promise<AnnouncementRecord> {
  const { data } = await apiClient.get<AnnouncementRecord>(endpoints.announcements.detail(id));
  return data;
}

/** Saves a draft (`communication.announcement.create`). */
export async function createAnnouncement(input: AnnouncementInput): Promise<AnnouncementRecord> {
  const { data } = await apiClient.post<AnnouncementRecord>(endpoints.announcements.list, input);
  return data;
}

/** Edits a draft or scheduled announcement (`.update`); any other status is a 422. */
export async function updateAnnouncement(
  id: string,
  input: Partial<AnnouncementInput>,
): Promise<AnnouncementRecord> {
  const { data } = await apiClient.patch<AnnouncementRecord>(
    endpoints.announcements.detail(id),
    withoutUndefined(input),
  );
  return data;
}

/** Deletes a draft (`.delete`); any other status is a 422. */
export async function deleteAnnouncement(id: string): Promise<void> {
  await apiClient.delete(endpoints.announcements.detail(id));
}

/** Publishes now and notifies the audience (`.publish`); an empty audience is a 422. */
export async function publishAnnouncement(id: string): Promise<AnnouncementRecord> {
  const { data } = await apiClient.post<AnnouncementRecord>(endpoints.announcements.publish(id));
  return data;
}
