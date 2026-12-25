"use client";

import { useCampusLookup, useCategoryLookup } from "@/features/inventory/assets/use-asset-lookups";

/** Its own component, so the list arriving re-renders the cell and not the columns: a new `cell`
 * function would remount every row's controls. */
export function CategoryName({ id }: { id: string | null | undefined }) {
  return useCategoryLookup().nameOf(id);
}

/** A component for the same reason as `CategoryName`. */
export function CampusName({ id }: { id: string | null | undefined }) {
  return useCampusLookup().nameOf(id);
}
