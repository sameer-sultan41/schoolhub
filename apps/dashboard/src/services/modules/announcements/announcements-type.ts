import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). */
export type AnnouncementRecord = ApiSchemas["Announcement"];
export type AnnouncementStatus = ApiSchemas["AnnouncementStatusEnum"];
export type CommunicationAudienceType = ApiSchemas["CommunicationAudienceTypeEnum"];
export type AudienceFilter = ApiSchemas["AudienceFilter"];

/** The fields the staff form writes; `publish_at` and `attachments` are not offered (G3). */
export type AnnouncementInput = Pick<AnnouncementRecord, "title" | "body"> &
  Partial<
    Pick<
      AnnouncementRecord,
      | "audience_type"
      | "audience_filter"
      | "campus_id"
      | "is_emergency"
      | "expires_at"
      | "show_on_website"
    >
  >;

export interface AnnouncementsQuery {
  status?: AnnouncementStatus;
  audienceType?: CommunicationAudienceType;
  campusId?: string;
  search?: string;
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}
