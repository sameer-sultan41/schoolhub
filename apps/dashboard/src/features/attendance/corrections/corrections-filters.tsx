"use client";

import { useTranslations } from "next-intl";
import { Checkbox, Label } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { FILTER_ALL } from "@/lib/constants";
import {
  CORRECTION_STATUSES,
  CORRECTION_SUBJECT_TYPES,
  CORRECTIONS_MINE,
} from "@/services/modules/attendance-corrections/attendance-corrections-constant";

/** The URL filter keys this component writes (`CORRECTIONS_URL_FILTERS`). */
export interface CorrectionsFilterValues {
  status: string;
  mine: string;
  /** `student`, `staff`, or blank for both. Left out, the list has no such filter. */
  subject?: string;
}

export interface CorrectionsFiltersProps {
  values: CorrectionsFilterValues;
  onChange: (updates: Partial<CorrectionsFilterValues>) => void;
}

const MINE_ID = "corrections-mine";

/** The queue's status filter, whose rows (a student's or staff's), and the Mine toggle (only the
 * caller's own requests). */
export function CorrectionsFilters({ values, onChange }: CorrectionsFiltersProps) {
  const t = useTranslations("attendance");
  const statusOptions = CORRECTION_STATUSES.map((status) => ({
    id: status,
    name: t(`requestStatus.${status}`),
  }));
  const subjectOptions = CORRECTION_SUBJECT_TYPES.map((subject) => ({
    id: subject,
    name: t(`corrections.subject.${subject}`),
  }));

  return (
    <>
      <FilterSelect
        label={t("corrections.filters.status")}
        allLabel={t("corrections.filters.all")}
        value={values.status === FILTER_ALL ? "" : values.status}
        options={statusOptions}
        onChange={(status) => {
          onChange({ status: status || FILTER_ALL });
        }}
      />
      {values.subject !== undefined && (
        <FilterSelect
          label={t("corrections.filters.subject")}
          allLabel={t("corrections.filters.all")}
          value={values.subject}
          options={subjectOptions}
          onChange={(subject) => {
            onChange({ subject });
          }}
        />
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id={MINE_ID}
          checked={values.mine === CORRECTIONS_MINE}
          onCheckedChange={(checked) => {
            onChange({ mine: checked === true ? CORRECTIONS_MINE : "" });
          }}
        />
        <Label htmlFor={MINE_ID} className="font-normal">
          {t("corrections.filters.mine")}
        </Label>
      </div>
    </>
  );
}
