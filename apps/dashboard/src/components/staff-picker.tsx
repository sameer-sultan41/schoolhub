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

/** The picked staff member; `name` is kept for the chip, `id` is what is sent. */
export interface PickedStaff {
  id: string;
  name: string;
}

/** What a surrounding form field sets on the trigger. */
export interface StaffPickerFieldProps {
  /** Set by a surrounding `FormControl` (`Slot`): ties the field's label and error to the trigger. */
  id?: string;
  /** The field label's id: the trigger is then named by the label and its own text. */
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

export interface StaffPickerProps extends StaffPickerFieldProps {
  value: PickedStaff | null;
  onChange: (value: PickedStaff | null) => void;
}

/** One staff member, searched through the staff list (`?search=`), whatever their status. */
export function StaffPicker({ value, onChange, ...fieldProps }: StaffPickerProps) {
  const t = useTranslations("communication.messages.picker");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const staff = useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, "picker", { search }),
    queryFn: () =>
      Services.staff.fetchStaffPage({ page: 1, pageSize: PICKER_RESULTS_PAGE_SIZE, search }),
    enabled: open,
  });

  const options = (staff.data?.items ?? []).map((member) => ({
    id: member.id,
    label: `${member.first_name} ${member.last_name}`,
    hint: member.designation_name,
  }));

  return (
    <PickerPopover
      {...fieldProps}
      triggerLabel={t("chooseStaff")}
      open={open}
      onOpenChange={setOpen}
      searchLabel={t("searchStaff")}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={staff.isPending}
      error={
        staff.isError ? resolveErrorMessage(staff.error, tErrors, t("staffSearchFailed")) : null
      }
      onPick={(staffId) => {
        const option = options.find((candidate) => candidate.id === staffId);
        if (option) onChange({ id: option.id, name: option.label });
      }}
      closeOnPick
    >
      {value && (
        <RemovableChip
          label={value.name}
          className="w-fit"
          onRemove={() => {
            onChange(null);
          }}
        />
      )}
    </PickerPopover>
  );
}
