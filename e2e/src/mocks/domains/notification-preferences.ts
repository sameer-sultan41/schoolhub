import { fail, ok } from "../envelope";
import type { MockModule } from "../router";
import type { PreferenceRow } from "./portal-store";

/** `assert_preference_may_be_saved`'s refusal, word for word. */
const EMERGENCY_LOCKED = "The emergency notification category cannot be disabled.";

/**
 * `/notification-preferences` (`GET`, `PATCH`): the caller's own matrix, the same for a guardian
 * on `/portal/settings` and staff on My notifications. A save that turns emergency off is
 * refused whole, as `preferences/services/save.py` does; the answer is the whole matrix.
 */
export function notificationPreferencesModule(rows: PreferenceRow[]): MockModule {
  return (api) => {
    api.get("/notification-preferences", () => ok(rows));

    api.patch("/notification-preferences", (request) => {
      const body = request.json() as
        { event_category: string; channel: string; is_enabled: boolean }[] | null;
      if ((body ?? []).some((c) => c.event_category === "emergency" && !c.is_enabled)) {
        return fail(422, EMERGENCY_LOCKED, { code: "domain_rule_violation" });
      }
      for (const change of body ?? []) {
        const row = rows.find(
          (candidate) =>
            candidate.event_category === change.event_category &&
            candidate.channel === change.channel,
        );
        if (row) row.is_enabled = change.is_enabled;
      }
      return ok(rows);
    });
  };
}
