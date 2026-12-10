import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of Admissions sections, in tab order: tabs, the `/admissions` landing and the
 * sidebar's children all derive from it. Each is gated on its list's read key (module doc §4).
 */
export const ADMISSIONS_SECTIONS = [
  {
    href: Paths.ADMISSIONS_CAMPAIGNS,
    labelKey: "nav.campaigns",
    menuTitle: "Campaigns",
    permission: "admissions.campaign.view",
  },
] as const satisfies readonly ModuleSection[];
