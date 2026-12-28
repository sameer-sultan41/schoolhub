import type { ApiSchemas } from "@schoolhub/api-client";

import { fail, ok, pagedList } from "../envelope";
import type { MockModule } from "../router";
import type { Guardian } from "./guardians";

export type GuardianInvitation = ApiSchemas["GuardianInvitation"];
type InvitationState = GuardianInvitation["state"];
type InvitationProblem = NonNullable<GuardianInvitation["problem"]>;

export const PORTAL_INVITATIONS_JOB_ID = "job-portal-invitations";

const PAGE_SIZE = 25;

export function buildGuardianInvitation(
  overrides: Partial<GuardianInvitation> & Pick<GuardianInvitation, "id">,
): GuardianInvitation {
  return {
    version: "1",
    first_name: "Ayesha",
    last_name: "Raza",
    email: "ayesha.raza@example.test",
    phone: "0300-0000001",
    children: [],
    has_other_children: false,
    portal_status: "none",
    state: "ready",
    problem: null,
    ...overrides,
  };
}

export interface GuardianInvitationsOptions {
  rows: GuardianInvitation[];
  /** The same guardians as `guardiansModule` serves: an email saved there makes a row ready. */
  guardians?: Guardian[];
  /** Guardians the job leaves out, so they stay as they are. */
  skipped?: string[];
  onSend?: (body: unknown, idempotencyKey: string | undefined) => void;
}

/**
 * `/guardian-invitations` (ADR-0073): the review list, its counts, a selection of everything the
 * filters match, and the send, which marks its rows invited, less `skipped`, and names a job for `jobsModule`.
 */
export function guardianInvitationsModule(options: GuardianInvitationsOptions): MockModule {
  return (api) => {
    const rows = options.rows.map((row) => ({ ...row }));

    const refresh = () => {
      for (const row of rows) {
        const saved = options.guardians?.find((guardian) => guardian.id === row.id);
        if (!saved?.email || row.problem !== "no_email") continue;
        Object.assign(row, { email: saved.email, problem: null, state: "ready", version: "2" });
      }
    };
    const matching = (params: URLSearchParams) =>
      rows.filter(
        (row) =>
          (!params.get("state") || row.state === params.get("state")) &&
          (!params.get("problem") || row.problem === params.get("problem")) &&
          `${row.first_name} ${row.last_name}`
            .toLowerCase()
            .includes(params.get("search")?.toLowerCase() ?? ""),
      );

    api.get("/guardian-invitations", (request) => {
      refresh();
      const found = matching(request.searchParams);
      const page = Number(request.searchParams.get("page") ?? 1);
      const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
      if (page > pages) return fail(404, "Not found.");
      return pagedList(found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), {
        page,
        page_size: PAGE_SIZE,
        total_count: found.length,
        total_pages: pages,
      });
    });

    api.get("/guardian-invitations/summary", (request) => {
      refresh();
      const params = new URLSearchParams({ search: request.searchParams.get("search") ?? "" });
      const counted = matching(params);
      const inState = (state: InvitationState) =>
        counted.filter((row) => row.state === state).length;
      const having = (problem: InvitationProblem) =>
        counted.filter((row) => row.problem === problem).length;
      const summary: ApiSchemas["InvitationSummary"] = {
        states: {
          ready: inState("ready"),
          resend: inState("resend"),
          problem: inState("problem"),
          invited: inState("invited"),
          active: inState("active"),
          inactive: inState("inactive"),
        },
        problems: {
          no_email: having("no_email"),
          not_eligible: having("not_eligible"),
          email_in_use: having("email_in_use"),
          email_shared: having("email_shared"),
        },
      };
      return ok(summary);
    });

    api.get("/guardian-invitations/selection", (request) => {
      const items = matching(request.searchParams)
        .filter((row) => row.state === "ready" || row.state === "resend")
        .map(({ id, version, has_other_children }) => ({ id, version, has_other_children }));
      return ok({ items, total: items.length });
    });

    // The router reads the colon action as a parameter, colon included.
    api.post("/guardian-invitations:action", (request) => {
      if (request.params["action"] !== ":bulk-send") return fail(404, "Not found.");
      const body = request.json() as { guardians: { id: string; version: string }[] };
      options.onSend?.(body, request.headers["idempotency-key"]);
      for (const { id } of body.guardians) {
        const row = rows.find((candidate) => candidate.id === id);
        if (row && !options.skipped?.includes(id))
          Object.assign(row, { state: "invited", portal_status: "invited" });
      }
      return ok({ job_id: PORTAL_INVITATIONS_JOB_ID, status: "queued" }, { status: 202 });
    });
  };
}
