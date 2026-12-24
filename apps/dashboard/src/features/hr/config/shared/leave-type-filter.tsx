"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { useLeaveTypeCatalogue } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { staffLeaveTypes } from "./staff-leave-types";

export interface LeaveTypeFilterProps {
  /** The URL value: a type id, or `""` for every type. */
  value: string;
  onChange: (leaveType: string) => void;
}

/** A list's leave-type filter, over the types staff can take. */
export function LeaveTypeFilter({ value, onChange }: LeaveTypeFilterProps) {
  const t = useTranslations("hr.config");
  const types = useLeaveTypeCatalogue();
  return (
    <Select
      value={value || FILTER_ALL}
      onValueChange={(next) => {
        onChange(next === FILTER_ALL ? "" : next);
      }}
    >
      <SelectTrigger className="w-full sm:w-48" aria-label={t("leaveType")}>
        <SelectValue placeholder={t("leaveType")} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={FILTER_ALL}>{t("allLeaveTypes")}</SelectItem>
        {staffLeaveTypes(types.data).map((type) => (
          <SelectItem key={type.id} value={type.id}>
            {type.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
