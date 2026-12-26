import { redirect } from "next/navigation";
import { Paths } from "@/config/paths";
import { DEFAULT_TRANSPORT_REPORT_KIND } from "@/services/modules/transport/reports/transport-reports-constant";

// The section's tab and sidebar entry link here; each report has its own route.
export default function TransportReportsPage() {
  redirect(`${Paths.TRANSPORT_REPORTS}/${DEFAULT_TRANSPORT_REPORT_KIND}`);
}
