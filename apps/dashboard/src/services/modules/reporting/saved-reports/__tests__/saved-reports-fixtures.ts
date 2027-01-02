import type { SavedReportRecord } from "@/services";

export const SAVED_REPORT_ID = "aaaaaaaa-1111-4111-8111-111111111111";
export const PRINCIPAL_ROLE_ID = "bbbbbbbb-1111-4111-8111-111111111111";

/** An aging report saved while it still took a date. */
export function oldAgingReport(): SavedReportRecord {
  return savedReport({
    id: "aaaaaaaa-2222-4222-8222-222222222222",
    name: "Balances in March",
    report_key: "fees.outstanding-aging",
    config: { filters: {}, period: { name: "custom", date: "2026-03-31" } },
  });
}

/** The viewer's own private report, as `/saved-reports` answers it. */
export function savedReport(overrides: Partial<SavedReportRecord> = {}): SavedReportRecord {
  return {
    id: SAVED_REPORT_ID,
    name: "December collection",
    report_key: "fees.collection-by-method",
    config: { filters: {}, period: { name: "this_month" } },
    visibility: "private",
    shared_role_id: null,
    shared_role_name: null,
    owner_name: "Test User",
    is_own: true,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}
