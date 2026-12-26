import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";

/** `Supplier`'s wire shape (`apps/api/apps/inventory_assets/suppliers/serializers.py`). */
export interface Supplier {
  id: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  address: string;
  tax_no: string;
  categories: string[] | null;
  status: string;
  created_at: string;
  updated_at: string;
}

/** `AssetCategory`'s wire shape (`apps/api/apps/inventory_assets/asset_categories/serializers.py`). */
export interface AssetCategory {
  id: string;
  name: string;
  parent_id: string | null;
  depreciation_rate: string | null;
  created_at: string;
  updated_at: string;
}

/** `InventorySettings`'s wire shape (`apps/api/apps/inventory_assets/settings/serializers.py`). */
export interface InventorySettings {
  asset_tag_pattern: string;
  po_no_pattern: string;
  po_auto_approve_limit: string;
  po_approval_tiers: { up_to: string | null; role_ids: string[] }[];
  po_approval_tiers_malformed: boolean;
  stock_requests_need_approval: boolean;
  default_expense_category_id: string | null;
}

const CREATED = { created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z" };

export function buildSupplier(overrides: Partial<Supplier> = {}): Supplier {
  return {
    id: uuid(),
    name: "Paper World",
    contact_person: "Hina Malik",
    phone: "+923001234567",
    email: "sales@paperworld.example",
    address: "12 Mall Road, Lahore",
    tax_no: "1234567-8",
    categories: ["stationery"],
    status: "active",
    ...CREATED,
    ...overrides,
  };
}

export function buildAssetCategory(overrides: Partial<AssetCategory> = {}): AssetCategory {
  return {
    id: uuid(),
    name: "Furniture",
    parent_id: null,
    depreciation_rate: null,
    ...CREATED,
    ...overrides,
  };
}

export function buildInventorySettings(
  overrides: Partial<InventorySettings> = {},
): InventorySettings {
  return {
    asset_tag_pattern: "AST-{seq:05d}",
    po_no_pattern: "PO-{year}-{seq:05d}",
    po_auto_approve_limit: "0.00",
    po_approval_tiers: [],
    po_approval_tiers_malformed: false,
    stock_requests_need_approval: false,
    default_expense_category_id: null,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface InventorySetupRequests {
  supplierCreates: unknown[];
  settingsUpdates: unknown[];
}

export function emptyInventorySetupRequests(): InventorySetupRequests {
  return { supplierCreates: [], settingsUpdates: [] };
}

export interface InventorySetupOptions {
  suppliers?: Supplier[];
  categories?: AssetCategory[];
  settings?: InventorySettings;
  approverRoles?: { id: string; name: string }[];
  received?: InventorySetupRequests;
}

/**
 * The inventory set-up endpoints (module doc §16): suppliers, asset categories, the settings and
 * the roles an approval tier may name. A supplier name in use is the API's 422 on `name`.
 */
export function inventorySetupModule(options: InventorySetupOptions = {}): MockModule {
  const suppliers = [...(options.suppliers ?? [])];
  const received = options.received ?? emptyInventorySetupRequests();
  let settings = options.settings ?? buildInventorySettings();

  const page = (rows: readonly unknown[], params: URLSearchParams): MockResponse =>
    pageOf(ordered(rows, params.get("ordering") ?? "name"), params);

  return (api) => {
    api.get("/suppliers", (request) => page(suppliers, request.searchParams));
    api.post("/suppliers", (request) => {
      const body = (request.json() as Partial<Supplier> | null) ?? {};
      received.supplierCreates.push(body);
      const isTaken = suppliers.some(
        (supplier) => supplier.name.toLowerCase() === body.name?.toLowerCase(),
      );
      if (isTaken) {
        const message = "A supplier with this name already exists.";
        return fail(422, message, {
          code: "domain_rule_violation",
          details: [{ field: "name", issue: message }],
        });
      }
      const created = buildSupplier({ ...body });
      suppliers.push(created);
      return ok(created, { status: 201 });
    });

    api.get("/asset-categories", (request) => page(options.categories ?? [], request.searchParams));

    api.get("/inventory/settings", () => ok(settings));
    api.patch("/inventory/settings", (request) => {
      const body = (request.json() as Partial<InventorySettings> | null) ?? {};
      received.settingsUpdates.push(body);
      settings = { ...settings, ...body };
      return ok(settings);
    });
    api.get("/inventory/approver-roles", (request) =>
      page(options.approverRoles ?? [], request.searchParams),
    );
  };
}

/** Every inventory section's read but "My items" and the requests, as the API answers a viewer
 * without the view keys. */
export function inventoryForbiddenModule(): MockModule {
  return (api) => {
    for (const path of [
      "/assets",
      "/asset-maintenance",
      "/stock-items",
      "/stock-adjustments",
      "/inventory-stock-audits",
      "/suppliers",
      "/asset-categories",
      "/inventory/settings",
    ]) {
      api.get(path, () => fail(403, "You do not have permission to perform this action."));
    }
  };
}
