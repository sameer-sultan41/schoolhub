import type {
  LibraryAgeingBucket,
  LibraryPersonType,
  LibraryReportKind,
  LibraryUtilizationView,
} from "@/services";

/** Message keys in the `library` namespace. Exhaustive records: a value the API gains fails to
 * compile here until it is labelled. */
export const REPORT_KIND_LABEL_KEY: Readonly<Record<LibraryReportKind, string>> = {
  circulation: "reports.kinds.circulation",
  overdue: "reports.kinds.overdue",
  utilization: "reports.kinds.utilization",
  "stock-audit": "reports.kinds.stockAudit",
};

export const MEMBER_TYPE_LABEL_KEY: Readonly<Record<LibraryPersonType, string>> = {
  student: "reports.memberTypes.student",
  staff: "reports.memberTypes.staff",
};

export const UTILIZATION_VIEW_LABEL_KEY: Readonly<Record<LibraryUtilizationView, string>> = {
  most_issued: "reports.views.mostIssued",
  least_issued: "reports.views.leastIssued",
  idle: "reports.views.idle",
};

export const AGEING_LABEL_KEY: Readonly<Record<LibraryAgeingBucket, string>> = {
  days_1_7: "reports.ageing.days1To7",
  days_8_30: "reports.ageing.days8To30",
  days_31_plus: "reports.ageing.days31Plus",
};
