import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";

/**
 * The one list of Certificates sections, in tab order: tabs, the `/certificates` landing and the
 * sidebar's children all derive from it. The API also refuses every certificates route while
 * `module.certificates` is off.
 */
export const CERTIFICATES_SECTIONS = [
  {
    href: Paths.CERTIFICATES_DOCUMENTS,
    labelKey: "nav.documents",
    menuTitle: "Documents",
    permission: "certificates.document.view",
  },
  {
    href: Paths.CERTIFICATES_APPROVALS,
    labelKey: "nav.approvals",
    menuTitle: "Approvals",
    permission: "certificates.certificate.approve",
  },
  {
    href: Paths.CERTIFICATES_REGISTRY,
    labelKey: "nav.registry",
    menuTitle: "Registry",
    permission: "certificates.document.view",
  },
  {
    href: Paths.CERTIFICATES_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "Reports",
    // Each report has its own key; any one of them opens the section.
    permission: [
      "certificates.certificate.export",
      "certificates.certificate.approve",
      "certificates.revocation.view",
    ],
  },
  {
    href: Paths.CERTIFICATES_TEMPLATES,
    labelKey: "nav.templates",
    menuTitle: "Templates",
    permission: "certificates.template.view",
  },
  {
    href: Paths.CERTIFICATES_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "Settings",
    permission: "school.settings.view",
  },
] as const satisfies readonly ModuleSection[];
