import type { HomeTile, HomeTileReading } from "@/services";

/** Tiles and their figures as `/dashboards/home` answers them. */

export const attendanceToday: HomeTile = {
  key: "attendance.today",
  title: "Attendance today",
  report_key: "attendance.class-summary",
  report_period: "today",
};

export const feesCollected: HomeTile = {
  key: "fees.collected-this-month",
  title: "Fees collected this month",
  report_key: "fees.collection-by-day",
  report_period: "this_month",
};

export const libraryOverdue: HomeTile = {
  key: "library.overdue",
  title: "Overdue books",
  report_key: "library.overdue",
  report_period: null,
};

const AS_OF = "2026-12-26";

/** `absenceRate` is null before the first register of the day. */
export function attendanceReading(absenceRate: string | null = "4.50"): HomeTileReading {
  return {
    key: "attendance.today",
    as_of: AS_OF,
    figures: [
      { key: "absence_rate", kind: "percent", value: absenceRate },
      { key: "unmarked_registers", kind: "integer", value: "3" },
    ],
  };
}

export function feesReading(total = "125000.50"): HomeTileReading {
  return {
    key: "fees.collected-this-month",
    as_of: AS_OF,
    figures: [{ key: "total", kind: "money", value: total }],
  };
}

export function overdueReading(count = "0"): HomeTileReading {
  return {
    key: "library.overdue",
    as_of: AS_OF,
    figures: [{ key: "overdue_loans", kind: "integer", value: count }],
  };
}
