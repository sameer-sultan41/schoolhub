"use client";

import { Input } from "@schoolhub/ui";

export interface DateRangeInputsProps {
  /** `YYYY-MM-DD`, or `""` for none. */
  from: string;
  to: string;
  /** Each input's accessible name: it has no visible `<label>`. */
  fromLabel: string;
  toLabel: string;
  /** Called with the one end that changed; a cleared date is `""`. */
  onChange: (updates: { from?: string; to?: string }) => void;
  /** The latest day either end can hold, whatever the other holds. */
  max?: string;
  /** Marks both inputs as holding a refused range, and names the reason's element. */
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

/** A list filter's inclusive date range: two date inputs, each bounded by the other. */
export function DateRangeInputs({
  from,
  to,
  fromLabel,
  toLabel,
  onChange,
  max,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: DateRangeInputsProps) {
  return (
    <>
      <Input
        type="date"
        className="w-full sm:w-40"
        aria-label={fromLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        value={from}
        max={to || max}
        onChange={(event) => {
          onChange({ from: event.target.value });
        }}
      />
      <Input
        type="date"
        className="w-full sm:w-40"
        aria-label={toLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        value={to}
        min={from || undefined}
        max={max}
        onChange={(event) => {
          onChange({ to: event.target.value });
        }}
      />
    </>
  );
}
