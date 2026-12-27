import type { ReportDeliveryRecord } from "@/services";

export const DELIVERY_ID = "99999999-1111-4111-8111-111111111111";

/** A delivery with its file, its dates fixed, as `/report-deliveries/{id}` answers it. */
export function reportDelivery(
  overrides: Partial<ReportDeliveryRecord> = {},
): ReportDeliveryRecord {
  return {
    id: DELIVERY_ID,
    report_key: "fees.collection-by-method",
    report_name: "December collection",
    local_date: "2026-12-21",
    config: {
      filters: { campus: null },
      period: { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" },
    },
    status: "delivered",
    file: "ready",
    delivered_at: "2026-12-21T02:31:00Z",
    ...overrides,
  };
}
