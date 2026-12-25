"use client";

import { useTranslations } from "next-intl";

import { DetailFact } from "@/components/detail-fact";
import { FilterSelect } from "@/components/filter-select";
import { CopyStatusBadge } from "@/features/library/shared/copy-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { StockAuditCopyRecord } from "@/services";
import { MISSING_COPY_MARKS } from "@/services/modules/library/stock-audits/stock-audits-constant";
import { MISSING_MARK_LABEL_KEY } from "./stock-audit-labels";
import type { MissingMarks } from "./use-missing-marks";

export interface DifferenceItemProps {
  copy: StockAuditCopyRecord;
  marks?: MissingMarks;
  onMarked?: () => void;
}

/** One copy in an audit's list: what it is, where it belongs and its status now; a missing one
 * also with what closing the audit does to it. */
export function DifferenceItem({ copy, marks, onMarked }: DifferenceItemProps) {
  const t = useTranslations("library");

  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-sm font-semibold break-words text-foreground">
            <bdi>{copy.book_title}</bdi>
          </p>
          <p dir="ltr" className="text-start text-sm break-all text-muted-foreground">
            {copy.accession_no}
          </p>
        </div>
        {marks && (
          <FilterSelect
            label={t("stockAudits.marks.label", { number: copy.accession_no })}
            allLabel={t("stockAudits.marks.leave")}
            value={marks.marks.get(copy.id)?.mark ?? ""}
            onChange={(value) => {
              marks.setMark(
                copy,
                MISSING_COPY_MARKS.find((mark) => mark === value),
              );
            }}
            options={MISSING_COPY_MARKS.map((mark) => ({
              id: mark,
              name: enumLabel(t, MISSING_MARK_LABEL_KEY, mark),
            }))}
            onCloseFocus={onMarked}
          />
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
        <DetailFact label={t("stockAudits.differences.statusNow")}>
          <CopyStatusBadge status={copy.status} />
        </DetailFact>
        <DetailFact label={t("copies.form.campus")}>
          <bdi>{copy.campus_id ? (copy.campus_name ?? EMPTY_VALUE) : t("copies.sharedCampus")}</bdi>
        </DetailFact>
        <DetailFact label={t("copies.form.shelf")}>
          <bdi>{copy.shelf_location || EMPTY_VALUE}</bdi>
        </DetailFact>
        <DetailFact label={t("catalogue.columns.category")}>
          <bdi>{copy.book_category_name ?? EMPTY_VALUE}</bdi>
        </DetailFact>
      </dl>
    </li>
  );
}
