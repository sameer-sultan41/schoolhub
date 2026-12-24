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
  {
    href: Paths.HR_APPROVALS,
    labelKey: "nav.approvals",
    menuTitle: "Approvals",
    // A `reports_to` manager decides with `.create` alone; HR overrides with `.manage`.
    permission: ["hr.leave-request.approve", "hr.leave-request.create", "hr.leave-request.manage"],
  },
  {
    href: Paths.HR_BALANCES,
    labelKey: "nav.balances",
    menuTitle: "Leave balances",
    // The `hr.year-close` notice links here; the wide read, `:adjust` and year close share this key.
    permission: "hr.leave-balance.update",
  },
  {
    href: Paths.HR_LEAVE_TYPES,
    labelKey: "nav.leaveTypes",
    menuTitle: "Leave types",
    permission: ["hr.leave-type.create", "hr.leave-type.update", "hr.leave-type.delete"],
  },
  {
    href: Paths.HR_LEAVE_POLICIES,
    labelKey: "nav.leavePolicies",
    menuTitle: "Leave policies",
    permission: ["hr.leave-policy.create", "hr.leave-policy.update"],
  },
  {
    href: Paths.HR_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "HR reports",
    // Running a report; exporting and the AI summary need their own keys on top.
    permission: "hr.report.view",
  },
  {
    href: Paths.HR_LOP,
    labelKey: "nav.lop",
    menuTitle: "Loss of pay",
    permission: "hr.report.view",
  },
  {
    href: Paths.HR_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "HR settings",
    // Every staff role reads the settings; the screen is for the two that write them.
    permission: ["hr.settings.update", "school.settings.update"],
  },
] as const satisfies readonly ModuleSection[];
