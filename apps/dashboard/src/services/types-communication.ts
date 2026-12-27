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
  NoticesQuery,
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
export type {
  PlatformTemplate,
  SmsSegments,
  TemplateChannel,
  TemplateOverrideInput,
  TemplateOverrideRecord,
  TemplateOverrideUpdate,
  TemplatePreview,
} from "./modules/notification-templates";
export type {
  DeliveryChannel,
  DeliveryGroupBy,
  DeliveryLogRecord,
  DeliveryLogRow,
  DeliveryLogsFilters,
  DeliveryLogsQuery,
  DeliveryStatus,
  DeliverySummaryRow,
} from "./modules/delivery-logs";
