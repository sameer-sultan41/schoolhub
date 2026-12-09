import type { QueryParams } from "@schoolhub/api-client";
import { FILTER_ALL } from "@/lib/constants";
import { copyMappedFields } from "@/lib/helpers";
import {
  ANNOUNCEMENT_DELETABLE_STATUS,
  ANNOUNCEMENT_EDITABLE_STATUSES,
  ANNOUNCEMENT_STATUSES,
  ANNOUNCEMENT_UNPUBLISHABLE_STATUSES,
  ANNOUNCEMENTS_QUERY_FIELDS,
  AUDIENCE_FILTER_EVERYONE,
  COMMUNICATION_AUDIENCE_TYPES,
} from "./announcements-constant";
import type {
  AnnouncementRecord,
  AnnouncementStatus,
  AnnouncementsQuery,
  CommunicationAudienceType,
} from "./announcements-type";

/** The announcements module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toAnnouncementsQueryParams(query: AnnouncementsQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    ANNOUNCEMENTS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The status URL value -> the API's filter (`undefined` for "all"). */
export function announcementStatusFilter(value: string): AnnouncementStatus | undefined {
  return value === FILTER_ALL
    ? undefined
    : ANNOUNCEMENT_STATUSES.find((status) => status === value);
}

/** The audience URL value -> the API's filter: `""` is any audience, `everyone` is `all`. */
export function audienceTypeFilter(value: string): CommunicationAudienceType | undefined {
  if (value === AUDIENCE_FILTER_EVERYONE) return "all";
  return COMMUNICATION_AUDIENCE_TYPES.find((type) => type !== "all" && type === value);
}

export function canEditAnnouncement(record: Pick<AnnouncementRecord, "status">): boolean {
  return ANNOUNCEMENT_EDITABLE_STATUSES.includes(record.status);
}

export function canDeleteAnnouncement(record: Pick<AnnouncementRecord, "status">): boolean {
  return record.status === ANNOUNCEMENT_DELETABLE_STATUS;
}

export function canPublishAnnouncement(record: Pick<AnnouncementRecord, "status">): boolean {
  return !ANNOUNCEMENT_UNPUBLISHABLE_STATUSES.includes(record.status);
}
