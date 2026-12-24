"use client";

import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@schoolhub/ui";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import {
  ENQUIRY_SOURCE_LABEL_KEY,
  ENQUIRY_STATUS_STYLE,
} from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { useClasses } from "@/hooks/use-reference-data";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { ENQUIRIES_RESOURCE } from "@/services/modules/admissions/enquiries/enquiries-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface EnquiryDetailSheetProps {
  enquiryId: string;
  onOpenChange: (open: boolean) => void;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words text-foreground">{children}</dd>
    </div>
  );
}

/**
 * One enquiry, read by id: the list's `?enquiry=` opens it, and the duplicate warning links to
 * it. The API answers 404 for an enquiry outside the caller's record scope, so that reads as
 * "not available", never as a record. Mounted by the table only while an id is in the URL.
 */
export function EnquiryDetailSheet({ enquiryId, onOpenChange }: EnquiryDetailSheetProps) {
  const t = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const classesQuery = useClasses();
  const classNames = useMemo(
    () => new Map((classesQuery.data ?? []).map((item) => [item.id, item.name])),
    [classesQuery.data],
  );

  const query = useQuery({
    queryKey: queryKeys.detail(ADMISSIONS_QUERY_MODULE, ENQUIRIES_RESOURCE, enquiryId),
    queryFn: () => Services.enquiries.fetchEnquiry(enquiryId),
  });
  const record = query.data;
  const isNotFound = query.error instanceof ApiError && query.error.isNotFound;

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[440px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {t("enquiries.detail.title")}
          </ResponsiveSheetTitle>
          {record && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-foreground">{record.enquirer_name}</span>
              <AdmissionsStatusBadge status={record.status ?? "new"} style={ENQUIRY_STATUS_STYLE} />
            </div>
          )}
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 px-6 py-5">
          {query.isPending && <Skeleton className="h-32 w-full" />}
          {query.isError && (
            <p className="text-sm text-muted-foreground">
              {t(isNotFound ? "enquiries.detail.notFound" : "enquiries.detail.loadError")}
            </p>
          )}
          {record && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
              <Fact label={t("enquiries.columns.phone")}>
                <span dir="ltr">{record.phone}</span>
              </Fact>
              <Fact label={t("enquiries.detail.email")}>{record.email || EMPTY_VALUE}</Fact>
              <Fact label={t("enquiries.columns.child")}>{record.child_name || EMPTY_VALUE}</Fact>
              <Fact label={t("enquiries.detail.class")}>
                {record.class_id ? (classNames.get(record.class_id) ?? EMPTY_VALUE) : EMPTY_VALUE}
              </Fact>
              <Fact label={t("enquiries.columns.source")}>
                {enumLabel(t, ENQUIRY_SOURCE_LABEL_KEY, record.source ?? "walk_in")}
              </Fact>
              <Fact label={t("enquiries.columns.received")}>
                {formatDate(record.created_at, locale)}
              </Fact>
              {record.message && (
                <div className="col-span-2">
                  <Fact label={t("enquiries.detail.message")}>
                    <span className="whitespace-pre-wrap">{record.message}</span>
                  </Fact>
                </div>
              )}
              {record.closed_reason && (
                <div className="col-span-2">
                  <Fact label={t("enquiries.detail.closedReason")}>{record.closed_reason}</Fact>
                </div>
              )}
            </dl>
          )}
        </ResponsiveSheetBody>
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
