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

/** The person a step is reassigned to: `userId` is what is sent, `name` is for the chip. */
export interface PickedAssignee {
  userId: string;
  name: string;
}

export interface AssigneePickerProps {
  value: PickedAssignee | null;
  onChange: (value: PickedAssignee | null) => void;
  /** User ids never offered: the server refuses the request's submitter as an assignee. */
  excludeUserIds: readonly string[];
}

/** One active staff member with a sign-in, searched through the staff list (`?search=`). */
export function AssigneePicker({ value, onChange, excludeUserIds }: AssigneePickerProps) {
  const t = useTranslations("hr");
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
      triggerLabel={t("approvals.reassign.choose")}
      open={open}
      onOpenChange={setOpen}
      searchLabel={t("approvals.reassign.search")}
      search={input}
      onSearchChange={setInput}
      options={options}
      isLoading={accounts.isPending}
      error={
        accounts.isError
          ? resolveErrorMessage(accounts.error, tErrors, t("approvals.reassign.searchFailed"))
          : null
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
