import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import { REPORT_RUN_KEY } from "./reporting-permissions";

/** The one list of Reports sections, in tab order: the tabs and the sidebar's children derive
 * from it. */
export const REPORTING_SECTIONS = [
  {
    href: Paths.REPORTS,
    labelKey: "nav.catalog",
    menuTitle: "All reports",
    permission: REPORT_RUN_KEY,
  },
] as const satisfies readonly ModuleSection[];
