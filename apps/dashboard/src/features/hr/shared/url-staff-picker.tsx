"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { StaffPicker, type PickedStaff } from "@/components/staff-picker";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

export interface UrlStaffPickerProps {
  /** The URL's staff id, or `""`. */
  value: string;
  onChange: (staffId: string) => void;
}

/**
 * A staff member kept in the URL (a report's subject, a list's filter). Only the id is there, so a link opened afresh
 * reads the name from the staff record.
 */
export function UrlStaffPicker({ value, onChange }: UrlStaffPickerProps) {
  const t = useTranslations("hr.reports.form");
  const [picked, setPicked] = useState<PickedStaff | null>(null);

  const knownName = picked?.id === value ? picked.name : null;
  const record = useQuery({
    queryKey: queryKeys.detail(STAFF_QUERY_MODULE, "report-picker", value),
    queryFn: () => Services.staff.fetchStaffById(value),
    enabled: value !== "" && knownName === null,
  });
  const recordName = record.data ? `${record.data.first_name} ${record.data.last_name}` : null;

  return (
    <StaffPicker
      value={value === "" ? null : { id: value, name: knownName ?? recordName ?? t("staffPicked") }}
      onChange={(staff) => {
        setPicked(staff);
        onChange(staff?.id ?? "");
      }}
    />
  );
}
