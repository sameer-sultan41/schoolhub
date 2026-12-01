/**
 * The communication modules' type re-exports, behind `@/services` (re-exported by `./index`).
 * Split from `./types` so both stay under the 400-line cap.
 */

export type {
  NotificationCategory,
  NotificationPriority,
  NotificationRecord,
  NotificationsQuery,
} from "./modules/notifications";
export type {
  NoticeInput,
  NoticeRead,
  NoticeRecord,
  NoticeStatus,
  NoticeType,
  PortalNoticeRecord,
} from "./modules/notices";
export type {
  AnnouncementInput,
  AnnouncementRecord,
  AnnouncementStatus,
  AudienceFilter,
  CommunicationAudienceType,
} from "./modules/announcements";
export type {
  NotificationChannel,
  NotificationPreferenceRow,
} from "./modules/notification-preferences";
