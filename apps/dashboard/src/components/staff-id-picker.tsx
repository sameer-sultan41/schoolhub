"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import {
  StaffPicker,
  type PickedStaff,
  type StaffPickerFieldProps,
} from "@/components/staff-picker";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

export interface StaffIdPickerProps extends StaffPickerFieldProps {
  /** The staff id, or `""` for none. */
  value: string;
  onChange: (staffId: string) => void;
}

/**
 * `StaffPicker` for a caller that holds only the id (a form value, the URL): a pick's name is
 * remembered, and one that was never picked here is read from the staff record.
 */
export function StaffIdPicker({ value, onChange, ...fieldProps }: StaffIdPickerProps) {
  const t = useTranslations("communication.messages.picker");
  const [picked, setPicked] = useState<PickedStaff | null>(null);

  const knownName = picked?.id === value ? picked.name : null;
  const record = useQuery({
    queryKey: queryKeys.detail(STAFF_QUERY_MODULE, "staff-id-picker", value),
    queryFn: () => Services.staff.fetchStaffById(value),
    enabled: value !== "" && knownName === null,
  });
  const recordName = record.data ? `${record.data.first_name} ${record.data.last_name}` : null;

  return (
    <StaffPicker
      {...fieldProps}
      value={value === "" ? null : { id: value, name: knownName ?? recordName ?? t("staffPicked") }}
      onChange={(staff) => {
        setPicked(staff);
        onChange(staff?.id ?? "");
      }}
    />
  );
}
