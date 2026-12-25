import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";

/** `Asset`'s wire shape (`apps/api/apps/inventory_assets/assets/serializers.py`). */
export interface Asset {
  id: string;
  asset_tag: string;
  name: string;
  asset_category_id: string | null;
  serial_no: string;
  campus_id: string;
  supplier_id: string | null;
  purchase_order_id: string | null;
  purchase_date: string | null;
  purchase_cost: string | null;
  warranty_expiry: string | null;
  photo_file_id: string | null;
  condition: string;
  status: "in_store" | "assigned" | "under_maintenance" | "disposed" | "lost";
  holder_staff_id: string | null;
  holder_room_id: string | null;
  holder_name: string | null;
  disposed_on: string | null;
  disposed_by: string | null;
  disposal_reason: string;
  created_at: string;
  updated_at: string;
}

/** `AssetAssignment`'s wire shape (`…/asset_assignments/serializers.py`). */
export interface AssetAssignment {
  id: string;
  asset_id: string;
  asset_tag: string;
  asset_name: string;
  assignee_type: "staff" | "room";
  staff_id: string | null;
  room_id: string | null;
  holder_name: string;
  assigned_on: string;
  due_back_on: string | null;
  returned_on: string | null;
  condition_on_return: string | null;
  status: "active" | "returned";
  created_at: string;
  updated_at: string;
}

const STAMPS = { created_at: "2026-01-02T09:00:00Z", updated_at: "2026-01-02T09:00:00Z" };

export function buildAsset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: uuid(),
    asset_tag: "AST-00001",
    name: "Dell Latitude",
    asset_category_id: null,
    serial_no: "SN-100",
    campus_id: "",
    supplier_id: null,
    purchase_order_id: null,
    purchase_date: null,
    purchase_cost: null,
    warranty_expiry: null,
    photo_file_id: null,
    condition: "good",
    status: "in_store",
    holder_staff_id: null,
    holder_room_id: null,
    holder_name: null,
    disposed_on: null,
    disposed_by: null,
    disposal_reason: "",
    ...STAMPS,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface InventoryAssetRequests {
  creates: unknown[];
  assigns: unknown[];
  bulkAssigns: unknown[];
  returns: unknown[];
  disposals: unknown[];
  labelPrints: unknown[];
}

export function emptyInventoryAssetRequests(): InventoryAssetRequests {
  return { creates: [], assigns: [], bulkAssigns: [], returns: [], disposals: [], labelPrints: [] };
}

interface Handover {
  staff_id?: string;
  room_id?: string;
  assigned_on: string;
  due_back_on: string | null;
}

export interface InventoryAssetsOptions {
  assets?: Asset[];
  /** Everyone and every room an asset can go to, by id. */
  holders?: Record<string, string>;
  /** The job `:print-labels` starts; its polls come from `jobsModule`. */
  labelJobId?: string;
  /** Where the finished label sheet is downloaded from. */
  labelSheetUrl?: string;
  received?: InventoryAssetRequests;
}

const STATE_NAMES: Record<Asset["status"], string> = {
  in_store: "in store",
  assigned: "assigned",
  under_maintenance: "under maintenance",
  disposed: "disposed",
  lost: "lost",
};

