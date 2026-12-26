import { randomUUID } from "node:crypto";
import type { ApiClient } from "@schoolhub/api-client";
import { buildLiveCampus } from "@/data/live-factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { createLiveSession } from "@/lib/live-api";
import { refusal } from "@/lib/live-fees";
import { E2E_FINANCE_OWNER_EMAIL } from "@/lib/seed-constants";

/**
 * Live lane — requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command). No browser: the screens are
 * `tests/dashboard/inventory-*.spec.ts`'s job.
 *
 * inventory-assets.md from a purchase order to stock and finance: an order is drafted and submitted
 * by the admin, who may not approve it, approved by a second school owner, placed and received in
 * part, then billed. What only the real stack proves: the approver is compared with the real
 * creator, a repeated receipt posts the stock once, the balance and the average cost come from the
 * goods received, the bill becomes one finance expense for the same amounts, the stock valuation
 * agrees, and another school's admin gets a 404 for the order, the stock item and the invoice, and
 * for a receipt sent to the order. The expense is not probed: that is fees-finance's own.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): the worker's two shared admin sessions and
 * one login as the approver. Nothing refreshes.
 */

interface Identified {
  id: string;
}

interface Order extends Identified {
  status: string;
  /** The version the next action names (ADR-0051). */
  updated_at: string;
  subtotal: string;
  order_date: string | null;
  lines: Identified[];
}

interface StockItem extends Identified {
  current_quantity: string;
  unit_cost: string | null;
}

interface PurchaseInvoice extends Identified {
  expense_id: string | null;
}

/** An expense category on the seeded chart's first expense account. */
async function newExpenseCategory(admin: ApiClient, tag: string): Promise<Identified> {
  const accounts = await admin.get<Identified[]>("/ledger-accounts", {
    query: { account_type: "expense" },
  });
  const account = accounts.data[0];
  if (!account) throw new Error("the seeded chart has no expense account");
  const body = { name: `E2E supplies ${tag}`, code: `E2E-${tag}`, ledger_account: account.id };
  return (await admin.post<Identified>("/expense-categories", body)).data;
}

