import { useInvalidateTransport } from "@/features/fees/charges/use-invalidate-transport";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { FINES_QUERY_MODULE } from "@/services/modules/fines/fines-constant";
import { STUDENT_CHARGES_QUERY_MODULE } from "@/services/modules/student-charges/student-charges-constant";

/** Marks stale what an invoice bills when it is issued and releases when it is cancelled: student
 * charges, fines, and transport's reports on them. */
export function useInvalidateBilledItems() {
  const invalidateCharges = useInvalidateModule(STUDENT_CHARGES_QUERY_MODULE);
  const invalidateFines = useInvalidateModule(FINES_QUERY_MODULE);
  const invalidateTransport = useInvalidateTransport();

  return () => {
    invalidateCharges();
    invalidateFines();
    invalidateTransport();
  };
}
