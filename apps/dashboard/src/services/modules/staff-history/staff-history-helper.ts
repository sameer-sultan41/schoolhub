import type { StaffHistoryEvent, StaffHistoryReportRow } from "./staff-history-type";

/** The staff-history module's pure helpers. */

/**
 * A `staff-history` report row as the timeline's event. The report builds its rows with the
 * same `timeline()` as `GET /staff/{id}/history` (`reports/builders.py`), so `detail` has that
 * event's shape; the schema types it `unknown` because the row serializer is not polymorphic.
 */
export function historyRowToEvent(row: StaffHistoryReportRow): StaffHistoryEvent {
  return { kind: row.event, date: row.date, detail: row.detail } as StaffHistoryEvent;
}
