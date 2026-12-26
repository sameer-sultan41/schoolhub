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
import { ASSETS_RESOURCE } from "@/services/modules/inventory/assets/assets-constant";
import { isAssetGone } from "@/services/modules/inventory/assets/assets-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Lost and disposed assets are dropped here, as `/assets` cannot leave out two statuses; the
 * read is longer than the list shown so that it still fills. */
const ASSET_SEARCH_PAGE_SIZE = 50;

export interface PickedAsset {
  id: string;
  /** The tag and the name. */
  label: string;
}

export interface AssetPickerProps {
  value: PickedAsset | null;
  onChange: (value: PickedAsset | null) => void;
  triggerLabel: string;
  /** Lists lost and disposed assets too: a filter looks for their past work. */
  includeGone?: boolean;
}

/** One asset, searched by tag or name; the chosen one shows as a chip. */
export function AssetPicker({ value, onChange, triggerLabel, includeGone }: AssetPickerProps) {
  const t = useTranslations("inventory.maintenance.assetPicker");
  const tForm = useTranslations("inventory.form");
  const tErrors = useTranslations("errors");
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const search = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const params = { page: 1, pageSize: ASSET_SEARCH_PAGE_SIZE, search };

  const assets = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSETS_RESOURCE, params),
    queryFn: () => Services.assets.fetchAssetPage(params),
    enabled: open,
  });

  const { results, hasMore } = pickerResults(
    assets.data,
    (asset) => includeGone || !isAssetGone(asset.status),
  );
  const options = results.map((asset) => ({
    id: asset.id,
    label: [asset.asset_tag, asset.name].filter(Boolean).join(" "),
    hint: asset.holder_name,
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
      isLoading={assets.isPending}
      error={assets.isError ? resolveErrorMessage(assets.error, tErrors, t("loadError")) : null}
      onPick={(id) => {
        const option = options.find((candidate) => candidate.id === id);
        if (option) onChange({ id: option.id, label: option.label });
      }}
      closeOnPick
      note={hasMore ? tForm("moreMatches") : undefined}
    >
      {value && (
        <RemovableChip
          label={value.label}
          className="w-fit"
          onRemove={() => {
            onChange(null);
          }}
        />
      )}
    </PickerPopover>
  );
}
