"use client";

import { FilterSelect } from "@/components/filter-select";
import { FILTER_ALL } from "@/lib/constants";

export interface EnumFilterProps<T extends string> {
  label: string;
  allLabel: string;
  /** The URL's value: one of `values`, or `FILTER_ALL`. */
  value: string;
  values: readonly T[];
  labelOf: (value: T) => string;
  onChange: (value: string) => void;
}

/** A list filter over an enum's values. */
export function EnumFilter<T extends string>({
  label,
  allLabel,
  value,
  values,
  labelOf,
  onChange,
}: EnumFilterProps<T>) {
  return (
    <FilterSelect
      label={label}
      allLabel={allLabel}
      value={value === FILTER_ALL ? "" : value}
      options={values.map((id) => ({ id, name: labelOf(id) }))}
      onChange={(picked) => {
        onChange(picked || FILTER_ALL);
      }}
    />
  );
}