test.describe("inventory journey (real API, purchase order to stock and expense)", () => {
  test("a received order moves the balance, its bill records the expense, and another school cannot reach the order, item or invoice", async ({
    liveApiClient: admin,
    liveOtherTenantApiClient: otherSchool,
  }) => {
    test.slow();
    const tag = randomUUID().slice(0, 8);

    // --- 1. A campus, a supplier, an item with no stock, and a category to book the bill to. ---
    const campus = (await admin.post<Identified>("/campuses", buildLiveCampus())).data;
    const supplierName = `E2E Paper World ${tag}`;
    const supplier = (await admin.post<Identified>("/suppliers", { name: supplierName })).data;
    const item = (
      await admin.post<StockItem>("/stock-items", {
        name: `E2E paper ${tag}`,
        sku: `E2E-${tag}`,
        unit: "ream",
        campus_id: campus.id,
      })
    ).data;
    expect(item.current_quantity).toBe("0.00");
    const category = await newExpenseCategory(admin, tag);

    // --- 2. The order: 10 reams at 1,250.50, submitted. ---
    const draft = (
      await admin.post<Order>("/purchase-orders", {
        supplier_id: supplier.id,
        campus_id: campus.id,
        expense_category_id: category.id,
        lines: [
          {
            item_type: "stock_item",
            stock_item_id: item.id,
            quantity: "10.00",
            unit_price: "1250.50",
          },
        ],
      })
    ).data;
    expect(draft).toMatchObject({ status: "draft", subtotal: "12505.00" });
    const path = `/purchase-orders/${draft.id}`;
    const submitted = (await admin.post<Order>(`${path}:submit`, { updated_at: draft.updated_at }))
      .data;
    expect(submitted.status).toBe("pending_approval");

    // --- 3. Its author may not approve it; a second school owner may. ---
    const seen = { updated_at: submitted.updated_at };
    const self = await refusal(admin.post(`${path}:approve`, seen));
    expect(self.status).toBe(422);
    expect(self.message).toContain("Someone other than the order's creator");
    const approver = await createLiveSession({
      identifier: E2E_FINANCE_OWNER_EMAIL,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    expect((await approver.post<Order>(`${path}:approve`, seen)).data.status).toBe("approved");

    // --- 4. Placed, then 6 of the 10 received. The same receipt sent twice posts once. ---
    const placed = (await admin.post<Order>(`${path}:order`)).data;
    expect(placed.status).toBe("ordered");
    const [line] = placed.lines;
    if (!line || !placed.order_date) throw new Error("expected a placed order with its one line");
    const receipt = {
      updated_at: placed.updated_at,
      // The school's own today, which is the only day a new order can be received on.
      received_on: placed.order_date,
      delivery_note_no: `DN-${tag}`,
      lines: [{ id: line.id, quantity: "6.00" }],
    };
    const idempotencyKey = randomUUID();
    const first = await admin.post<Identified>(`${path}:receive`, receipt, { idempotencyKey });
    const repeated = await admin.post<Identified>(`${path}:receive`, receipt, { idempotencyKey });
    expect(repeated.data.id).toBe(first.data.id);
    // The same body under a new key is a second delivery typed over the order as it was before.
    const stale = admin.post(`${path}:receive`, receipt, { idempotencyKey: randomUUID() });
    expect((await refusal(stale)).status).toBe(409);

    const stocked = (await admin.get<StockItem>(`/stock-items/${item.id}`)).data;
    expect(stocked).toMatchObject({ current_quantity: "6.00", unit_cost: "1250.50" });
    expect((await admin.get<Order>(path)).data.status).toBe("partially_received");

    // --- 5. The bill for what came in is one finance expense, for the same amounts. ---
    const invoice = (
      await admin.post<PurchaseInvoice>("/purchase-invoices", {
        purchase_order_id: draft.id,
        invoice_no: `INV-${tag}`,
        invoice_date: placed.order_date,
        amount: "7503.00",
        tax_amount: "750.30",
      })
    ).data;
    if (!invoice.expense_id) throw new Error("expected the bill to record an expense");
    const expense = (await admin.get(`/expenses/${invoice.expense_id}`)).data;
    expect(expense).toMatchObject({
      amount: "7503.00",
      tax_amount: "750.30",
      gross_amount: "8253.30",
      status: "submitted",
      vendor_name: supplierName,
      campus: campus.id,
      expense_category: category.id,
      source_module: "inventory_assets",
      source_reference: invoice.id,
    });
    expect((await admin.get(`${path}/match`)).data).toMatchObject({
      ordered: "12505.00",
      received: "7503.00",
      billed: "7503.00",
      billed_tax: "750.30",
      received_not_billed: "0.00",
    });

    // --- 6. The stock valuation of the new campus is that stock and nothing else. ---
    const valuation = await admin.get<{ stock_item_id: string; value: string }[]>(
      "/inventory/reports/stock-valuation",
      { query: { campus_id: campus.id } },
    );
    expect(valuation.data).toEqual([
      expect.objectContaining({ stock_item_id: item.id, value: "7503.00" }),
    ]);
    expect(valuation.meta).toMatchObject({ totals: { value: "7503.00" } });

    // --- 7. Another school's admin: 404, never 403, to read or to act; and nothing moved. ---
    for (const probe of [
      () => otherSchool.get(path),
      () => otherSchool.get(`/stock-items/${item.id}`),
      () => otherSchool.get(`/purchase-invoices/${invoice.id}`),
      () => otherSchool.post(`${path}:receive`, receipt, { idempotencyKey: randomUUID() }),
    ]) {
      expect((await refusal(probe())).status).toBe(404);
    }
    const after = (await admin.get<StockItem>(`/stock-items/${item.id}`)).data;
    expect(after.current_quantity).toBe("6.00");
  });
});
