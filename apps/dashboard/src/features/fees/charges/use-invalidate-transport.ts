import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { TRANSPORT_REPORTS_QUERY_MODULE } from "@/services/modules/transport/reports/transport-reports-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

/** Marks transport's reads stale after a charge is billed or waived, its reports included: the
 * reconciliation report says what each month's charge came to. */
export function useInvalidateTransport() {
  const invalidateTransport = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const invalidateReports = useInvalidateModule(TRANSPORT_REPORTS_QUERY_MODULE);

  return () => {
    invalidateTransport();
    invalidateReports();
  };
}
