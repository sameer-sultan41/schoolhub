import { redirect } from "next/navigation";
import { Paths } from "@/config/paths";
import { DEFAULT_HR_REPORT_KIND } from "@/services/modules/hr-reports/hr-reports-constant";

// The section's tab and sidebar entry link here; each report has its own route.
export default function HrReportsPage() {
  redirect(`${Paths.HR_REPORTS}/${DEFAULT_HR_REPORT_KIND}`);
}
