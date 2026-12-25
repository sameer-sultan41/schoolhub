import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";

type Writable<T> = { -readonly [K in keyof T]: T[K] };
export type AssetMaintenance = Writable<ApiSchemas["AssetMaintenance"]>;
export type MyAsset = Writable<ApiSchemas["MyAsset"]>;

const STAMP = "2026-02-01T09:00:00Z";

export function buildMyAsset(overrides: Partial<MyAsset> = {}): MyAsset {
  return {
    asset_id: uuid(),
    asset_tag: "AST-00001",
    asset_name: "Dell Latitude",
    category_name: null,
    serial_no: "SN-100",
    asset_status: "assigned",
    assigned_on: "2026-01-10",
    due_back_on: null,
    repair_status: null,
    ...overrides,
  };
}

/** A fault a teacher reported, waiting for the store keeper. */
export function buildAssetMaintenance(overrides: Partial<AssetMaintenance> = {}): AssetMaintenance {
  return {
    id: uuid(),
    asset_id: uuid(),
    asset_tag: "AST-00001",
    asset_name: "Dell Latitude",
    maintenance_type: "repair",
    description: "",
    status: "scheduled",
    scheduled_on: null,
    performed_on: null,
    next_due_on: null,
    started_at: null,
    finished_at: null,
    completed_by: null,
    reported_by: uuid(),
    fault_description: "It does not turn on",
    supplier_id: null,
    supplier_name: null,
    cost: null,
    tax_amount: null,
    expense_category_id: null,
    payment_method: null,
    expense_id: null,
    expense_status: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface InventoryMaintenanceRequests {
  faults: unknown[];
  completions: unknown[];
}

export function emptyInventoryMaintenanceRequests(): InventoryMaintenanceRequests {
  return { faults: [], completions: [] };
}

export interface InventoryMaintenanceOptions {
  records?: AssetMaintenance[];
  /** What the signed-in staff member holds. */
  myAssets?: MyAsset[];
  /** The school has the finance module off: no expense is recorded, and none can be sent. */
  isFinanceOff?: boolean;
  /** The settings' default, which a cost without a category is recorded under. */
  defaultExpenseCategoryId?: string;
  received?: InventoryMaintenanceRequests;
}

function refuse(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/**
 * Maintenance and "My items" (module doc §16), holding state: a reported fault and each step of the
 * work show in the reads after them. Finance's own categories come from `feesSpendModule`, or are
 * refused here while the module is off.
 */
export function inventoryMaintenanceModule(options: InventoryMaintenanceOptions = {}): MockModule {
  const records = [...(options.records ?? [])];
  const myAssets = [...(options.myAssets ?? [])];
  const received = options.received ?? emptyInventoryMaintenanceRequests();
  const isFinanceOff = options.isFinanceOff ?? false;

  /** Sends the cost to finance; a refusal, or `undefined` when it was recorded. */
  function postExpense(record: AssetMaintenance): MockResponse | undefined {
    if (isFinanceOff) {
      const message = "Fees and finance is not enabled for your school.";
      return fail(422, message, { code: "finance_disabled" });
    }
    record.expense_category_id ??= options.defaultExpenseCategoryId ?? null;
    if (!record.expense_category_id) {
      return refuse(
        "expense_category_id",
        "Choose an expense category, or set a default one in the inventory settings.",
      );
    }
    record.expense_id = uuid();
    record.expense_status = "submitted";
    return undefined;
  }

  function complete(record: AssetMaintenance, body: Partial<AssetMaintenance>) {
    received.completions.push(body);
    if (record.status !== "in_progress") {
      return refuse("status", "Only a record in progress can be completed.");
    }
    const done: AssetMaintenance = { ...record, ...body, status: "completed" };
    if (done.cost && !isFinanceOff) {
      const refusal = postExpense(done);
      if (refusal) return refusal;
    }
    Object.assign(record, done);
    return ok(record);
  }

  return (api) => {
    api.get("/my-assets", (request) => pageOf(myAssets, request.searchParams));

    api.post("/my-assets/:assetAction", (request) => {
      const [assetId, action] = (request.params["assetAction"] ?? "").split(":");
      const held = myAssets.find((item) => item.asset_id === assetId);
      if (action !== "report-fault" || !held) return fail(404, "Not found.");
      received.faults.push(request.json());
      if (held.repair_status !== null) {
        return refuse(
          "asset_id",
          "A fault is already reported, or work is in progress, on this asset.",
        );
      }
      held.repair_status = "scheduled";
      held.asset_status = "under_maintenance";
      return ok(held, { status: 201 });
    });

    api.get("/asset-maintenance", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = records.filter((record) => status === null || record.status === status);
      return pageOf(ordered(matching, params.get("ordering") ?? "-created_at"), params);
    });

    api.get("/asset-maintenance/:recordId", (request) => {
      const match = records.find((record) => record.id === request.params["recordId"]);
      return match ? ok(match) : fail(404, "Not found.");
    });

    api.post("/asset-maintenance/:recordAction", (request) => {
      const [recordId, action] = (request.params["recordAction"] ?? "").split(":");
      const record = records.find((candidate) => candidate.id === recordId);
      if (!record) return fail(404, "Not found.");
      if (action === "complete") {
        return complete(record, request.json() as Partial<AssetMaintenance>);
      }
      if (action === "post-expense") return postExpense(record) ?? ok(record);
      if (action !== "start") return fail(404, "Not found.");
      if (record.status !== "scheduled") {
        return refuse("status", "Only a scheduled record can be started.");
      }
      record.status = "in_progress";
      return ok(record);
    });

    if (isFinanceOff) {
      api.get("/expense-categories", () =>
        fail(403, "This module is not enabled for your school.", { code: "module_disabled" }),
      );
    }
  };
}
