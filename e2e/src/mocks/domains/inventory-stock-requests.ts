import type { ApiSchemas } from "@schoolhub/api-client";

import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { idempotentWrites } from "../idempotency";
import { isStale, nextVersion, staleVersion } from "../version";
import { nameOf, ordered, pageOf, type Named } from "../list";
import type { MockModule } from "../router";

export type StockRequest = ApiSchemas["StockRequest"];
export type StockCatalogItem = ApiSchemas["StockCatalogItem"];

export function buildStockCatalogItem(overrides: Partial<StockCatalogItem> = {}): StockCatalogItem {
  return { id: uuid(), name: "Chalk", unit: "box", campus_id: "", ...overrides };
}

export function buildStockRequest(overrides: Partial<StockRequest> = {}): StockRequest {
  return {
    id: uuid(),
    requested_by_staff_id: uuid(),
    requested_by_staff_name: "Bilal Ahmed",
    campus_id: "",
    campus_name: "Main Campus",
    needed_by: null,
    purpose: "",
    status: "submitted",
    decided_by: null,
    decided_at: null,
    decision_note: "",
    items: [],
    created_at: "2026-01-02T09:00:00Z",
    updated_at: "2026-01-02T09:00:00Z",
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface StockRequestCalls {
  creates: unknown[];
  issues: unknown[];
}

export function emptyStockRequestCalls(): StockRequestCalls {
  return { creates: [], issues: [] };
}

export interface StockRequestsOptions {
  catalog?: StockCatalogItem[];
  requests?: StockRequest[];
  /** Where the caller can ask. `GET /campuses` is not this list: it is empty for a teacher. */
  campuses?: Named[];
  /** The staff record `?mine=true` narrows to and a new request is made for. */
  requester: Named;
  received?: StockRequestCalls;
}

interface Lines {
  items: { item_id: string; quantity: string }[];
}

/**
 * Stock requests of a school that needs no approval (module doc §16), holding state: a request
 * and each part issued show in the reads after them. An issue over what is owed is
 * refused, one sent again with its key hands over nothing more, and one that names an old version
 * gets 409.
 */
export function stockRequestsModule(options: StockRequestsOptions): MockModule {
  const catalog = options.catalog ?? [];
  const requests = [...(options.requests ?? [])];
  const received = options.received ?? emptyStockRequestCalls();
  const { requester } = options;
  const once = idempotentWrites();

  function issue(request: StockRequest, body: Lines & { updated_at: string }): MockResponse {
    if (isStale(request, body)) return staleVersion();
    const issued = request.items.map((line) => {
      const sent = body.items.find((item) => item.item_id === line.item_id);
      return { line, total: Number(line.issued_quantity) + Number(sent?.quantity ?? 0) };
    });
    const over = issued.find(({ line, total }) => total > Number(line.quantity))?.line;
    if (over) {
      const left = (Number(over.quantity) - Number(over.issued_quantity)).toFixed(2);
      const message = `Only ${left} ${over.unit} left to issue.`;
      return fail(422, message, {
        code: "domain_rule_violation",
        details: [{ field: "items.0.quantity", issue: message }],
      });
    }
    const isComplete = issued.every(({ line, total }) => total === Number(line.quantity));
    const changed: StockRequest = {
      ...request,
      status: isComplete ? "issued" : "partially_issued",
      items: issued.map(({ line, total }) => ({ ...line, issued_quantity: total.toFixed(2) })),
      updated_at: nextVersion(request.updated_at),
    };
    requests[requests.indexOf(request)] = changed;
    return ok(changed);
  }

  return (api) => {
    api.get("/stock-catalog", (request) => {
      const params = request.searchParams;
      const search = (params.get("search") ?? "").toLowerCase();
      const matching = catalog.filter(
        (item) =>
          item.campus_id === params.get("campus_id") && item.name.toLowerCase().includes(search),
      );
      return pageOf(ordered(matching, params.get("ordering") ?? "name"), params);
    });

    api.get("/stock-catalog/campuses", () =>
      ok((options.campuses ?? []).map(({ id, name }) => ({ id, name }))),
    );

    api.get("/stock-requests", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = requests.filter(
        (row) =>
          (status === null || row.status === status) &&
          (params.get("mine") !== "true" || row.requested_by_staff_id === requester.id),
      );
      return pageOf(ordered(matching, params.get("ordering") ?? "-created_at"), params);
    });

    api.get("/stock-requests/:requestId", (request) => {
      const match = requests.find((row) => row.id === request.params["requestId"]);
      return match ? ok(match) : fail(404, "Not found.");
    });

    api.post("/stock-requests", (request) => {
      const body = request.json() as Lines & {
        campus_id: string;
        needed_by: string | null;
        purpose: string;
      };
      received.creates.push(body);
      const created = buildStockRequest({
        requested_by_staff_id: requester.id,
        requested_by_staff_name: requester.name,
        campus_id: body.campus_id,
        campus_name: nameOf(options.campuses ?? [], body.campus_id) ?? "",
        needed_by: body.needed_by,
        purpose: body.purpose,
        items: body.items.map(({ item_id, quantity }) => {
          const item = catalog.find((candidate) => candidate.id === item_id);
          return {
            item_id,
            item_name: item?.name ?? "",
            unit: item?.unit ?? "",
            quantity: Number(quantity).toFixed(2),
            issued_quantity: "0.00",
          };
        }),
      });
      requests.unshift(created);
      return ok(created, { status: 201 });
    });

    // `/stock-requests/{id}:issue`: one segment, split on the colon.
    api.post("/stock-requests/:requestAction", (request) => {
      const [requestId, action] = (request.params["requestAction"] ?? "").split(":");
      const match = requests.find((row) => row.id === requestId);
      if (!match || action !== "issue") return fail(404, "Not found.");
      const body = request.json() as Lines & { updated_at: string };
      received.issues.push(body);
      return once(request, () => issue(match, body));
    });
  };
}
