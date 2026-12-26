import type { ApiSchemas } from "@schoolhub/api-client";

import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { nameOf, ordered, pageOf, type Named } from "../list";
import type { MockModule } from "../router";

export type InventoryStockAudit = ApiSchemas["InventoryStockAudit"];
export type StockAuditLine = ApiSchemas["StockAuditItem"];
export type StockAdjustment = ApiSchemas["StockAdjustment"];

/** An item on the shelves: what the records say is there. */
export interface CountedStock {
  id: string;
  name: string;
  unit: string;
  sku: string;
  balance: string;
}

export function buildCountedStock(overrides: Partial<CountedStock> = {}): CountedStock {
  return { id: uuid(), name: "Chalk", unit: "box", sku: "CHK-1", balance: "20.00", ...overrides };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface StockAuditCalls {
  starts: unknown[];
  counts: unknown[];
}

export function emptyStockAuditCalls(): StockAuditCalls {
  return { starts: [], counts: [] };
}

export interface InventoryStockAuditsOptions {
  stock: CountedStock[];
  campuses: Named[];
  /** Who is signed in; a spec that switches users changes `userId`. */
  session: { userId: string };
  received?: StockAuditCalls;
}

const NOW = "2026-02-10T09:00:00Z";

function ruleBroken(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/**
 * Stock counts and the adjustments they ask for (module doc §16), holding state: a count is
 * compared with the balance when it is entered, closing asks for one adjustment per difference,
 * and approving one, which whoever closed the count cannot do, moves the balance.
 */
export function inventoryStockAuditsModule(options: InventoryStockAuditsOptions): MockModule {
  const { campuses, session } = options;
  const stock = options.stock.map((item) => ({ ...item }));
  const received = options.received ?? emptyStockAuditCalls();
  const audits: InventoryStockAudit[] = [];
  const lines = new Map<string, StockAuditLine[]>();
  const adjustments: StockAdjustment[] = [];

  const linesOf = (audit: InventoryStockAudit) => lines.get(audit.id) ?? [];
  const isDifferent = (line: StockAuditLine) => Number(line.variance ?? 0) !== 0;
  const withProgress = (audit: InventoryStockAudit): InventoryStockAudit => ({
    ...audit,
    counted_count: linesOf(audit).filter((line) => line.counted_quantity !== null).length,
    variance_count: linesOf(audit).filter(isDifferent).length,
  });
  const find = (id: string | undefined) => audits.find((audit) => audit.id === id);
  const balanceOf = (itemId: string) => stock.find((item) => item.id === itemId)?.balance ?? "0.00";

  function start(campusId: string): InventoryStockAudit {
    const audit: InventoryStockAudit = {
      id: uuid(),
      campus_id: campusId,
      campus_name: nameOf(campuses, campusId) ?? "",
      asset_category_id: null,
      asset_category_name: null,
      status: "counting",
      started_at: NOW,
      closed_at: null,
      closed_by: null,
      item_count: stock.length,
      counted_count: 0,
      variance_count: 0,
      created_at: NOW,
    };
    audits.unshift(audit);
    lines.set(
      audit.id,
      stock.map((item) => ({
        stock_item_id: item.id,
        stock_item_name: item.name,
        unit: item.unit,
        sku: item.sku,
        expected_quantity: null,
        counted_quantity: null,
        variance: null,
        counted_at: null,
        note: "",
      })),
    );
    return audit;
  }

  function enter(
    audit: InventoryStockAudit,
    sent: { stock_item_id: string; counted_quantity: string | null }[],
  ) {
    for (const { stock_item_id, counted_quantity } of sent) {
      const line = linesOf(audit).find((candidate) => candidate.stock_item_id === stock_item_id);
      const balance = balanceOf(stock_item_id);
      if (!line) continue;
      if (counted_quantity === null) {
        // Not counted, which is not zero.
        Object.assign(line, {
          expected_quantity: null,
          counted_quantity: null,
          variance: null,
          counted_at: null,
        });
        continue;
      }
      Object.assign(line, {
        expected_quantity: balance,
        counted_quantity: Number(counted_quantity).toFixed(2),
        variance: (Number(counted_quantity) - Number(balance)).toFixed(2),
        counted_at: NOW,
      });
    }
  }

  function close(audit: InventoryStockAudit) {
    Object.assign(audit, { status: "closed", closed_at: NOW, closed_by: session.userId });
    for (const line of linesOf(audit).filter(isDifferent)) {
      adjustments.unshift({
        id: uuid(),
        stock_item_id: line.stock_item_id,
        stock_item_name: line.stock_item_name,
        unit: line.unit,
        campus_id: audit.campus_id,
        current_quantity: balanceOf(line.stock_item_id),
        kind: "adjustment",
        quantity_delta: line.variance ?? "0.00",
        reason: `Stock audit: expected ${line.expected_quantity}, counted ${line.counted_quantity}.`,
        status: "pending",
        requested_by: session.userId,
        decided_by: null,
        decided_at: null,
        decision_note: "",
        movement_id: null,
        stock_audit_id: audit.id,
        created_at: NOW,
      });
    }
  }

  return (api) => {
    api.get("/inventory-stock-audits", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = audits
        .filter((audit) => status === null || audit.status === status)
        .map(withProgress);
      return pageOf(ordered(matching, params.get("ordering") ?? "-started_at"), params);
    });

    api.post("/inventory-stock-audits", (request) => {
      const body = request.json() as { campus_id: string };
      received.starts.push(body);
      return ok(start(body.campus_id), { status: 201 });
    });

    api.get("/inventory-stock-audits/:auditId", (request) => {
      const audit = find(request.params["auditId"]);
      return audit ? ok(withProgress(audit)) : fail(404, "Not found.");
    });

    api.get("/inventory-stock-audits/:auditId/items", (request) => {
      const audit = find(request.params["auditId"]);
      if (!audit) return fail(404, "Not found.");
      return pageOf(ordered(linesOf(audit), "stock_item_name"), request.searchParams);
    });

    api.patch("/inventory-stock-audits/:auditId/items", (request) => {
      const audit = find(request.params["auditId"]);
      if (!audit) return fail(404, "Not found.");
      const body = request.json() as {
        items: { stock_item_id: string; counted_quantity: string | null }[];
      };
      received.counts.push(body);
      enter(audit, body.items);
      return ok(withProgress(audit));
    });

    // `/inventory-stock-audits/{id}:close`: one segment, split on the colon.
    api.post("/inventory-stock-audits/:auditAction", (request) => {
      const [auditId, action] = (request.params["auditAction"] ?? "").split(":");
      const audit = find(auditId);
      if (!audit || action !== "close") return fail(404, "Not found.");
      if (audit.status !== "counting") {
        return ruleBroken("status", `This audit is already ${audit.status}.`);
      }
      close(audit);
      return ok(withProgress(audit));
    });

    api.get("/stock-adjustments", (request) => {
      const params = request.searchParams;
      const matching = adjustments
        .filter((row) =>
          (["status", "stock_item_id", "stock_audit_id"] as const).every(
            (field) => params.get(field) === null || params.get(field) === row[field],
          ),
        )
        .map((row) => ({ ...row, current_quantity: balanceOf(row.stock_item_id) }));
      return pageOf(ordered(matching, params.get("ordering") ?? "-created_at"), params);
    });

    api.post("/stock-adjustments/:adjustmentAction", (request) => {
      const [adjustmentId, action] = (request.params["adjustmentAction"] ?? "").split(":");
      const adjustment = adjustments.find((row) => row.id === adjustmentId);
      if (!adjustment || action !== "approve") return fail(404, "Not found.");
      if (adjustment.requested_by === session.userId) {
        return ruleBroken("decided_by", "The user who requested an adjustment cannot decide it.");
      }
      const item = stock.find((candidate) => candidate.id === adjustment.stock_item_id);
      if (item) {
        item.balance = (Number(item.balance) + Number(adjustment.quantity_delta)).toFixed(2);
      }
      Object.assign(adjustment, {
        status: "approved",
        decided_by: session.userId,
        decided_at: NOW,
        movement_id: uuid(),
      });
      return ok({ ...adjustment, current_quantity: balanceOf(adjustment.stock_item_id) });
    });
  };
}
