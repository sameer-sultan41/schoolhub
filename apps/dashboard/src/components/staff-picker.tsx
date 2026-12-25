"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { PickerPopover } from "@/features/communication/messages/picker-popover";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { PICKER_RESULTS_PAGE_SIZE } from "@/services/modules/message-threads/message-threads-constant";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

export interface StaffPickerProps {
  /** The staff id, or `""` for none. */
  value: string;
  onChange: (staffId: string) => void;
  /** Set by a surrounding `FormControl` (`Slot`): ties the field's label and error to the trigger. */
  id?: string;
  /** The field label's id: the trigger is then named by the label and its own text. */
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

const fullName = (staff: { first_name: string; last_name: string }) =>
  `${staff.first_name} ${staff.last_name}`;

/**
 * One staff member, searched through the staff list (`?search=`). The caller holds only the id, so
 * a page opened from a link reads the name from the staff record.
 */
export function StaffPicker({
  value,
  onChange,
  id,
  "aria-labelledby": labelId,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: StaffPickerProps) {
  const t = useTranslations("common.staffPicker");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const staff = useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, "staff-picker", { search }),
    queryFn: () =>
      Services.staff.fetchStaffPage({ page: 1, pageSize: PICKER_RESULTS_PAGE_SIZE, search }),
    enabled: open,
  });
  const knownName = picked?.id === value ? picked.name : null;
  const record = useQuery({
    queryKey: queryKeys.detail(STAFF_QUERY_MODULE, "staff-picker", value),
    queryFn: () => Services.staff.fetchStaffById(value),
    enabled: value !== "" && knownName === null,
  });
  const chipName = knownName ?? (record.data ? fullName(record.data) : t("picked"));

  const options = (staff.data?.items ?? []).map((member) => ({
    id: member.id,
    label: fullName(member),
    hint: member.designation_name,
  }));

  return (
    <PickerPopover
      id={id}
      aria-labelledby={labelId}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      triggerLabel={t("choose")}
      open={open}
      onOpenChange={setOpen}
      searchLabel={t("search")}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={staff.isPending}
      error={staff.isError ? resolveErrorMessage(staff.error, tErrors, t("searchFailed")) : null}
      onPick={(staffId) => {
        const option = options.find((candidate) => candidate.id === staffId);
        if (!option) return;
        setPicked({ id: option.id, name: option.label });
        onChange(option.id);
      }}
      closeOnPick
    >
      {value !== "" && (
        <RemovableChip
          label={chipName}
          className="w-fit"
          onRemove={() => {
            onChange("");
          }}
        />
      )}
    </PickerPopover>
  );
}
