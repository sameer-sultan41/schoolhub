import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule, MockRequest } from "../router";

/** `StockItem`'s wire shape (`apps/api/apps/inventory_assets/stock_items/serializers.py`). */
export interface StockItem {
  id: string;
  name: string;
  sku: string;
  asset_category_id: string | null;
  unit: string;
  campus_id: string;
  storage_location: string;
  reorder_level: string;
  current_quantity: string;
  unit_cost: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

/** `StockMovement`'s wire shape (`…/stock_movements/serializers.py`). */
export interface StockMovement {
  id: string;
  stock_item_id: string;
  stock_item_name: string;
  unit: string;
  campus_id: string;
  movement_type: string;
  quantity: string;
  quantity_delta: string;
  unit_cost: string | null;
  average_cost_after: string | null;
  balance_after: string;
  transfer_id: string | null;
  issued_to_staff_id: string | null;
  issued_to_staff_name: string | null;
  purchase_order_item_id: string | null;
  reference: string;
  reason: string;
  moved_at: string;
  created_by: string | null;
}

const STAMPS = { created_at: "2026-01-02T09:00:00Z", updated_at: "2026-01-02T09:00:00Z" };

export function buildStockItem(overrides: Partial<StockItem> = {}): StockItem {
  return {
    id: uuid(),
    name: "A4 paper",
    sku: "PAP-A4",
    asset_category_id: null,
    unit: "ream",
    campus_id: "",
    storage_location: "",
    reorder_level: "10.00",
    current_quantity: "0.00",
    unit_cost: null,
    status: "active",
    ...STAMPS,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface InventoryStockRequests {
  creates: unknown[];
  movements: unknown[];
  transfers: unknown[];
}

export function emptyInventoryStockRequests(): InventoryStockRequests {
  return { creates: [], movements: [], transfers: [] };
}

export interface InventoryStockOptions {
  items?: StockItem[];
  /** Every staff member stock can be issued to, by id. */
  staffNames?: Record<string, string>;
  received?: InventoryStockRequests;
}

interface CreateBody extends Partial<StockItem> {
  opening_quantity?: string;
  opening_unit_cost?: string;
}

/** Quantities add up in hundredths, as the column holds them. */
const toHundredths = (value: string) => Math.round(Number(value) * 100);
const toDecimal = (hundredths: number) => (hundredths / 100).toFixed(2);

function refuse(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/**
 * The stock catalog and its ledger (module doc §16), holding state: each movement changes the
 * balance the next read shows, and a write sent again with its key posts nothing more.
 */
export function inventoryStockModule(options: InventoryStockOptions = {}): MockModule {
  const items = [...(options.items ?? [])];
  const ledger: StockMovement[] = [];
  const answers = new Map<string, unknown>();
  const received = options.received ?? emptyInventoryStockRequests();

  function post(item: StockItem, type: string, delta: number, extra: Partial<StockMovement> = {}) {
    item.current_quantity = toDecimal(toHundredths(item.current_quantity) + delta);
    const movement: StockMovement = {
      id: uuid(),
      stock_item_id: item.id,
      stock_item_name: item.name,
      unit: item.unit,
      campus_id: item.campus_id,
      movement_type: type,
      quantity: toDecimal(Math.abs(delta)),
      quantity_delta: toDecimal(delta),
      unit_cost: item.unit_cost,
      average_cost_after: item.unit_cost,
      balance_after: item.current_quantity,
      transfer_id: null,
      issued_to_staff_id: null,
      issued_to_staff_name: null,
      purchase_order_item_id: null,
      reference: "",
      reason: "",
      moved_at: "2026-01-10T09:00:00Z",
      created_by: null,
      ...extra,
    };
    // Newest first, the API's default order.
    ledger.unshift(movement);
    return movement;
  }

  /** Runs `write` once per `Idempotency-Key`; the API refuses a write that carries none. */
  function once(request: MockRequest, write: () => MockResponse | { data: unknown }): MockResponse {
    const key = request.headers["idempotency-key"];
    if (!key) return fail(400, "This request needs a key.", { code: "idempotency_key_required" });
    if (answers.has(key)) return ok(answers.get(key), { status: 201 });
    const result = write();
    if (!("data" in result)) return result;
    answers.set(key, result.data);
    return ok(result.data, { status: 201 });
  }

  const find = (id: string | undefined) => items.find((item) => item.id === id);
  const shortage = (item: StockItem) =>
    refuse("quantity", `Only ${item.current_quantity} ${item.unit} in stock.`);

  return (api) => {
    api.get("/stock-items", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const campusId = params.get("campus_id");
      const search = (params.get("search") ?? "").toLowerCase();
      const matching = items.filter(
        (item) =>
          `${item.name} ${item.sku}`.toLowerCase().includes(search) &&
          (status === null || item.status === status) &&
          (campusId === null || item.campus_id === campusId) &&
          (params.get("below_reorder") !== "true" ||
            toHundredths(item.current_quantity) <= toHundredths(item.reorder_level)),
      );
      return pageOf(ordered(matching, params.get("ordering") ?? "name"), params);
    });

    api.post("/stock-items", (request) => {
      const {
        opening_quantity: quantity,
        opening_unit_cost: unitCost,
        ...body
      } = request.json() as CreateBody;
      received.creates.push({
        ...body,
        opening_quantity: quantity,
        opening_unit_cost: unitCost,
      });
      const created = buildStockItem({ ...body, unit_cost: unitCost ?? null });
      items.push(created);
      if (quantity) {
        post(created, "adjustment", toHundredths(quantity), { reason: "Opening balance" });
      }
      return ok(created, { status: 201 });
    });

    api.get("/stock-items/:itemId", (request) => {
      const match = find(request.params["itemId"]);
      return match ? ok(match) : fail(404, "Not found.");
    });

    api.get("/stock-items/:itemId/purchase-history", (request) =>
      find(request.params["itemId"]) ? pageOf([], request.searchParams) : fail(404, "Not found."),
    );

    api.get("/stock-movements", (request) => {
      const params = request.searchParams;
      const itemId = params.get("stock_item_id");
      return pageOf(
        ledger.filter((movement) => itemId === null || movement.stock_item_id === itemId),
        params,
      );
    });

    api.post("/stock-movements", (request) => {
      const body = request.json() as {
        stock_item_id: string;
        movement_type: "issue_out" | "return_in";
        quantity: string;
        issued_to_staff_id: string | null;
        reference: string;
      };
      received.movements.push(body);
      return once(request, () => {
        const item = find(body.stock_item_id);
        if (!item) return fail(404, "Not found.");
        const quantity = toHundredths(body.quantity);
        const isIssue = body.movement_type === "issue_out";
        if (isIssue && quantity > toHundredths(item.current_quantity)) return shortage(item);
        const staffId = body.issued_to_staff_id;
        return {
          data: post(item, body.movement_type, isIssue ? -quantity : quantity, {
            issued_to_staff_id: staffId,
            issued_to_staff_name: staffId ? (options.staffNames?.[staffId] ?? null) : null,
            reference: body.reference,
          }),
        };
      });
    });

    // `:action` takes the colon with it, so this is every `/stock-movements:<action>`.
    api.post("/stock-movements:action", (request) => {
      if (request.params["action"] !== ":transfer") return fail(404, "Not found.");
      const body = request.json() as {
        from_item_id: string;
        to_item_id: string;
        quantity: string;
        reason: string;
      };
      received.transfers.push(body);
      return once(request, () => {
        const from = find(body.from_item_id);
        const to = find(body.to_item_id);
        if (!from || !to) return fail(404, "Not found.");
        const quantity = toHundredths(body.quantity);
        if (quantity > toHundredths(from.current_quantity)) return shortage(from);
        const extra = { transfer_id: uuid(), reason: body.reason };
        return {
          data: {
            outgoing: post(from, "transfer_out", -quantity, extra),
            incoming: post(to, "transfer_in", quantity, extra),
          },
        };
      });
    });
  };
}
