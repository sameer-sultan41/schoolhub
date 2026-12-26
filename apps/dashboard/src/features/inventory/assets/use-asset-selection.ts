"use client";

import { useCallback, useMemo, useState } from "react";
import type { OnChangeFn, RowSelectionState } from "@tanstack/react-table";

import type { AssetRecord } from "@/services";

/**
 * The register's ticked assets, kept across pages and sorts. A new search or filter
 * (`filterKey`) clears them, so an action never reaches an asset the list no longer matches.
 */
export function useAssetSelection(filterKey: string, rows: readonly AssetRecord[]) {
  const [picked, setPicked] = useState<Record<string, AssetRecord>>({});
  const [pickedUnder, setPickedUnder] = useState(filterKey);
  if (pickedUnder !== filterKey) {
    setPickedUnder(filterKey);
    setPicked({});
  }

  const rowSelection = useMemo<RowSelectionState>(
    () => Object.fromEntries(Object.keys(picked).map((id) => [id, true])),
    [picked],
  );
  const onRowSelectionChange = useCallback<OnChangeFn<RowSelectionState>>(
    (updater) => {
      setPicked((current) => {
        const before = Object.fromEntries(Object.keys(current).map((id) => [id, true]));
        const next = typeof updater === "function" ? updater(before) : updater;
        const listed = new Map(rows.map((row) => [row.id, row]));
        const kept: Record<string, AssetRecord> = {};
        for (const id of Object.keys(next)) {
          const asset = listed.get(id) ?? current[id];
          if (next[id] && asset) kept[id] = asset;
        }
        return kept;
      });
    },
    [rows],
  );
  // The listed copy wins: an asset can change after it was ticked.
  const selected = useMemo(() => {
    const listed = new Map(rows.map((row) => [row.id, row]));
    return Object.values(picked).map((asset) => listed.get(asset.id) ?? asset);
  }, [picked, rows]);
  const clear = useCallback(() => {
    setPicked({});
  }, []);

  return { selected, rowSelection, onRowSelectionChange, clear };
}
