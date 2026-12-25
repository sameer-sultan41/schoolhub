import { fail, type MockResponse } from "./envelope";

/** A record's version (ADR-0051): an action names the one its user saw, and every write changes it. */
interface Versioned {
  updated_at: string;
}

export function isStale(record: Versioned, body: Partial<Versioned>): boolean {
  return body.updated_at !== record.updated_at;
}

/** The API's own 409 (`apps/api/apps/inventory_assets/versions.py`). */
export function staleVersion(): MockResponse {
  const issue = "This record changed since you opened it. Reload it and check again.";
  return fail(409, issue, { details: [{ field: "non_field", issue }] });
}

/** A later version than `version`. */
export function nextVersion(version: string): string {
  return new Date(Date.parse(version) + 1000).toISOString();
}
