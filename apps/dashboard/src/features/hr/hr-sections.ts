import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of HR sections, in tab order: tabs, the `/hr` landing and the sidebar's children
 * all derive from it. Each is gated on the key its screen needs (`hr-leave.md` §4); the API
 * also refuses every HR route while `module.hr` or `module.attendance` is off.
 */
export const HR_SECTIONS = [
  {
    href: Paths.HR_MY_LEAVE,
    labelKey: "nav.myLeave",
    menuTitle: "My leave",
    // Every staff role holds it: one's own requests, balances and a new request.
    permission: "hr.leave-request.create",
  },
] as const satisfies readonly ModuleSection[];
