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
  {
    href: Paths.ADMISSIONS_ENQUIRIES,
    labelKey: "nav.enquiries",
    menuTitle: "Enquiries",
    permission: "admissions.enquiry.view",
  },
  {
    href: Paths.ADMISSIONS_LEADS,
    labelKey: "nav.leads",
    menuTitle: "Leads",
    permission: "admissions.lead.view",
  },
  {
    href: Paths.ADMISSIONS_APPLICATIONS,
    labelKey: "nav.applications",
    menuTitle: "Applications",
    permission: "admissions.application.view",
  },
  {
    href: Paths.ADMISSIONS_INTERVIEWS,
    labelKey: "nav.interviews",
    menuTitle: "Interviews",
    permission: "admissions.interview.view",
  },
  {
    href: Paths.ADMISSIONS_DECISIONS,
    labelKey: "nav.decisions",
    menuTitle: "Decisions",
    permission: "admissions.decision.view",
  },
  {
    href: Paths.ADMISSIONS_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "Reports",
    permission: "admissions.report.view",
  },
] as const satisfies readonly ModuleSection[];
