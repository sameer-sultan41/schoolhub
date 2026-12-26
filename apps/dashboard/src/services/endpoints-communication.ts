/**
 * The communication module's endpoint paths (and the caller's notifications), spread into
 * `endpoints` (`./endpoints`); split out so that file stays under the 400-line cap.
 */
export const communicationEndpoints = {
  /** `/message-threads` (`apps/api/apps/communication/threads/urls.py`): the caller's inbox. `messages`
   * is nested under a thread; `markRead`/`close`/`reopen` are colon-actions on one thread. */
  messageThreads: {
    list: "/message-threads",
    detail: (id: string) => `/message-threads/${id}`,
    messages: (id: string) => `/message-threads/${id}/messages`,
    markRead: (id: string) => `/message-threads/${id}:mark-read`,
    close: (id: string) => `/message-threads/${id}:close`,
    reopen: (id: string) => `/message-threads/${id}:reopen`,
    recipients: "/message-threads/recipients",
    attachmentDownload: (id: string, fileId: string) =>
      `/message-threads/${id}/attachments/${fileId}:download`,
  },
  /** `/message-thread-oversight`: every alive thread in the tenant, read-only and audited. */
  threadOversight: {
    list: "/message-thread-oversight",
    detail: (id: string) => `/message-thread-oversight/${id}`,
    messages: (id: string) => `/message-thread-oversight/${id}/messages`,
    attachmentDownload: (id: string, fileId: string) =>
      `/message-thread-oversight/${id}/attachments/${fileId}:download`,
  },
  /** `GET /broadcasts:scope`, `POST /broadcasts:preview` and `POST /broadcasts:emergency`
   * (202 + job). */
  broadcasts: {
    scope: "/broadcasts:scope",
    preview: "/broadcasts:preview",
    emergency: "/broadcasts:emergency",
  },
  /** `/notifications`: the caller's own inbox; the actions are colon-actions
   * (`apps/api/core/notifications/urls.py`). */
  notifications: {
    list: "/notifications",
    markRead: (id: string) => `/notifications/${id}:mark-read`,
    markAllRead: "/notifications:mark-all-read",
    unreadCount: "/notifications:unread-count",
  },
  /** `/notification-preferences`: the caller's category x channel matrix (`GET`, `PATCH`). */
  notificationPreferences: {
    list: "/notification-preferences",
  },
  /** `/notices`: guardians read and acknowledge; staff run the lifecycle. The PDF is a nested path. */
  notices: {
    list: "/notices",
    detail: (id: string) => `/notices/${id}`,
    acknowledge: (id: string) => `/notices/${id}:acknowledge`,
    submit: (id: string) => `/notices/${id}:submit`,
    publish: (id: string) => `/notices/${id}:publish`,
    returnToDraft: (id: string) => `/notices/${id}:return-to-draft`,
    /** The notices sent to the caller. */
    mine: "/my-notices",
    mineDetail: (id: string) => `/my-notices/${id}`,
    download: (id: string) => `/notices/${id}/download`,
  },
  /** `/announcements`: staff draft, edit and delete a draft, and publish (`:publish`). */
  announcements: {
    list: "/announcements",
    detail: (id: string) => `/announcements/${id}`,
    publish: (id: string) => `/announcements/${id}:publish`,
  },
  /** `/notification-templates`: a tenant's overrides; `:defaults` lists the platform templates
   * (unpaginated), `:preview` renders a saved override with sample values. */
  notificationTemplates: {
    list: "/notification-templates",
    detail: (id: string) => `/notification-templates/${id}`,
    preview: (id: string) => `/notification-templates/${id}:preview`,
    defaults: "/notification-templates:defaults",
  },
  /** `/delivery-logs`: read-only. The list omits the rendered subject and body; `detail` has
   * them. `:summary` counts by `group_by`. */
  deliveryLogs: {
    list: "/delivery-logs",
    detail: (id: string) => `/delivery-logs/${id}`,
    summary: "/delivery-logs:summary",
  },
} as const;
