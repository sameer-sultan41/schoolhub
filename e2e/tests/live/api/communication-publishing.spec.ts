import { ApiError, type ApiClient, type ApiSchemas } from "@schoolhub/api-client";
import { buildLiveAnnouncement, buildLiveClass, buildLiveNotice } from "@/data/live-factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { createLiveSession } from "@/lib/live-api";
import { E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL, E2E_PRINCIPAL_EMAIL } from "@/lib/seed-constants";

/**
 * Live API lane — no browser. See campuses.spec.ts's header for the shared rationale.
 *
 * Two publishing rules whose truth depends on the real database:
 * - An announcement's audience names only the caller's own tenant rows (communication.md
 *   §11): another school's class id is 404, alone or beside an own one, and nothing is
 *   written. Only a second tenant's real row under RLS proves it.
 * - A notice's approver is compared with its latest submitter (L57): the owner submits,
 *   the principal returns it, a custom-role user holding both notice keys resubmits and is
 *   refused at publish, and the owner may then approve. Real role assignments and the
 *   `notices_approver_not_submitter` CHECK stand behind the answer.
 *
 * Endpoints covered: `POST/GET /announcements`, `POST /notices`, `POST /notices/{id}:submit`,
 * `:return-to-draft` and `:publish`.
 *
 * Logins: the principal and the notice author-approver, each once per worker
 * (`sessionFor`); the owner and the other tenant's owner are the shared fixtures.
 */

type Identified = { id: string };
type Announcement = ApiSchemas["Announcement"];
type Notice = ApiSchemas["Notice"];
type User = ApiSchemas["User"];

const logins = new Map<string, Promise<ApiClient>>();

/** One login per identity per worker (e2e/AGENTS.md's auth throttle). */
function sessionFor(identifier: string): Promise<ApiClient> {
  let login = logins.get(identifier);
  if (!login) {
    login = createLiveSession({ identifier, password: env.LIVE_ADMIN_PASSWORD });
    logins.set(identifier, login);
  }
  return login;
}

test.describe("announcement audiences (live API)", () => {
  test("another school's class is 404, alone or beside an own one, and nothing is saved", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    const [ownClass, foreignClass] = await Promise.all([
      liveApiClient.post("/classes", buildLiveClass()).then((r) => r.data as Identified),
      liveOtherTenantApiClient.post("/classes", buildLiveClass()).then((r) => r.data as Identified),
    ]);
    try {
      for (const classIds of [[foreignClass.id], [ownClass.id, foreignClass.id]]) {
        const draft = buildLiveAnnouncement();
        const refused = await liveApiClient
          .post("/announcements", {
            ...draft,
            audience_type: "class",
            audience_filter: { class_ids: classIds },
          })
          .catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(ApiError);
        expect((refused as ApiError).status).toBe(404);

        const listed = await liveApiClient.get<Announcement[]>("/announcements", {
          query: { search: draft.title },
        });
        expect(listed.data).toEqual([]);
      }
    } finally {
      await Promise.all([
        liveApiClient.delete(`/classes/${ownClass.id}`),
        liveOtherTenantApiClient.delete(`/classes/${foreignClass.id}`),
      ]);
    }
  });
});

test.describe("notice approval gate (live API)", () => {
  test("a resubmitter may not approve, and the original submitter then may", async ({
    liveApiClient,
  }) => {
    const principal = await sessionFor(E2E_PRINCIPAL_EMAIL);
    const resubmitter = await sessionFor(E2E_COMMS_NOTICE_AUTHOR_APPROVER_EMAIL);
    // A custom audience of one, so the publish has a recipient whatever else runs.
    const principalId = (await principal.get<User>("/auth/me")).data.id;

    const notice = (
      await liveApiClient.post<Notice>("/notices", {
        ...buildLiveNotice(),
        audience_type: "custom",
        audience_filter: { user_ids: [principalId] },
      })
    ).data;
    await liveApiClient.post(`/notices/${notice.id}:submit`, {});
    const returned = await principal.post<Notice>(`/notices/${notice.id}:return-to-draft`, {});
    expect(returned.data.status).toBe("draft");

    const resubmitted = await resubmitter.post<Notice>(`/notices/${notice.id}:submit`, {});
    expect(resubmitted.data.status).toBe("pending_approval");
    const resubmitterId = (await resubmitter.get<User>("/auth/me")).data.id;
    expect(resubmitted.data.submitted_by).toBe(resubmitterId);

    const refused = await resubmitter
      .post(`/notices/${notice.id}:publish`, {})
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(422);
    expect((refused as ApiError).details.map((detail) => detail.field)).toEqual(["approved_by"]);

    const published = await liveApiClient.post<Notice>(`/notices/${notice.id}:publish`, {});
    expect(published.data.status).toBe("published");
    expect(published.data.notice_no).toBeTruthy();
  });
});
