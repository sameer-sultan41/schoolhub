import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import { REPORT_RUN_KEY, REPORT_SCHEDULE_KEYS, SAVED_REPORT_KEYS } from "./reporting-permissions";

/** The one list of Reports sections, in tab order: the tabs and the sidebar's children derive
 * from it. */
export const REPORTING_SECTIONS = [
  {
    href: Paths.REPORTS,
    labelKey: "nav.catalog",
    menuTitle: "All reports",
    permission: REPORT_RUN_KEY,
  },
  {
    href: Paths.REPORTS_SAVED,
    labelKey: "nav.saved",
    menuTitle: "Saved reports",
    permission: SAVED_REPORT_KEYS.view,
  },
  {
    href: Paths.REPORTS_SCHEDULES,
    labelKey: "nav.schedules",
    menuTitle: "Schedules",
    permission: REPORT_SCHEDULE_KEYS.view,
  },
] as const satisfies readonly ModuleSection[];
