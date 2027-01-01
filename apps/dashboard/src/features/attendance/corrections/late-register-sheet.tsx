"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetFooter,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { AttendanceStatusBadge } from "@/features/attendance/attendance-status";
import { useLateRegisterName } from "@/features/attendance/corrections/late-register-columns";
import { LateRegisterCounts } from "@/features/attendance/corrections/late-register-counts";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import {
  Services,
  type CorrectionAction,
  type LateRegisterDetail,
  type LateRegisterRecord,
} from "@/services";
import {
  LATE_REGISTERS_DETAIL_RESOURCE,
  LATE_REGISTERS_QUERY_MODULE,
} from "@/services/modules/late-registers/late-registers-constant";
import { toShortTime } from "@/services/modules/periods/periods-helper";

export interface LateRegisterSheetProps {
  record: LateRegisterRecord;
  onOpenChange: (open: boolean) => void;
  /** Set when the viewer may decide this register. */
  onDecide?: (record: LateRegisterRecord, action: CorrectionAction) => void;
}

/** One late register in full: who sent it and why, and every student's mark. */
export function LateRegisterSheet({ record, onOpenChange, onDecide }: LateRegisterSheetProps) {
  const t = useTranslations("attendance");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const nameOf = useLateRegisterName();
  const query = useQuery({
    queryKey: queryKeys.detail(
      LATE_REGISTERS_QUERY_MODULE,
      LATE_REGISTERS_DETAIL_RESOURCE,
      record.id,
    ),
    queryFn: () => Services.lateRegisters.fetchLateRegister(record.id),
  });

  function marks() {
    if (query.data) return <LateRegisterEntries entries={query.data.entries} />;
    if (query.isError) {
      return (
        <LoadErrorCard
          message={t("lateRegisters.sheet.loadError")}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("lateRegisters.sheet.loading")}</span>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[440px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {nameOf(record)}
          </ResponsiveSheetTitle>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              {[formatDate(record.attendance_date, locale), record.period_name]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <RequestStatusBadge status={record.status} />
          </div>
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-5 px-6 py-5">
          <section className="space-y-1 text-sm">
            <p className="text-muted-foreground">
              {t("lateRegisters.sheet.sentBy", {
                name: record.requested_by_name ?? EMPTY_VALUE,
                date: formatDate(record.created_at, locale),
              })}
            </p>
            <p className="whitespace-pre-wrap text-foreground">{record.reason}</p>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">
              {t("lateRegisters.columns.marks")}
            </h3>
            <p className="text-sm text-muted-foreground">
              <LateRegisterCounts counts={record.counts} />
            </p>
            {marks()}
          </section>
        </ResponsiveSheetBody>
        {onDecide && (
          <ResponsiveSheetFooter className="border-t border-border px-6 py-4">
            <Button
              variant="outline"
              onClick={() => {
                onDecide(record, "reject");
              }}
            >
              {t("corrections.decision.reject.submit")}
            </Button>
            <Button
              onClick={() => {
                onDecide(record, "approve");
              }}
            >
              {t("corrections.decision.approve.submit")}
            </Button>
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}

function LateRegisterEntries({ entries }: { entries: LateRegisterDetail["entries"] }) {
  const t = useTranslations("attendance");

  return (
    <ul aria-label={t("register.listLabel")} className="divide-y divide-border">
      {entries.map((entry) => {
        const notes = [
          entry.check_in_time &&
            t("lateRegisters.sheet.in", { time: toShortTime(entry.check_in_time) }),
          entry.check_out_time &&
            t("lateRegisters.sheet.out", { time: toShortTime(entry.check_out_time) }),
          entry.remarks,
        ].filter(Boolean);
        return (
          <li key={entry.student_id} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0 text-sm">
              <p className="font-medium text-foreground">
                {entry.student_name ?? t("lateRegisters.sheet.deletedStudent")}
              </p>
              <p className="text-xs text-muted-foreground">{entry.admission_number}</p>
              {notes.length > 0 && (
                <p className="text-xs text-muted-foreground">{notes.join(" · ")}</p>
              )}
            </div>
            <AttendanceStatusBadge status={entry.status} />
          </li>
        );
      })}
    </ul>
  );
}
