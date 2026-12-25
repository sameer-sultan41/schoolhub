"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { PickerPopover } from "@/features/communication/messages/picker-popover";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { pickerResults } from "@/features/inventory/shared/picker-results";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

/** Those who have left are dropped here, as `/staff` cannot leave out several statuses; the read
 * is longer than the list shown so that it still fills. */
const STAFF_SEARCH_PAGE_SIZE = 50;
const LEFT_STATUSES: readonly string[] = ["resigned", "retired", "terminated"];

export interface PickedStaff {
  id: string;
  name: string;
}

export interface StaffPickerProps {
  value: PickedStaff | null;
  onChange: (value: PickedStaff | null) => void;
  triggerLabel: string;
  /** Lists those who have left too: a filter looks for what they still hold. */
  includeLeft?: boolean;
  /** Shows the choice, and takes no change. */
  disabled?: boolean;
}

/** One staff member, searched through the staff list; the chosen one shows as a chip. */
export function StaffPicker({
  value,
  onChange,
  triggerLabel,
  includeLeft,
  disabled,
}: StaffPickerProps) {
  const t = useTranslations("inventory.assets.staffPicker");
  const tForm = useTranslations("inventory.form");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const params = { page: 1, pageSize: STAFF_SEARCH_PAGE_SIZE, search };

  const staff = useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, "search", params),
    queryFn: () => Services.staff.fetchStaffPage(params),
    enabled: open,
  });

  const { results, hasMore } = pickerResults(
    staff.data,
    (member) => includeLeft || !LEFT_STATUSES.includes(member.employment_status),
  );
  const options = results.map((member) => ({
    id: member.id,
    label: `${member.first_name} ${member.last_name}`,
    hint: [member.designation_name, member.campus_name].filter(Boolean).join(" · "),
  }));

  return (
    <PickerPopover
      triggerLabel={triggerLabel}
      open={open}
      onOpenChange={setOpen}
      searchLabel={t("search")}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={staff.isPending}
      error={staff.isError ? resolveErrorMessage(staff.error, tErrors, t("loadError")) : null}
      onPick={(id) => {
        const option = options.find((candidate) => candidate.id === id);
        if (option) onChange({ id: option.id, name: option.label });
      }}
      closeOnPick
      disabled={disabled}
      note={hasMore ? tForm("moreMatches") : undefined}
    >
      {value && (
        <RemovableChip
          label={value.name}
          className="w-fit"
          disabled={disabled}
          onRemove={() => {
            onChange(null);
          }}
        />
      )}
    </PickerPopover>
  );
}
