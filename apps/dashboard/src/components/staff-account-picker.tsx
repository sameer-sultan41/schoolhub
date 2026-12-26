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
import { STAFF_QUERY_MODULE } from "@/services/modules/staff/staff-constant";

/** The picked person: `userId` is what is sent, `name` is for the chip. */
export interface PickedStaffAccount {
  userId: string;
  name: string;
}

export interface StaffAccountPickerProps {
  value: PickedStaffAccount | null;
  onChange: (value: PickedStaffAccount | null) => void;
  /** The trigger's text, the search box's name, and the message of a search that failed. */
  labels: { choose: string; search: string; searchFailed: string };
  /** User ids never offered. */
  excludeUserIds?: readonly string[];
}

const NOBODY: readonly string[] = [];

/** One active staff member with a sign-in, searched through the staff list (`?search=`). For a
 * field that takes a user id; `StaffPicker` gives a staff id. */
export function StaffAccountPicker({
  value,
  onChange,
  labels,
  excludeUserIds = NOBODY,
}: StaffAccountPickerProps) {
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const accounts = useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, "accounts", { search }),
    queryFn: () => Services.staff.searchStaffAccounts(search),
    enabled: open,
  });

  const options = (accounts.data ?? [])
    .filter((account) => !excludeUserIds.includes(account.userId))
    .map((account) => ({ id: account.userId, label: account.name, hint: account.employeeNumber }));

  return (
    <PickerPopover
      triggerLabel={labels.choose}
      open={open}
      onOpenChange={setOpen}
      searchLabel={labels.search}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={accounts.isPending}
      error={
        accounts.isError ? resolveErrorMessage(accounts.error, tErrors, labels.searchFailed) : null
      }
      onPick={(userId) => {
        const option = options.find((candidate) => candidate.id === userId);
        if (option) onChange({ userId: option.id, name: option.label });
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
