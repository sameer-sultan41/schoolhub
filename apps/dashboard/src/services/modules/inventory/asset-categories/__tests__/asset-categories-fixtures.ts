import type { AssetCategoryRecord } from "../asset-categories-type";

export const FURNITURE_ID = "10000000-0000-4000-8000-000000000001";
export const CHAIRS_ID = "10000000-0000-4000-8000-000000000002";
export const STOOLS_ID = "10000000-0000-4000-8000-000000000003";
export const VEHICLES_ID = "10000000-0000-4000-8000-000000000004";

/** The API's refusal of a name in use (`asset_categories/viewset.py`). */
export const DUPLICATE_CATEGORY_MESSAGE = "A category with this name already exists at this level.";

export function categoryRecord(overrides: Partial<AssetCategoryRecord> = {}): AssetCategoryRecord {
  return {
    id: FURNITURE_ID,
    name: "Furniture",
    parent_id: null,
    depreciation_rate: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

/** Furniture > Chairs > Stools, and Vehicles, in the API's name order. */
export const CATEGORIES: AssetCategoryRecord[] = [
  categoryRecord({ id: CHAIRS_ID, name: "Chairs", parent_id: FURNITURE_ID }),
  categoryRecord({ depreciation_rate: "10.00" }),
  categoryRecord({ id: STOOLS_ID, name: "Stools", parent_id: CHAIRS_ID }),
  categoryRecord({ id: VEHICLES_ID, name: "Vehicles" }),
];
