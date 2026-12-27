import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of Communication sections, in tab order: tabs, the `/communication` landing and
 * the sidebar's children all derive from it. Each tab is gated on the key its screen needs, so
 * a viewer lands on the first screen they may open.
 */
export const COMMUNICATION_SECTIONS = [
  {
    href: Paths.COMMUNICATION_MESSAGES,
    labelKey: "nav.messages",
    menuTitle: "Messages",
    permission: "communication.thread.view",
  },
  {
    href: Paths.COMMUNICATION_ANNOUNCEMENTS,
    labelKey: "nav.announcements",
    menuTitle: "Announcements",
    permission: "communication.announcement.view",
  },
  {
    href: Paths.COMMUNICATION_NOTICES,
    labelKey: "nav.notices",
    menuTitle: "Notices",
    permission: "communication.notice.view",
  },
  {
    // After Notices, so an approver still lands on the queue.
    href: Paths.COMMUNICATION_MY_NOTICES,
    labelKey: "nav.myNotices",
    menuTitle: "My notices",
    permission: "communication.received-notice.view",
  },
  {
    href: Paths.COMMUNICATION_BROADCAST,
    labelKey: "nav.broadcast",
    menuTitle: "Broadcast",
    permission: "communication.broadcast.send",
  },
  {
    href: Paths.COMMUNICATION_OVERSIGHT,
    labelKey: "nav.oversight",
    menuTitle: "Oversight",
    permission: "communication.thread.oversee",
  },
  {
    href: Paths.COMMUNICATION_DELIVERY,
    labelKey: "nav.delivery",
    menuTitle: "Delivery logs",
    permission: "communication.delivery-log.view",
  },
  {
    href: Paths.COMMUNICATION_TEMPLATES,
    labelKey: "nav.templates",
    menuTitle: "Templates",
    permission: "communication.template.view",
  },
  {
    href: Paths.COMMUNICATION_PREFERENCES,
    labelKey: "nav.preferences",
    menuTitle: "My notifications",
    permission: "communication.notification-preference.update",
  },
] as const satisfies readonly ModuleSection[];
