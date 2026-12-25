import type { StockCatalogRecord, StockRequestRecord } from "../stock-requests-type";

export const REQUEST_ID = "1f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c";
/** When the request last changed: what an issue sends back. */
export const REQUEST_VERSION = "2026-12-20T09:00:00.123456Z";
export const OTHER_REQUEST_ID = "2f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c";
export const REQUEST_CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
export const REQUESTER_STAFF_ID = "9c3f2e4a-8d5f-4c7a-9e32-4f5a6b7c8d92";
export const CHALK_ID = "3a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";
export const MARKER_ID = "4a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";

export const CATALOG: StockCatalogRecord[] = [
  { id: CHALK_ID, name: "Chalk", unit: "box", campus_id: REQUEST_CAMPUS_ID },
  { id: MARKER_ID, name: "Marker", unit: "piece", campus_id: REQUEST_CAMPUS_ID },
];

/** A request waiting for a decision, as `GET /stock-requests` returns it. */
export function requestRecord(overrides: Partial<StockRequestRecord> = {}): StockRequestRecord {
  return {
    id: REQUEST_ID,
    requested_by_staff_id: REQUESTER_STAFF_ID,
    requested_by_staff_name: "Ayesha Khan",
    campus_id: REQUEST_CAMPUS_ID,
    campus_name: "Main Campus",
    needed_by: "2027-01-10",
    purpose: "Term start",
    status: "submitted",
    decided_by: null,
    decided_at: null,
    decision_note: "",
    items: [
      {
        item_id: CHALK_ID,
        item_name: "Chalk",
        unit: "box",
        quantity: "10.00",
        issued_quantity: "0.00",
      },
      {
        item_id: MARKER_ID,
        item_name: "Marker",
        unit: "piece",
        quantity: "4.50",
        issued_quantity: "0.00",
      },
    ],
    created_at: "2026-12-20T09:00:00Z",
    updated_at: REQUEST_VERSION,
    ...overrides,
  };
}

/** The same request with all the chalk and part of the markers handed over. */
export function partlyIssuedRequest(
  overrides: Partial<StockRequestRecord> = {},
): StockRequestRecord {
  const [chalk, marker] = requestRecord().items;
  if (!chalk || !marker) throw new Error("the fixture has two lines");
  return requestRecord({
    status: "partially_issued",
    items: [
      { ...chalk, issued_quantity: "10.00" },
      { ...marker, issued_quantity: "1.25" },
    ],
    ...overrides,
  });
}
