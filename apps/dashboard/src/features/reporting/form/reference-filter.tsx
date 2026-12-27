"use client";

import { useRef, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { PickerPopover } from "@/components/picker-popover";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportOption } from "@/services";
import {
  REPORT_OPTION_LIMIT,
  REPORT_OPTIONS_RESOURCE,
  REPORT_SEARCH_MAX_LENGTH,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";
import { ClearFilterButton } from "./clear-filter-button";
import type { ReportFieldErrorProps } from "./report-field";

export interface ReferenceFilterProps extends ReportFieldErrorProps {
  reportKey: string;
  /** The filter's name in the report's definition. */
  filter: string;
  /** Its translated name. */
  label: string;
  /** The chosen record's id, or `""`. */
  value: string;
  /** The link held an id that could not be read: nothing to name, but it can be cleared. */
  isUnreadable: boolean;
  onChange: (value: string) => void;
}

/** A filter on another record (an exam, a campus): the choices the viewer may use in this report,
 * by search. */
export function ReferenceFilter({
  reportKey,
  filter,
  label,
  value,
  isUnreadable,
  onChange,
  ...errorProps
}: ReferenceFilterProps) {
  const t = useTranslations("reporting.form");
  const tErrors = useTranslations("errors");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [picked, setPicked] = useState<ReportOption | null>(null);
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const options = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, REPORT_OPTIONS_RESOURCE, {
      report: reportKey,
      filter,
      search,
    }),
    queryFn: open
      ? () => Services.reportCatalog.fetchFilterOptions(reportKey, filter, search)
      : skipToken,
  });
  // An id from a link has no name yet; one picked here brought its own.
  const isNamed = value === "" || picked?.id === value;
  const linked = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, REPORT_OPTIONS_RESOURCE, {
      report: reportKey,
      filter,
      id: value,
    }),
    queryFn: isNamed
      ? skipToken
      : () => Services.reportCatalog.fetchFilterOption(reportKey, filter, value),
  });

  function chosenLabel() {
    if (picked?.id === value) return picked.label;
    if (linked.isPending) return t("loadingChoice");
    return linked.data?.label ?? t("chosen");
  }

  const found = options.data ?? [];
  return (
    <PickerPopover
      {...errorProps}
      triggerRef={triggerRef}
      triggerLabel={t(value === "" ? "choose" : "change", { filter: label })}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setInput("");
      }}
      searchLabel={t("search", { filter: label })}
      search={input}
      onSearchChange={(text) => {
        setInput(text.slice(0, REPORT_SEARCH_MAX_LENGTH));
      }}
      options={found}
      isLoading={options.isPending}
      error={
        options.isError ? resolveErrorMessage(options.error, tErrors, t("optionsError")) : null
      }
      note={
        found.length >= REPORT_OPTION_LIMIT
          ? t("moreOptions", { limit: REPORT_OPTION_LIMIT })
          : undefined
      }
      onPick={(id) => {
        const option = found.find((candidate) => candidate.id === id);
        if (!option) return;
        setPicked(option);
        onChange(option.id);
      }}
      closeOnPick
    >
      {(value !== "" || isUnreadable) && (
        <div className="flex min-w-0 items-center gap-1">
          {value !== "" && (
            <span className="min-w-0 text-sm break-words text-foreground">{chosenLabel()}</span>
          )}
          <ClearFilterButton
            label={label}
            onClear={() => {
              onChange("");
              triggerRef.current?.focus();
            }}
          />
        </div>
      )}
    </PickerPopover>
  );
}