function refuse(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

/**
 * The asset register and its custody (module doc §16), holding state: an assignment, a return and
 * a disposal each show in the reads after them. The rules mirrored are the ones the screens show.
 */
export function inventoryAssetsModule(options: InventoryAssetsOptions = {}): MockModule {
  const assets = [...(options.assets ?? [])];
  const assignments: AssetAssignment[] = [];
  const received = options.received ?? emptyInventoryAssetRequests();
  const holders = options.holders ?? {};

  function handOver(asset: Asset, body: Handover) {
    const holderId = body.staff_id ?? body.room_id ?? "";
    asset.status = "assigned";
    asset.holder_staff_id = body.staff_id ?? null;
    asset.holder_room_id = body.room_id ?? null;
    asset.holder_name = holders[holderId] ?? null;
    assignments.unshift({
      id: uuid(),
      asset_id: asset.id,
      asset_tag: asset.asset_tag,
      asset_name: asset.name,
      assignee_type: body.staff_id ? "staff" : "room",
      staff_id: body.staff_id ?? null,
      room_id: body.room_id ?? null,
      holder_name: holders[holderId] ?? "",
      assigned_on: body.assigned_on,
      due_back_on: body.due_back_on,
      returned_on: null,
      condition_on_return: null,
      status: "active",
      ...STAMPS,
    });
  }

  /** The API's refusal for the first asset that is not in store; it names the asset. */
  function refusedHandover(field: string, rows: readonly Asset[]): MockResponse | undefined {
    const held = rows.find((asset) => asset.status !== "in_store");
    if (!held) return undefined;
    const state = STATE_NAMES[held.status];
    return refuse(field, `${held.asset_tag} is ${state}. Only an asset in store is assigned.`);
  }

  return (api) => {
    api.get("/assets", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = assets.filter((asset) => status === null || asset.status === status);
      return pageOf(ordered(matching, params.get("ordering") ?? "asset_tag"), params);
    });

    api.post("/assets", (request) => {
      const body = request.json() as Partial<Asset>;
      received.creates.push(body);
      const nextTag = `AST-${String(assets.length + 1).padStart(5, "0")}`;
      const created = buildAsset({ ...body, asset_tag: body.asset_tag || nextTag });
      assets.push(created);
      return ok(created, { status: 201 });
    });

    api.get("/assets/:assetId", (request) => {
      const match = assets.find((asset) => asset.id === request.params["assetId"]);
      return match ? ok(match) : fail(404, "Not found.");
    });

    // `:action` takes the colon with it, so this is every `/assets:<action>`.
    api.post("/assets:action", (request) => {
      const action = request.params["action"];
      if (action === ":print-labels") {
        received.labelPrints.push(request.json());
        return ok({ job_id: options.labelJobId, status: "queued" }, { status: 202 });
      }
      if (action !== ":bulk-assign") return fail(404, "Not found.");
      const body = request.json() as Handover & { asset_ids: string[] };
      received.bulkAssigns.push(body);
      const chosen = assets.filter((asset) => body.asset_ids.includes(asset.id));
      const refusal = refusedHandover("asset_ids", chosen);
      if (refusal) return refusal;
      for (const asset of chosen) handOver(asset, body);
      return ok(assignments.slice(0, chosen.length), { status: 201 });
    });

    // `/assets/{id}:assign` and `/assets/{id}:dispose`: one segment, split on the colon.
    api.post("/assets/:assetAction", (request) => {
      const [assetId, action] = (request.params["assetAction"] ?? "").split(":");
      const asset = assets.find((candidate) => candidate.id === assetId);
      if (!asset) return fail(404, "Not found.");
      if (action === "assign") {
        const body = request.json() as Handover;
        received.assigns.push(body);
        const refusal = refusedHandover("status", [asset]);
        if (refusal) return refusal;
        handOver(asset, body);
        return ok(assignments[0], { status: 201 });
      }
      if (action !== "dispose") return fail(404, "Not found.");
      const body = request.json() as { outcome: "disposed" | "lost"; reason: string };
      received.disposals.push(body);
      if (asset.status === "assigned") {
        return refuse("status", "This asset is assigned. Return it first.");
      }
      asset.status = body.outcome;
      asset.disposed_on = "2026-02-11";
      asset.disposal_reason = body.reason;
      return ok(asset);
    });

    api.get("/asset-assignments", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const matching = assignments.filter(
        (assignment) =>
          assignment.asset_id === params.get("asset_id") &&
          (status === null || assignment.status === status),
      );
      return pageOf(matching, params);
    });

    api.post("/asset-assignments/:assignmentAction", (request) => {
      const [assignmentId, action] = (request.params["assignmentAction"] ?? "").split(":");
      const assignment = assignments.find((candidate) => candidate.id === assignmentId);
      if (action !== "return" || !assignment) return fail(404, "Not found.");
      if (assignment.status === "returned") {
        return refuse("status", "This asset was already returned.");
      }
      const body = request.json() as { returned_on: string; condition: string };
      received.returns.push(body);
      Object.assign(assignment, {
        status: "returned",
        returned_on: body.returned_on,
        condition_on_return: body.condition,
      });
      const asset = assets.find((candidate) => candidate.id === assignment.asset_id);
      if (asset) {
        Object.assign(asset, {
          status: "in_store",
          condition: body.condition,
          holder_staff_id: null,
          holder_room_id: null,
          holder_name: null,
        });
      }
      return ok(assignment);
    });

    api.get("/assets/label-jobs/:jobId/file", (request) =>
      request.params["jobId"] === options.labelJobId
        ? ok({ download_url: options.labelSheetUrl })
        : fail(404, "Not found."),
    );
  };
}
