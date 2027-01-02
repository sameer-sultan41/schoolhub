"use client";

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { Page } from "@schoolhub/types";

import { PickerPopover } from "@/components/picker-popover";
import { pickerResults } from "@/features/inventory/shared/picker-results";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface StockItemPickerProps<TItem extends { id: string; name: string }> {
  triggerLabel: string;
  searchLabel: string;
  loadError: string;
  /** The query-key resource and everything but the search the read depends on. */
  resource: string;
  params?: Record<string, unknown>;
  fetchItems: (search: string) => Promise<Page<TItem>>;
  hintOf: (item: TItem) => string;
  /** The items already chosen, which are not offered again. */
  excludeIds?: readonly string[];
  onPick: (item: TItem) => void;
  /** False to stay open for several picks. */
  closeOnPick: boolean;
  /** What is chosen, above the button. */
  children?: ReactNode;
  /** For the button: the ids of what is chosen and of the field's error. */
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** Stock items by name, searched as the viewer types. The caller says which list they come from. */
export function StockItemPicker<TItem extends { id: string; name: string }>({
  triggerLabel,
  searchLabel,
  loadError,
  resource,
  params = {},
  fetchItems,
  hintOf,
  excludeIds = [],
  onPick,
  closeOnPick,
  children,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: StockItemPickerProps<TItem>) {
  const tForm = useTranslations("inventory.form");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);

  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, resource, { ...params, search }),
    queryFn: () => fetchItems(search),
    enabled: open,
  });
  const { results, hasMore } = pickerResults(query.data, (item) => !excludeIds.includes(item.id));
  const isAllPicked = results.length === 0 && (query.data?.items.length ?? 0) > 0;

  return (
    <PickerPopover
      triggerLabel={triggerLabel}
      open={open}
      onOpenChange={setOpen}
      searchLabel={searchLabel}
      search={input}
      onSearchChange={setInput}
      options={results.map((item) => ({ id: item.id, label: item.name, hint: hintOf(item) }))}
      isLoading={query.isPending}
      error={query.isError ? resolveErrorMessage(query.error, tErrors, loadError) : null}
      onPick={(id) => {
        const item = results.find((candidate) => candidate.id === id);
        if (item) onPick(item);
      }}
      closeOnPick={closeOnPick}
      note={hasMore ? tForm("moreMatches") : undefined}
      emptyLabel={isAllPicked ? tForm("allPicked") : undefined}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
    >
      {children}
    </PickerPopover>
  );
}
