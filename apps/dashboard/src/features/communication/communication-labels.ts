import type {
  AnnouncementStatus,
  CommunicationAudienceType,
  NoticeStatus,
  NoticeType,
} from "@/services";

/**
 * Each Communication enum's message key in the `communication` namespace, and a status's badge
 * variant. Exhaustive records (L32): a value the generated enum gains fails to compile here
 * until labelled.
 */

export type CommunicationBadgeVariant = "secondary" | "info" | "success" | "warning" | "outline";

export const ANNOUNCEMENT_STATUS_LABEL_KEY: Record<AnnouncementStatus, string> = {
  draft: "status.draft",
  scheduled: "status.scheduled",
  published: "status.published",
  archived: "status.archived",
};

export const NOTICE_STATUS_LABEL_KEY: Record<NoticeStatus, string> = {
  draft: "status.draft",
  pending_approval: "status.pending_approval",
  published: "status.published",
  archived: "status.archived",
};

/** Draft neutral, waiting amber, published green, archived muted (D6). */
export const ANNOUNCEMENT_STATUS_BADGE: Record<AnnouncementStatus, CommunicationBadgeVariant> = {
  draft: "secondary",
  scheduled: "info",
  published: "success",
  archived: "outline",
};

export const NOTICE_STATUS_BADGE: Record<NoticeStatus, CommunicationBadgeVariant> = {
  draft: "secondary",
  pending_approval: "warning",
  published: "success",
  archived: "outline",
};

export const NOTICE_TYPE_LABEL_KEY: Record<NoticeType, string> = {
  general: "notices.type.general",
  circular: "notices.type.circular",
  event: "notices.type.event",
  urgent: "notices.type.urgent",
};

/** The audience filter's option labels (a filter names a kind, not a record's own classes). */
export const AUDIENCE_FILTER_LABEL_KEY: Record<CommunicationAudienceType, string> = {
  all: "audience.filter.all",
  staff: "audience.filter.staff",
  students: "audience.filter.students",
  guardians: "audience.filter.guardians",
  class: "audience.filter.class",
  section: "audience.filter.section",
  custom: "audience.filter.custom",
};
