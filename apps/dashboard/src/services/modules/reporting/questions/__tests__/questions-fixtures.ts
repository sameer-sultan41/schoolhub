import type { ReportAnswer } from "@/services";
import { byMethodRun } from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";

/** An answer that ran `fees.collection-by-method` for last month. */
export function reportAnswer(overrides: Partial<ReportAnswer> = {}): ReportAnswer {
  return {
    resolved: {
      report_key: "fees.collection-by-method",
      filters: {},
      period: { name: "last_month" },
      compare: null,
    },
    result: byMethodRun(),
    suggestions: [],
    isAnswered: true,
    budgetWarning: false,
    ...overrides,
  };
}

/** The same report, held back: the question named a campus nobody could match. */
export function heldAnswer(): ReportAnswer {
  return reportAnswer({
    resolved: {
      report_key: "fees.collection-by-method",
      filters: { campus: null },
      period: { name: "last_month" },
      compare: null,
    },
    result: null,
  });
}

export function noReport(overrides: Partial<ReportAnswer> = {}): ReportAnswer {
  return reportAnswer({
    resolved: null,
    result: null,
    suggestions: ["fees.collection-by-method", "exams.grade-distribution"],
    ...overrides,
  });
}
