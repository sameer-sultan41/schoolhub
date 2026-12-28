import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { idempotentWrites } from "../idempotency";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";
import { isStale, nextVersion, staleVersion } from "../version";

/** `PurchaseOrderItem`'s wire shape (`apps/api/apps/inventory_assets/purchase_orders/serializers.py`). */
export interface PurchaseOrderLine {
  id: string;
  line_no: number;
  item_type: "stock_item" | "asset";
  stock_item_id: string | null;
  stock_item_name: string | null;
  unit: string | null;
  asset_category_id: string | null;
  asset_category_name: string | null;
  description: string;
  quantity: string;
  unit_price: string;
  line_total: string;
  received_quantity: string;
}

export interface PurchaseOrder {
  id: string;
  po_no: string;
  supplier_id: string;
  supplier_name: string;
  campus_id: string;
  campus_name: string;
  expense_category_id: string | null;
  status: string;
  expected_date: string | null;
  subtotal: string;
  tax_amount: string;
  total_amount: string;
  notes: string;
  lines: PurchaseOrderLine[];
  submitted_by: string | null;
  submitted_at: string | null;
  approval_tier: number | null;
  auto_approved: boolean;
  approved_by: string | null;
  approved_at: string | null;
  decision_note: string;
  order_date: string | null;
  ordered_at: string | null;
  closed_short_reason: string;
  cancel_reason: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** `PurchaseInvoice`'s wire shape (`…/purchase_invoices/serializers.py`). */
export interface PurchaseInvoice {
  id: string;
  purchase_order_id: string;
  po_no: string;
  supplier_id: string;
  supplier_name: string;
  invoice_no: string;
  invoice_date: string;
  amount: string;
  tax_amount: string;
  payment_method: string | null;
  expense_category_id: string | null;
  file_id: string | null;
  variance_note: string;
  expense_id: string | null;
  expense_status: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

const STAMPS = { created_at: "2026-01-10T09:00:00Z", updated_at: "2026-01-10T09:00:00Z" };
const ORDER_DATE = "2026-01-12";

/** Ten reams of paper at 450.50, none received. */
export function buildPurchaseOrderLine(
  overrides: Partial<PurchaseOrderLine> = {},
): PurchaseOrderLine {
  return {
    id: uuid(),
    line_no: 1,
    item_type: "stock_item",
    stock_item_id: uuid(),
    stock_item_name: "A4 paper",
    unit: "ream",
    asset_category_id: null,
    asset_category_name: null,
    description: "",
    quantity: "10.00",
    unit_price: "450.50",
    line_total: "4505.00",
    received_quantity: "0.00",
    ...overrides,
  };
}

export function buildPurchaseOrder(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id: uuid(),
    po_no: "PO-2026-00001",
    supplier_id: uuid(),
    supplier_name: "Paper World",
    campus_id: "",
    campus_name: "Main Campus",
    expense_category_id: null,
    status: "draft",
    expected_date: null,
    subtotal: "4505.00",
    tax_amount: "0.00",
    total_amount: "4505.00",
    notes: "",
    lines: [buildPurchaseOrderLine()],
    submitted_by: null,
    submitted_at: null,
    approval_tier: null,
    auto_approved: false,
    approved_by: null,
    approved_at: null,
    decision_note: "",
    order_date: null,
    ordered_at: null,
    closed_short_reason: "",
    cancel_reason: "",
    created_by: null,
    ...STAMPS,
    ...overrides,
  };
}

export function buildPurchaseInvoice(overrides: Partial<PurchaseInvoice> = {}): PurchaseInvoice {
  return {
    id: uuid(),
    purchase_order_id: "",
    po_no: "PO-2026-00001",
    supplier_id: "",
    supplier_name: "Paper World",
    invoice_no: "INV-1",
    invoice_date: "2026-01-21",
    amount: "3000.00",
    tax_amount: "0.00",
    payment_method: null,
    expense_category_id: null,
    file_id: null,
    variance_note: "",
    expense_id: null,
    expense_status: null,
    created_by: null,
    ...STAMPS,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface PurchasingRequests {
  creates: unknown[];
  approvals: unknown[];
  receipts: { body: unknown; idempotencyKey: string | undefined }[];
  invoiceCreates: unknown[];
  invoiceUpdates: unknown[];
}

export function emptyPurchasingRequests(): PurchasingRequests {
  return { creates: [], approvals: [], receipts: [], invoiceCreates: [], invoiceUpdates: [] };
}

export interface InventoryPurchasingOptions {
  orders?: PurchaseOrder[];
  invoices?: PurchaseInvoice[];
  stockItems?: { id: string; name: string; unit: string; campus_id: string; status: string }[];
  suppliers?: { id: string; name: string }[];
  campuses?: { id: string; name: string }[];
  /** Who writes: `created_by` and `submitted_by` of what the stubs record. */
  writerId?: string;
  /** Nobody but the submitter may approve, so submitting is refused. */
  hasNoApprover?: boolean;
  /** The first delivery is recorded, but its answer is a server error. */
  losesFirstReceipt?: boolean;
  /** What another user changes on an order just before the first approval arrives. */
  changedBeforeApproval?: Partial<PurchaseOrder>;
  received?: PurchasingRequests;
}

/** Amounts here stay far below where a float loses a hundredth. */
const cents = (value: string) => Math.round(Number(value) * 100);
const amount = (value: number) => (value / 100).toFixed(2);

function refuse(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/** What the order's lines come to at `quantity`. */
function valueOf(order: PurchaseOrder, quantity: "quantity" | "received_quantity"): number {
  return order.lines.reduce(
    (sum, line) => sum + Math.round((cents(line[quantity]) * cents(line.unit_price)) / 100),
    0,
  );
}

const ENDED = [null, "rejected", "reversed"];

/**
 * Purchase orders, their receipts and invoices (module doc §16), holding state: each step shows in
 * the reads after it. The rules mirrored are the ones the screens show.
 */
export function inventoryPurchasingModule(options: InventoryPurchasingOptions = {}): MockModule {
  const orders = [...(options.orders ?? [])];
  const invoices = [...(options.invoices ?? [])];
  const receipts: { purchase_order_id: string; lines: unknown[] }[] = [];
  const once = idempotentWrites();
  let changedBeforeApproval = options.changedBeforeApproval;
  let isReceiptToLose = options.losesFirstReceipt === true;
  const received = options.received ?? emptyPurchasingRequests();
  const writerId = options.writerId ?? null;
  const nameOf = (rows: { id: string; name: string }[] | undefined, id: string) =>
    rows?.find((row) => row.id === id)?.name ?? "";

  /** Each step's status before and after, and what else it changes. */
  const steps: Record<
    string,
    {
      from: string[];
      /** The body names the version of the order that the user saw. */
      isVersioned?: true;
      to: string;
      change?: (order: PurchaseOrder, body: never) => void;
    }
  > = {
    submit: {
      from: ["draft"],
      isVersioned: true,
      to: "pending_approval",
      change: (order) => {
        order.submitted_by = writerId;
        order.submitted_at = "2026-01-11T09:00:00Z";
        order.decision_note = "";
      },
    },
    approve: {
      from: ["pending_approval"],
      isVersioned: true,
      to: "approved",
      change: (order) => {
        order.approved_at = "2026-01-11T10:00:00Z";
      },
    },
    reject: {
      from: ["pending_approval"],
      isVersioned: true,
      to: "draft",
      change: (order, body: { decision_note: string }) => {
        order.submitted_by = null;
        order.submitted_at = null;
        order.decision_note = body.decision_note;
      },
    },
    order: {
      from: ["approved"],
      to: "ordered",
      change: (order, body: { order_date?: string | null }) => {
        order.order_date = body.order_date ?? ORDER_DATE;
      },
    },
  };

  function receive(order: PurchaseOrder, body: ReceiveBody): MockResponse {
    if (isStale(order, body)) return staleVersion();
    const arrived = body.lines.map((row, index) => {
      const line = order.lines.find((candidate) => candidate.id === row.id);
      return { row, index, line };
    });
    for (const { row, index, line } of arrived) {
      if (!line) return refuse(`lines.${index}.id`, "This line is not on the order.");
      const owed = cents(line.quantity) - cents(line.received_quantity);
      if (cents(row.quantity) > owed) {
        return refuse(`lines.${index}.quantity`, `Only ${amount(owed)} left to receive.`);
      }
    }
    const receipt = {
      id: uuid(),
      purchase_order_id: order.id,
      received_on: body.received_on,
      delivery_note_no: body.delivery_note_no,
      received_by: writerId,
      created_at: STAMPS.created_at,
      lines: arrived.map(({ row, line }) => ({
        ...line,
        id: uuid(),
        purchase_order_item_id: row.id,
        quantity: row.quantity,
      })),
    };
    for (const { row, line } of arrived) {
      if (line)
        line.received_quantity = amount(cents(line.received_quantity) + cents(row.quantity));
    }
    receipts.unshift(receipt);
    const isComplete = order.lines.every(
      (line) => cents(line.received_quantity) === cents(line.quantity),
    );
    order.status = isComplete ? "received" : "partially_received";
    order.updated_at = nextVersion(order.updated_at);
    return ok(receipt);
  }

  return (api) => {
    api.get("/stock-items", (request) => {
      const params = request.searchParams;
      const search = (params.get("search") ?? "").toLowerCase();
      const matching = (options.stockItems ?? []).filter(
        (item) =>
          item.campus_id === params.get("campus_id") &&
          item.status === params.get("status") &&
          item.name.toLowerCase().includes(search),
      );
      return pageOf(ordered(matching, params.get("ordering") ?? "name"), params);
    });

    api.get("/purchase-orders", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = orders
        .filter((order) => status === null || order.status === status)
        .map(({ lines, ...order }) => ({ ...order, line_count: lines.length }));
      return pageOf(ordered(matching, params.get("ordering") ?? "po_no"), params);
    });

    api.post("/purchase-orders", (request) => {
      const body = request.json() as Partial<PurchaseOrder>;
      received.creates.push(body);
      const lines = (body.lines ?? []).map((line, index) =>
        buildPurchaseOrderLine({
          ...line,
          line_no: index + 1,
          stock_item_name: nameOf(options.stockItems, line.stock_item_id ?? ""),
          line_total: amount(Math.round((cents(line.quantity) * cents(line.unit_price)) / 100)),
        }),
      );
      const created = buildPurchaseOrder({
        ...body,
        lines,
        po_no: `PO-2026-${String(orders.length + 1).padStart(5, "0")}`,
        supplier_name: nameOf(options.suppliers, body.supplier_id ?? ""),
        campus_name: nameOf(options.campuses, body.campus_id ?? ""),
        created_by: writerId,
      });
      const subtotal = valueOf(created, "quantity");
      created.subtotal = amount(subtotal);
      created.total_amount = amount(subtotal + cents(created.tax_amount));
      orders.push(created);
      return ok(created, { status: 201 });
    });

    api.get("/purchase-orders/:orderId", (request) => {
      const match = orders.find((order) => order.id === request.params["orderId"]);
      return match ? ok(match) : fail(404, "Not found.");
    });

    // `/purchase-orders/{id}:submit` and the rest: one segment, split on the colon.
    api.post("/purchase-orders/:orderAction", (request) => {
      const [orderId, action = ""] = (request.params["orderAction"] ?? "").split(":");
      const order = orders.find((candidate) => candidate.id === orderId);
      if (!order) return fail(404, "Not found.");
      if (action === "receive") {
        const body = request.json() as ReceiveBody;
        received.receipts.push({ body, idempotencyKey: request.headers["idempotency-key"] });
        const answer = once(request, () => receive(order, body));
        if (answer.status !== 200 || !isReceiptToLose) return answer;
        isReceiptToLose = false;
        return fail(500, "Something went wrong.");
      }
      const step = steps[action];
      if (!step) return fail(404, "Not found.");
      const body = request.json() as { updated_at?: string };
      if (action === "approve") {
        received.approvals.push(body);
        if (changedBeforeApproval) {
          Object.assign(order, changedBeforeApproval, {
            updated_at: nextVersion(order.updated_at),
          });
          changedBeforeApproval = undefined;
        }
      }
      if (step.isVersioned && isStale(order, body)) return staleVersion();
      if (!step.from.includes(order.status)) {
        return refuse("status", `This order is ${order.status}.`);
      }
      if (action === "submit" && options.hasNoApprover) {
        return refuse(
          "approval_tier",
          "Nobody else can approve this order. Have an administrator name an approver.",
        );
      }
      order.status = step.to;
      step.change?.(order, body as never);
      order.updated_at = nextVersion(order.updated_at);
      return ok(order);
    });

    api.get("/purchase-orders/:orderId/receipts", (request) =>
      pageOf(
        receipts.filter((receipt) => receipt.purchase_order_id === request.params["orderId"]),
        request.searchParams,
      ),
    );

    api.get("/purchase-orders/:orderId/match", (request) => {
      const order = orders.find((candidate) => candidate.id === request.params["orderId"]);
      if (!order) return fail(404, "Not found.");
      const own = invoices.filter((invoice) => invoice.purchase_order_id === order.id);
      const billed = own.reduce((sum, invoice) => sum + cents(invoice.amount), 0);
      const value = valueOf(order, "received_quantity");
      return ok({
        lines: order.lines.map((line) => ({
          line_id: line.id,
          line_no: line.line_no,
          item_type: line.item_type,
          stock_item_name: line.stock_item_name,
          description: line.description,
          unit_price: line.unit_price,
          ordered_quantity: line.quantity,
          received_quantity: line.received_quantity,
          remaining_quantity: amount(cents(line.quantity) - cents(line.received_quantity)),
          received_value: amount(
            Math.round((cents(line.received_quantity) * cents(line.unit_price)) / 100),
          ),
        })),
        ordered: amount(valueOf(order, "quantity")),
        received: amount(value),
        billed: amount(billed),
        billed_tax: amount(own.reduce((sum, invoice) => sum + cents(invoice.tax_amount), 0)),
        received_not_billed: amount(value - billed),
      });
    });

    api.get("/purchase-invoices", (request) =>
      pageOf(
        invoices.filter(
          (invoice) => invoice.purchase_order_id === request.searchParams.get("purchase_order_id"),
        ),
        request.searchParams,
      ),
    );

    // With finance on, a new invoice becomes a submitted expense.
    api.post("/purchase-invoices", (request) => {
      const body = request.json() as Partial<PurchaseInvoice>;
      received.invoiceCreates.push(body);
      const created = buildPurchaseInvoice({
        ...body,
        expense_id: uuid(),
        expense_status: "submitted",
      });
      invoices.push(created);
      return ok(created, { status: 201 });
    });

    api.patch("/purchase-invoices/:invoiceId", (request) => {
      const invoice = invoices.find((row) => row.id === request.params["invoiceId"]);
      if (!invoice) return fail(404, "Not found.");
      const body = request.json() as Partial<PurchaseInvoice>;
      received.invoiceUpdates.push(body);
      Object.assign(invoice, body);
      return ok(invoice);
    });

    api.post("/purchase-invoices/:invoiceAction", (request) => {
      const [invoiceId, action] = (request.params["invoiceAction"] ?? "").split(":");
      const invoice = invoices.find((row) => row.id === invoiceId);
      if (action !== "post-expense" || !invoice) return fail(404, "Not found.");
      if (ENDED.includes(invoice.expense_status)) {
        Object.assign(invoice, { expense_id: uuid(), expense_status: "submitted" });
      }
      return ok(invoice);
    });
  };
}

interface ReceiveBody {
  updated_at: string;
  received_on: string;
  delivery_note_no: string;
  lines: { id: string; quantity: string }[];
}
