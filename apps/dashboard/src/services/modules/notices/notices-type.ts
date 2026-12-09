import type { ApiSchemas } from "@schoolhub/api-client";

export type NoticeRecord = ApiSchemas["Notice"];
export type PortalNoticeRecord = ApiSchemas["PortalNotice"];
/** `/notices` answers the staff shape or the portal shape, by caller. */
export type NoticeRead = ApiSchemas["NoticeRead"];
export type NoticeType = ApiSchemas["NoticeTypeEnum"];
export type NoticeStatus = ApiSchemas["NoticeStatusEnum"];

/** A guardian may filter on `noticeType` and `requiresAcknowledgment` only; staff on all. */
export interface NoticesQuery {
  status?: NoticeStatus;
  noticeType?: NoticeType;
  requiresAcknowledgment?: boolean;
  search?: string;
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}

/** The fields the staff form writes; `publish_at` and `attachments` are not offered (G3). */
export type NoticeInput = Pick<NoticeRecord, "title" | "body"> &
  Partial<
    Pick<
      NoticeRecord,
      | "notice_type"
      | "audience_type"
      | "audience_filter"
      | "requires_acknowledgment"
      | "valid_until"
      | "show_on_website"
    >
  >;
