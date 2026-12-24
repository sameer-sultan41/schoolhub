"use client";

import { useMemo, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";

import { reportColumn as column } from "@/components/reports/report-column";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDecimal } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { AdmissionReportKind, AdmissionReportRowOf } from "@/services";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import {
  APPLICATION_STATUS_STYLE,
  CAMPAIGN_STATUS_STYLE,
  DECISION_OUTCOME_LABEL_KEY,
  DECISION_STATUS_STYLE,
  INTERVIEW_STATUS_STYLE,
  LEAD_STAGE_STYLE,
  type StatusStyle,
} from "@/features/admissions/admissions-labels";
import { FUNNEL_STAGE_LABEL_KEY } from "./report-labels";

/** Each kind's columns, typed on its own row. */
export type AdmissionReportColumns = {
  [K in AdmissionReportKind]: ColumnDef<AdmissionReportRowOf<K>>[];
};

/** A status the row carries as a plain string, as its badge; a blank (no interview, no
 * decision yet) is the empty mark. */
function badge(value: string, style: StatusStyle<string>): ReactNode {
  return value === "" ? EMPTY_VALUE : <AdmissionsStatusBadge status={value} style={style} />;
}

/** The columns of every admissions report. Rates are the server's percentages. */
export function useReportColumns(): AdmissionReportColumns {
  const t = useTranslations("admissions");
  const locale = useLocale();

  return useMemo(() => {
    const h = (key: string) => t(`reports.columns.${key}`);
    const rate = (value: string | null) =>
      value === null ? EMPTY_VALUE : t("reports.percent", { value: formatDecimal(locale, value) });
    const date = (value: string | null) => (value ? formatDate(value, locale) : EMPTY_VALUE);
    const count = (value: number | null) =>
      value === null ? EMPTY_VALUE : value.toLocaleString(locale);

    type Row<K extends AdmissionReportKind> = AdmissionReportRowOf<K>;
    return {
      funnel: [
        column<Row<"funnel">>("stage", h("stage"), (r) =>
          enumLabel(t, FUNNEL_STAGE_LABEL_KEY, r.stage),
        ),
        column<Row<"funnel">>("count", h("count"), (r) => count(r.count)),
        column<Row<"funnel">>("conversion", h("conversionRate"), (r) => rate(r.conversion_rate)),
        column<Row<"funnel">>("overall", h("overallRate"), (r) => rate(r.overall_rate)),
      ],
      "campaign-performance": [
        column<Row<"campaign-performance">>("campaign", h("campaign"), (r) => r.campaign_name),
        column<Row<"campaign-performance">>("session", h("session"), (r) => r.academic_session),
        column<Row<"campaign-performance">>("campus", h("campus"), (r) => r.campus || EMPTY_VALUE),
        column<Row<"campaign-performance">>("status", h("status"), (r) =>
          badge(r.status, CAMPAIGN_STATUS_STYLE),
        ),
        column<Row<"campaign-performance">>("enquiries", h("enquiries"), (r) => count(r.enquiries)),
        column<Row<"campaign-performance">>("leads", h("leads"), (r) => count(r.leads)),
        column<Row<"campaign-performance">>("applications", h("applications"), (r) =>
          count(r.applications),
        ),
        column<Row<"campaign-performance">>("interviewed", h("interviewed"), (r) =>
          count(r.interviewed),
        ),
        column<Row<"campaign-performance">>("accepted", h("accepted"), (r) => count(r.accepted)),
        column<Row<"campaign-performance">>("enrolled", h("enrolled"), (r) => count(r.enrolled)),
        column<Row<"campaign-performance">>("conversion", h("conversionRate"), (r) =>
          rate(r.conversion_rate),
        ),
        column<Row<"campaign-performance">>("seatsTarget", h("seatsTarget"), (r) =>
          count(r.seats_target),
        ),
        column<Row<"campaign-performance">>("seatsFilled", h("seatsFilled"), (r) =>
          count(r.seats_filled),
        ),
        column<Row<"campaign-performance">>("seatFill", h("seatFillRate"), (r) =>
          rate(r.seat_fill_rate),
        ),
      ],
      "lead-pipeline": [
        column<Row<"lead-pipeline">>("owner", h("owner"), (r) =>
          r.owner_id === null ? t("reports.unassigned") : r.owner_name,
        ),
        column<Row<"lead-pipeline">>("stage", h("stage"), (r) => badge(r.stage, LEAD_STAGE_STYLE)),
        column<Row<"lead-pipeline">>("leads", h("leads"), (r) => count(r.leads)),
        column<Row<"lead-pipeline">>("overdue", h("overdueFollowUps"), (r) =>
          count(r.overdue_follow_ups),
        ),
      ],
      "application-register": [
        column<Row<"application-register">>("number", h("applicationNo"), (r) => r.application_no),
        column<Row<"application-register">>("applicant", h("applicant"), (r) => r.applicant_name),
        column<Row<"application-register">>("guardian", h("guardian"), (r) => r.guardian_name),
        column<Row<"application-register">>("phone", h("guardianPhone"), (r) => r.guardian_phone),
        column<Row<"application-register">>("campaign", h("campaign"), (r) => r.campaign_name),
        column<Row<"application-register">>("class", h("class"), (r) => r.class_name),
        column<Row<"application-register">>("campus", h("campus"), (r) => r.campus || EMPTY_VALUE),
        column<Row<"application-register">>("status", h("status"), (r) =>
          badge(r.status, APPLICATION_STATUS_STYLE),
        ),
        column<Row<"application-register">>("submitted", h("submitted"), (r) =>
          date(r.submitted_at),
        ),
        column<Row<"application-register">>("verified", h("documentsVerified"), (r) =>
          count(r.documents_verified),
        ),
        column<Row<"application-register">>("pending", h("documentsPending"), (r) =>
          count(r.documents_pending),
        ),
        column<Row<"application-register">>("rejected", h("documentsRejected"), (r) =>
          count(r.documents_rejected),
        ),
        column<Row<"application-register">>("interview", h("interview"), (r) =>
          badge(r.interview_status, INTERVIEW_STATUS_STYLE),
        ),
        column<Row<"application-register">>("score", h("interviewScore"), (r) =>
          r.interview_score === null ? EMPTY_VALUE : formatDecimal(locale, r.interview_score),
        ),
        column<Row<"application-register">>("decision", h("decision"), (r) =>
          r.decision === ""
            ? EMPTY_VALUE
            : enumLabel<string>(t, DECISION_OUTCOME_LABEL_KEY, r.decision),
        ),
        column<Row<"application-register">>("decisionStatus", h("decisionStatus"), (r) =>
          badge(r.decision_status, DECISION_STATUS_STYLE),
        ),
        column<Row<"application-register">>("offerExpires", h("offerExpires"), (r) =>
          date(r.offer_expires_at),
        ),
      ],
      "interview-outcomes": [
        column<Row<"interview-outcomes">>("date", h("date"), (r) => date(r.date)),
        column<Row<"interview-outcomes">>(
          "interviewer",
          h("interviewer"),
          (r) => r.interviewer_name,
        ),
        column<Row<"interview-outcomes">>("scheduled", h("scheduled"), (r) => count(r.scheduled)),
        column<Row<"interview-outcomes">>("completed", h("completed"), (r) => count(r.completed)),
        column<Row<"interview-outcomes">>("noShow", h("noShow"), (r) => count(r.no_show)),
        column<Row<"interview-outcomes">>("canceled", h("canceled"), (r) => count(r.canceled)),
        column<Row<"interview-outcomes">>("recommended", h("recommended"), (r) =>
          count(r.recommended),
        ),
        column<Row<"interview-outcomes">>("score", h("averageScore"), (r) =>
          r.average_score === null ? EMPTY_VALUE : formatDecimal(locale, r.average_score),
        ),
      ],
      waitlist: [
        column<Row<"waitlist">>("campaign", h("campaign"), (r) => r.campaign_name),
        column<Row<"waitlist">>("class", h("class"), (r) => r.class_name),
        column<Row<"waitlist">>("position", h("position"), (r) => count(r.waitlist_position)),
        column<Row<"waitlist">>("number", h("applicationNo"), (r) => r.application_no),
        column<Row<"waitlist">>("applicant", h("applicant"), (r) => r.applicant_name),
        column<Row<"waitlist">>("waitlisted", h("waitlisted"), (r) => date(r.waitlisted_at)),
        column<Row<"waitlist">>("lapsed", h("offersLapsed"), (r) =>
          count(r.offers_lapsed_in_class),
        ),
        column<Row<"waitlist">>("lastLapsed", h("lastLapsedOffer"), (r) =>
          date(r.last_lapsed_offer_expired_at),
        ),
      ],
    };
  }, [t, locale]);
}
