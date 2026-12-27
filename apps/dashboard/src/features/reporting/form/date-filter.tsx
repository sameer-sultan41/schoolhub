"use client";

import { useRef } from "react";
import { Input } from "@schoolhub/ui";

import { REPORT_MAX_DATE } from "@/services/modules/reporting/catalog/catalog-constant";
import { ClearFilterButton } from "./clear-filter-button";
import type { ReportFieldErrorProps } from "./report-field";

export interface DateFilterProps extends ReportFieldErrorProps {
  /** The filter's translated name. */
  label: string;
  /** `YYYY-MM-DD`, or `""`. */
  value: string;
  /** The link held a date that could not be read, which an empty input cannot clear by itself. */
  isUnreadable: boolean;
  onChange: (value: string) => void;
}

/** A filter on one date. */
export function DateFilter({
  label,
  value,
  isUnreadable,
  onChange,
  ...errorProps
}: DateFilterProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-1">
      <Input
        {...errorProps}
        ref={inputRef}
        type="date"
        max={REPORT_MAX_DATE}
        className="w-full sm:w-40"
        aria-label={label}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {isUnreadable && (
        <ClearFilterButton
          label={label}
          onClear={() => {
            onChange("");
            inputRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
