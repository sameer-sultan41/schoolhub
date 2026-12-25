import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import {
  CERTIFICATE_REPORT_CONFIG,
  CERTIFICATE_REPORT_KINDS,
} from "@/services/modules/certificate-reports/certificate-reports-constant";

/** The four reports, each on its own key: `/certificates/reports` sends the viewer to the first
 * one they may open. */
export const CERTIFICATE_REPORT_SECTIONS: readonly ModuleSection[] = CERTIFICATE_REPORT_KINDS.map(
  (kind) => ({
    href: `${Paths.CERTIFICATES_REPORTS}/${kind}`,
    labelKey: `reports.kinds.${kind}`,
    menuTitle: kind,
    permission: CERTIFICATE_REPORT_CONFIG[kind].permission,
  }),
);
