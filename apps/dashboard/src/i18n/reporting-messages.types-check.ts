import type { ApiSchemas } from "@schoolhub/api-client";

import type {
  HomeTileFigure,
  HomeTileKey,
  ReportArea,
  ReportColumnKey,
  ReportComparisonName,
  ReportKey,
  ReportPeriodName,
} from "@/services";
import type * as EnMessages from "../../messages/en.json";

/**
 * Compile-time-only, like `messages.types-check.ts` (which holds ur.json to en.json): fails `tsc`
 * when the API adds a report, a column, a period or an enum value the `reporting` messages do not
 * name. Never imported by anything.
 */
type Enum<Name extends keyof ApiSchemas> = Extract<ApiSchemas[Name], string>;

/** Every enum a report's `enum` column or filter takes its values from. */
type ReportValue =
  | Enum<"StageEnum">
  | Enum<"ApplicationStatusEnum">
  | Enum<"AdmissionCampaignStatusEnum">
  | Enum<"InterviewStatusEnum">
  | Enum<"AdmissionDecisionOutcomeEnum">
  | Enum<"AdmissionDecisionStatusEnum">
  | Enum<"EnquirySourceEnum">
  | Enum<"AttendanceStatusEnum">
  | Enum<"AttendanceCorrectionStatusEnum">
  | Enum<"DayPartEnum">
  | Enum<"CertificateCategoryEnum">
  | Enum<"IssuedCertificateStatusEnum">
  | Enum<"ResultOutcomeEnum">
  | Enum<"ResultStatusEnum">
  | Enum<"QuestionDifficultyEnum">
  | Enum<"PaymentMethodEnum">
  | Enum<"GrantTypeEnum">
  | Enum<"FeeGrantValueTypeEnum">
  | Enum<"FeeDiscountStatusEnum">
  | Enum<"ScholarshipStatusEnum">
  | Enum<"FineStatusEnum">
  | Enum<"ExpenseStatusEnum">
  | Enum<"LedgerAccountTypeEnum">
  | Enum<"HrReportExceptionEnum">
  | Enum<"AgeingBucketEnum">
  | Enum<"PersonTypeEnum">
  | Enum<"LibraryUtilizationViewEnum">
  | Enum<"AssetStatusEnum">
  | Enum<"AssetConditionEnum">
  | Enum<"PurchaseOrderStatusEnum">
  | Enum<"VehicleTypeEnum">
  | Enum<"VehicleOwnershipEnum">
  | Enum<"VehicleStatusEnum">
  | Enum<"RouteShiftEnum">
  | Enum<"ActiveStatusEnum">
  | Enum<"TransportReconciliationStateEnum">
  // The funnel's stages have no enum of their own.
  | "enquiry"
  | "lead"
  | "application"
  | "interviewed";

/** Report keys hold a dot, so their messages nest: `reports.<area>.<report>`. */
type ReportTexts = {
  [Area in ReportArea]: {
    [Key in ReportKey as Key extends `${Area}.${infer Name}` ? Name : never]: {
      title: string;
      description: string;
    };
  };
};

type AreaOf<Key extends string> = Key extends `${infer Area}.${string}` ? Area : never;
/** Tile keys nest the same way: `today.tiles.<area>.<tile>`. */
type TileTexts = {
  [Area in AreaOf<HomeTileKey>]: {
    [Key in HomeTileKey as Key extends `${Area}.${infer Name}` ? Name : never]: string;
  };
};

interface ReportingMessages {
  areas: Record<ReportArea | "other", string>;
  reports: ReportTexts;
  columns: Record<ReportColumnKey, string>;
  values: Record<ReportValue, string>;
  periods: Record<ReportPeriodName, string>;
  comparisons: Record<ReportComparisonName | "none", string>;
  saved: { visibility: Record<Enum<"ReportVisibilityEnum">, string> };
  schedules: {
    frequency: Record<Enum<"ReportScheduleFrequencyEnum">, string>;
    timing: Record<Enum<"ReportScheduleFrequencyEnum">, string>;
    runStatus: Record<Enum<"ReportScheduleRunStatusEnum">, string>;
    deliveryStatus: Record<Enum<"ReportDeliveryStatusEnum">, string>;
    reasons: Record<Enum<"ReportResultReasonEnum">, string>;
    pausedReasons: Record<Enum<"ReportSchedulePausedReasonEnum">, string>;
  };
  deliveries: { file: Record<Enum<"ReportFileStateEnum">, string> };
  today: { tiles: TileTexts; figures: Record<HomeTileFigure["key"], string> };
}

declare const enMessagesSample: typeof EnMessages;
const _reportingMessages: ReportingMessages = enMessagesSample.reporting;
void _reportingMessages;
