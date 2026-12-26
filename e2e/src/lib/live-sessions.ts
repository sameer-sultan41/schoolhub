import type { ApiClient } from "@schoolhub/api-client";
import { E2E_BASELINE_SESSION_NAME } from "@/lib/seed-constants";

/** The seeded session (`seed_e2e_data`), with the fields the live helpers use. */
export interface BaselineSession {
  id: string;
  name: string;
  start_date: string;
}

/**
 * The seeded baseline session, whose dates contain today (the seed starts it 30 days back). Found
 * by name, not `is_current`: `academic-sessions.spec.ts` briefly makes a session of its own current.
 */
export async function baselineSession(client: ApiClient): Promise<BaselineSession> {
  const listed = await client.get<BaselineSession[]>("/academic-sessions", {
    query: { search: E2E_BASELINE_SESSION_NAME },
  });
  const found = listed.data.find((row) => row.name === E2E_BASELINE_SESSION_NAME);
  if (!found) {
    throw new Error("the seeded baseline session is missing — run manage.py seed_e2e_data");
  }
  return found;
}
