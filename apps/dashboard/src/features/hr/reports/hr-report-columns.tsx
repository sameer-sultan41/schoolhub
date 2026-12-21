"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "@schoolhub/ui";

import { reportColumn as column } from "@/components/reports/report-column";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { useHistoryEventText } from "@/features/hr/staff-history/use-history-event-text";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { HrReportKind, HrReportRowOf } from "@/services";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import { toShortTime } from "@/services/modules/periods/periods-helper";
import { historyRowToEvent } from "@/services/modules/staff-history/staff-history-helper";

/** Each kind's columns, typed on that kind's row. */
export type HrReportColumns = { [K in HrReportKind]: ColumnDef<HrReportRowOf<K>>[] };

/** The staff fields every report but the history and LOP carries. */
interface StaffRow {
  staff_name: string;
  employee_number: string;
  department_name: string | null;
}

/** The staff member, with the employee number under the name. */
function staffColumns<TRow extends StaffRow>(
  t: ReturnType<typeof useTranslations>,
): ColumnDef<TRow>[] {
  return [
    column<TRow>("staff", t("columns.staff"), (row) => (
      <span className="block">
        <span className="block">{row.staff_name}</span>
        <span className="block text-xs text-muted-foreground">{row.employee_number}</span>
      </span>
    )),
    column<TRow>(
      "department",
      t("columns.department"),
      (row) => row.department_name ?? EMPTY_VALUE,
    ),
  ];
}

/**
 * The report table's columns for every kind, each list typed on its kind's row, so a cell reads
 * only the fields its report sends. Built once per locale.
 */
export function useHrReportColumns(): HrReportColumns {
  const t = useTranslations("hr.reports");
  const tAttendance = useTranslations("attendance");
  const locale = useLocale();
  const eventText = useHistoryEventText();

  return useMemo<HrReportColumns>(() => {
    type Register = HrReportRowOf<"leave-register">;
    type Balance = HrReportRowOf<"leave-balance">;
    type Calendar = HrReportRowOf<"absence-calendar">;
    type Exception = HrReportRowOf<"attendance-exceptions">;
    type Lop = HrReportRowOf<"lop">;
    type History = HrReportRowOf<"staff-history">;
    const days = (value: string) => formatLeaveDays(value, locale);
    const range = (from: string, to: string) =>
      t("range", { from: formatDate(from, locale), to: formatDate(to, locale) });

    return {
      "leave-register": [
        ...staffColumns<Register>(t),
        column<Register>("leaveType", t("columns.leaveType"), (row) => (
          <span className="flex flex-wrap items-center gap-1.5">
            {row.leave_type_name}
            {!row.is_paid && (
              <Badge variant="warning" appearance="light">
                {t("unpaid")}
              </Badge>
            )}
          </span>
        )),
        column<Register>("dates", t("columns.dates"), (row) => range(row.start_date, row.end_date)),
        column<Register>("dayPart", t("columns.dayPart"), (row) =>
          tAttendance(`leave.dayPart.${row.day_part}`),
        ),
        column<Register>("days", t("columns.days"), (row) => days(row.days_count)),
        column<Register>("status", t("columns.status"), (row) => (
          <RequestStatusBadge status={row.status} />
        )),
        column<Register>("approvals", t("columns.approvals"), (row) =>
          row.approvals.length === 0 ? (
            EMPTY_VALUE
          ) : (
            <ul className="space-y-0.5 text-xs">
              {row.approvals.map((step) => (
                <li key={step.level}>
                  {t("approvalStep", {
                    level: step.level,
                    name: step.approver_name ?? EMPTY_VALUE,
                    decision: tAttendance(`requestStatus.${step.decision}`),
                  })}
                </li>
              ))}
            </ul>
          ),
        ),
      ],
      "leave-balance": [
        ...staffColumns<Balance>(t),
        column<Balance>("leaveType", t("columns.leaveType"), (row) => row.leave_type_name),
        column<Balance>("period", t("columns.period"), (row) =>
          range(row.period_start, row.period_end),
        ),
        column<Balance>("entitled", t("columns.entitled"), (row) => days(row.entitled_days)),
        column<Balance>("carried", t("columns.carriedForward"), (row) =>
          days(row.carried_forward_days),
        ),
        column<Balance>("adjustment", t("columns.adjustment"), (row) => days(row.adjustment_days)),
        column<Balance>("used", t("columns.used"), (row) => days(row.used_days)),
        column<Balance>("pending", t("columns.pending"), (row) => days(row.pending_days)),
        column<Balance>("available", t("columns.available"), (row) => (
          <span className="flex flex-wrap items-center gap-1.5">
            {days(row.available_days)}
            {row.overdrawn && (
              <Badge variant="destructive" appearance="light">
                {t("overdrawn")}
              </Badge>
            )}
          </span>
        )),
      ],
      "absence-calendar": [
        ...staffColumns<Calendar>(t),
        column<Calendar>("dates", t("columns.dates"), (row) => range(row.date_from, row.date_to)),
        column<Calendar>("daysOut", t("columns.daysOut"), (row) => days(row.days_out)),
        column<Calendar>("leaveTypes", t("columns.leaveTypes"), (row) => row.leave_types),
      ],
      "attendance-exceptions": [
        ...staffColumns<Exception>(t),
        column<Exception>("date", t("columns.date"), (row) => formatDate(row.date, locale)),
        column<Exception>("exception", t("columns.exception"), (row) =>
          t(`exceptions.${row.exception}`),
        ),
        column<Exception>("minutes", t("columns.minutes"), (row) => row.minutes ?? EMPTY_VALUE),
        column<Exception>("checkIn", t("columns.checkIn"), (row) =>
          row.check_in_time ? toShortTime(row.check_in_time) : EMPTY_VALUE,
        ),
        column<Exception>("checkOut", t("columns.checkOut"), (row) =>
          row.check_out_time ? toShortTime(row.check_out_time) : EMPTY_VALUE,
        ),
      ],
      lop: [
        column<Lop>("staff", t("columns.staff"), (row) => (
          <span className="block">
            <span className="block">{row.full_name}</span>
            <span className="block text-xs text-muted-foreground">{row.employee_number}</span>
          </span>
        )),
        column<Lop>("unpaidDays", t("columns.unpaidDays"), (row) => days(row.unpaid_days)),
        column<Lop>("requests", t("columns.requests"), (row) => row.request_ids.length),
      ],
      "staff-history": [
        column<History>("date", t("columns.date"), (row) => formatDate(row.date, locale)),
        column<History>(
          "event",
          t("columns.event"),
          (row) => eventText(historyRowToEvent(row)).title,
        ),
        column<History>(
          "detail",
          t("columns.detail"),
          (row) => eventText(historyRowToEvent(row)).description || EMPTY_VALUE,
        ),
      ],
    };
  }, [t, tAttendance, locale, eventText]);
}
