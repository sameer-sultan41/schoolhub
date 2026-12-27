"use client";

import { useId, useRef, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormDescription, FormField, FormItem, FormMessage } from "@schoolhub/ui";

import { PickerPopover } from "@/components/picker-popover";
import { RemovableChip } from "@/features/communication/messages/removable-chip";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { REPORT_SEARCH_MAX_LENGTH } from "@/services/modules/reporting/catalog/catalog-constant";
import {
  RECIPIENT_OPTION_LIMIT,
  RECIPIENT_OPTIONS_RESOURCE,
  SCHEDULE_PEOPLE_LIMIT,
} from "@/services/modules/reporting/schedules/schedules-constant";
import { toRecipientChoices } from "@/services/modules/reporting/schedules/schedules-helper";
import type {
  ScheduleFormValues,
  ScheduleRecipient,
} from "@/services/modules/reporting/schedules/schedules.schema";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";
import { useRecipientLabel } from "./use-recipient-label";

const keyOf = ({ kind, id }: Pick<ScheduleRecipient, "kind" | "id">) => `${kind}:${id}`;

/** The people and roles a schedule sends to, added by search. */
export function RecipientsField({ form }: { form: UseFormReturn<ScheduleFormValues> }) {
  const t = useTranslations("reporting.schedules.form");
  const labelId = useId();

  return (
    <FormField
      control={form.control}
      name="recipients"
      render={({ field }) => (
        <FormItem>
          <span id={labelId} className="text-sm leading-none font-medium text-foreground">
            {t("recipients")}
          </span>
          <FormControl>
            <div role="group" aria-labelledby={labelId}>
              <RecipientPicker value={field.value} onChange={field.onChange} />
            </div>
          </FormControl>
          <FormDescription>{t("recipientsHint", { limit: SCHEDULE_PEOPLE_LIMIT })}</FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

interface RecipientPickerProps {
  value: readonly ScheduleRecipient[];
  onChange: (value: ScheduleRecipient[]) => void;
}

function RecipientPicker({ value, onChange }: RecipientPickerProps) {
  const t = useTranslations("reporting.schedules");
  const tErrors = useTranslations("errors");
  const labelOf = useRecipientLabel();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const options = useQuery({
    queryKey: queryKeys.list(SAVED_REPORTING_QUERY_MODULE, RECIPIENT_OPTIONS_RESOURCE, { search }),
    queryFn: open ? () => Services.reportSchedules.fetchRecipientOptions(search) : skipToken,
  });
  const chosen = new Set(value.map(keyOf));
  const choices = options.data
    ? toRecipientChoices(options.data).filter((choice) => !chosen.has(keyOf(choice)))
    : [];
  const isCut =
    options.data !== undefined &&
    [options.data.users, options.data.roles].some(({ length }) => length >= RECIPIENT_OPTION_LIMIT);

  return (
    <PickerPopover
      triggerRef={triggerRef}
      triggerLabel={t("form.addRecipient")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setInput("");
      }}
      searchLabel={t("form.searchRecipients")}
      search={input}
      onSearchChange={(text) => {
        setInput(text.slice(0, REPORT_SEARCH_MAX_LENGTH));
      }}
      options={choices.map((choice) => ({
        id: keyOf(choice),
        label: choice.name ?? t("gone"),
        hint: t(`form.kind.${choice.kind}`),
      }))}
      isLoading={options.isPending}
      error={
        options.isError
          ? resolveErrorMessage(options.error, tErrors, t("form.recipientsError"))
          : null
      }
      note={isCut ? t("form.moreRecipients", { limit: RECIPIENT_OPTION_LIMIT }) : undefined}
      onPick={(key) => {
        const choice = choices.find((candidate) => keyOf(candidate) === key);
        if (choice) onChange([...value, choice]);
      }}
      closeOnPick
    >
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((recipient) => (
            <li key={keyOf(recipient)} className="max-w-full">
              <RemovableChip
                className="h-auto max-w-full py-1 wrap-anywhere whitespace-normal"
                label={labelOf(recipient)}
                onRemove={() => {
                  onChange(value.filter((other) => other !== recipient));
                  triggerRef.current?.focus();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </PickerPopover>
  );
}
