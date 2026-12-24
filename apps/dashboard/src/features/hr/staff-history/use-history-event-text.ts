"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";

import { formatDate } from "@/lib/helpers";
import type { StaffHistoryEvent } from "@/services";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";

export interface HistoryEventText {
  title: string;
  description: string;
}

/** Joins the parts of a description that are present. */
function joinParts(parts: readonly (string | null | undefined)[]): string {
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

/**
 * A history event's title and one-line description, shared by the staff sheet's timeline and the
 * staff-history report's columns.
 */
export function useHistoryEventText(): (event: StaffHistoryEvent) => HistoryEventText {
  const t = useTranslations("hr.staffHistory");
  const tStaff = useTranslations("staff");
  const locale = useLocale();

  return useCallback(
    (event: StaffHistoryEvent): HistoryEventText => {
      const title = t(`events.${event.kind}`);
      switch (event.kind) {
        case "joined":
          return {
            title,
            description: t("joined", { number: event.detail.employee_number }),
          };
        case "designation_changed":
        case "department_changed":
          return {
            title,
            description: t("changed", {
              from: event.detail.from_name ?? t("none"),
              to: event.detail.to_name ?? t("none"),
            }),
          };
        case "qualification_added":
          return {
            title,
            description: joinParts([
              event.detail.title,
              tStaff(`qualifications.type.${event.detail.qualification_type}`),
              event.detail.institution,
              event.detail.year_awarded === null ? null : String(event.detail.year_awarded),
            ]),
          };
        case "document_added":
          return {
            title,
            description: joinParts([
              event.detail.title,
              event.detail.expires_at
                ? t("expires", { date: formatDate(event.detail.expires_at, locale) })
                : null,
            ]),
          };
        case "leave_approved":
          return {
            title,
            description: t("leave", {
              type: event.detail.leave_type_name,
              days: formatLeaveDays(event.detail.days_count, locale),
              start: formatDate(event.detail.start_date, locale),
              end: formatDate(event.detail.end_date, locale),
            }),
          };
        case "attendance_month":
          return {
            title,
            description: t("attendance", {
              present: event.detail.present,
              absent: event.detail.absent,
              late: event.detail.late,
              halfDay: event.detail.half_day,
              onLeave: event.detail.on_leave,
            }),
          };
        case "exited":
          return {
            title,
            description: joinParts([
              tStaff(`employmentStatus.${event.detail.employment_status}`),
              event.detail.reason,
            ]),
          };
      }
    },
    [t, tStaff, locale],
  );
}
