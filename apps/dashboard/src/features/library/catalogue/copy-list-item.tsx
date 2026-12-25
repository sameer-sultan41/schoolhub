"use client";

import { useLocale, useTranslations } from "next-intl";
import { Checkbox } from "@schoolhub/ui";

import { DetailFact } from "@/components/detail-fact";
import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { COPY_CONDITION_LABEL_KEY } from "@/features/library/shared/copy-labels";
import { CopyStatusBadge } from "@/features/library/shared/copy-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { BookCopyRecord } from "@/services";

export interface CopyListItemProps {
  copy: BookCopyRecord;
  /** Omitted when the viewer may not edit copies. */
  onEdit?: () => void;
  /** Whether the copy is picked for a barcode label. */
  isPicked?: boolean;
  /** Omitted when the viewer may not print labels. */
  onPickedChange?: (isPicked: boolean) => void;
}

/** One copy in a title's detail sheet: its number and status, then where and what it is. */
export function CopyListItem({
  copy,
  onEdit,
  isPicked = false,
  onPickedChange,
}: CopyListItemProps) {
  const t = useTranslations("library");
  const locale = useLocale();
  const accessionNo = copy.accession_no ?? EMPTY_VALUE;

  return (
    <li className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {onPickedChange && (
            <Checkbox
              label={t("labels.pickCopy", { number: accessionNo })}
              checked={isPicked}
              onCheckedChange={(checked) => {
                onPickedChange(checked === true);
              }}
            />
          )}
          <span dir="ltr" className="text-sm font-semibold break-all text-foreground">
            {accessionNo}
          </span>
          {copy.status && <CopyStatusBadge status={copy.status} />}
        </div>
        <RowEditRemoveActions
          editLabel={onEdit && t("copies.actions.editRow", { number: accessionNo })}
          onEdit={onEdit}
        />
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
        <DetailFact label={t("copies.form.campus")}>
          <bdi>{copy.campus_id ? (copy.campus_name ?? EMPTY_VALUE) : t("copies.sharedCampus")}</bdi>
        </DetailFact>
        <DetailFact label={t("copies.form.shelf")}>
          <bdi>{copy.shelf_location || EMPTY_VALUE}</bdi>
        </DetailFact>
        <DetailFact label={t("copies.form.condition")}>
          {copy.condition ? enumLabel(t, COPY_CONDITION_LABEL_KEY, copy.condition) : EMPTY_VALUE}
        </DetailFact>
        <DetailFact label={t("copies.form.barcode")}>
          <span dir="ltr">{copy.barcode || EMPTY_VALUE}</span>
        </DetailFact>
        <DetailFact label={t("copies.form.purchaseDate")}>
          {copy.purchase_date ? formatDate(copy.purchase_date, locale) : EMPTY_VALUE}
        </DetailFact>
        <DetailFact label={t("copies.form.purchasePrice")}>
          {copy.purchase_price ? formatMoney(locale, copy.purchase_price) : EMPTY_VALUE}
        </DetailFact>
      </dl>
    </li>
  );
}
