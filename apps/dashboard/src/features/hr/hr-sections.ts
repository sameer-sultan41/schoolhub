import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of HR sections, in tab order: tabs, the `/hr` landing and the sidebar's children
 * all derive from it. Each tab is gated on the keys its screen needs (`hr-leave.md` §4).
 */
export const HR_SECTIONS = [
  {
    href: Paths.HR_APPROVALS,
    labelKey: "nav.approvals",
    menuTitle: "Approvals",
    // A `reports_to` manager decides with `.create` alone; HR overrides with `.manage`.
    permission: ["hr.leave-request.approve", "hr.leave-request.create", "hr.leave-request.manage"],
  },
] as const satisfies readonly ModuleSection[];
