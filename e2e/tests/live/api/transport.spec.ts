import type { ApiClient, ApiSchemas } from "@schoolhub/api-client";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import { createLiveSession } from "@/lib/live-api";
import { refusal } from "@/lib/live-fees";
import { enrolledStudentScope, SETUP_MARGIN_MS } from "@/lib/live-fees-scope";
import { linkSeededGuardian } from "@/lib/live-guardian";
import { awaitJobResult, LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";
import { baselineSession } from "@/lib/live-sessions";
import { assignRide, type LiveRide, type LiveRoute, seededRoute } from "@/lib/live-transport";
import {
  E2E_DRIVER_EMAIL,
  E2E_GUARDIAN_EMAIL,
  E2E_TRANSPORT_OTHER_VEHICLE,
  E2E_TRANSPORT_ROUTE,
  E2E_TRANSPORT_SECOND_ROUTE,
  E2E_TRANSPORT_STOP,
  E2E_TRANSPORT_VEHICLE,
} from "@/lib/seed-constants";

/**
 * Live API lane — no browser. See campuses.spec.ts's header for the shared rationale.
 *
 * What only a real stack shows about transport: that RLS answers 404 for another school's fleet
 * and riders, that a real driver login reaches the one route it drives, that a guardian reads
 * their own child's ride and never the manifest (which carries other children's phone numbers),
 * and that a finished export is out of reach of the generic `/files` routes.
 *
 * The fleet is `seed_e2e_transport`'s. Riders are run-unique, in a far-future session of their
 * own. The driver's rider is in the baseline session instead: a driver reads today's manifest only.
 *
 * Endpoints covered: `GET /vehicles`, `GET /routes`, `GET /routes/{id}/manifest`,
 * `POST /students/{id}:assign-transport`, `GET /student-transport-assignments`,
 * `POST /vehicle-maintenance`, `POST /transport-reports/{kind}:export`,
 * `POST /transport-reports/exports/{job_id}:download`, `GET /files/{id}`,
 * `POST /files/{id}:download`.
 *
 * Logins: the driver and the leave guardian, each once per worker (`sessionFor`); the owner and
 * the other tenant's owner are the shared fixtures.
 */

type Vehicle = ApiSchemas["Vehicle"];
type Manifest = ApiSchemas["Manifest"];

const logins = new Map<string, Promise<ApiClient>>();

/** One login per identity per worker (e2e/AGENTS.md, the auth throttle). A failed one is
 * forgotten, so it does not fail every later test with the same rejection. */
function sessionFor(identifier: string): Promise<ApiClient> {
  let login = logins.get(identifier);
  if (!login) {
    login = createLiveSession({ identifier, password: env.LIVE_ADMIN_PASSWORD }).catch(
      (error: unknown) => {
        logins.delete(identifier);
        throw error;
      },
    );
    logins.set(identifier, login);
  }
  return login;
}

/** Today's riders, unless a day is given. */
function manifestOf(client: ApiClient, route: LiveRoute, date?: string) {
  return client.get<Manifest>(`/routes/${route.id}/manifest`, {
    query: { shift: "morning", ...(date && { date }) },
  });
}

async function registrationNumbers(client: ApiClient): Promise<string[]> {
  const listed = await client.get<Vehicle[]>("/vehicles", { query: { page_size: 100 } });
  return listed.data.map((vehicle) => vehicle.registration_no);
}

test.describe("transport (live API)", () => {
  test("another school's fleet, riders and manifests are 404", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    test.setTimeout(SETUP_MARGIN_MS);
    const route = await seededRoute(liveApiClient, E2E_TRANSPORT_ROUTE);
    const scope = await enrolledStudentScope(liveApiClient);
    const ride = await assignRide(liveApiClient, scope, route);
    const job = await liveApiClient.post<ApiSchemas["VehicleMaintenance"]>("/vehicle-maintenance", {
      vehicle_id: route.vehicle_id,
      maintenance_type: "service",
      scheduled_on: scope.sessionStart,
    });

    const paths = [
      `/vehicles/${String(route.vehicle_id)}`,
      `/routes/${route.id}`,
      `/student-transport-assignments/${ride.id}`,
      `/vehicle-maintenance/${job.data.id}`,
      `/routes/${route.id}/manifest?shift=morning`,
    ];
    for (const path of paths) {
      await test.step(path, async () => {
        // Readable at home, so the 404 is about the school and not the address.
        expect((await liveApiClient.get(path)).status).toBe(200);
        expect((await refusal(liveOtherTenantApiClient.get(path))).status).toBe(404);
      });
    }

    // Each list holds its own school's fleet and nothing of the other's.
    const ours = await registrationNumbers(liveApiClient);
    expect(ours).toContain(E2E_TRANSPORT_VEHICLE);
    expect(ours).not.toContain(E2E_TRANSPORT_OTHER_VEHICLE);
    const theirs = await registrationNumbers(liveOtherTenantApiClient);
    expect(theirs).toContain(E2E_TRANSPORT_OTHER_VEHICLE);
    expect(theirs).not.toContain(E2E_TRANSPORT_VEHICLE);
  });

  test("a driver sees the one route they drive and today's riders, and no other manifest", async ({
    liveApiClient,
  }) => {
    test.setTimeout(SETUP_MARGIN_MS);
    const route = await seededRoute(liveApiClient, E2E_TRANSPORT_ROUTE);
    const second = await seededRoute(liveApiClient, E2E_TRANSPORT_SECOND_ROUTE);
    const scope = await enrolledStudentScope(liveApiClient, await baselineSession(liveApiClient));
    await assignRide(liveApiClient, scope, route);
    const driver = await sessionFor(E2E_DRIVER_EMAIL);

    const routes = await driver.get<LiveRoute[]>("/routes");
    expect(routes.data.map((row) => row.name)).toEqual([E2E_TRANSPORT_ROUTE]);

    const manifest = await manifestOf(driver, route);
    // Other specs put riders on this route today too.
    expect(manifest.data.riders).toContainEqual(
      expect.objectContaining({ student_name: scope.studentName, stop_name: E2E_TRANSPORT_STOP }),
    );

    // The office reads another day of the route; its driver does not.
    expect((await manifestOf(liveApiClient, route, scope.sessionStart)).status).toBe(200);
    expect((await refusal(manifestOf(driver, route, scope.sessionStart))).status).toBe(400);

    expect((await manifestOf(liveApiClient, second)).status).toBe(200);
    expect((await refusal(manifestOf(driver, second))).status).toBe(404);
  });

  test("a guardian reads their own child's ride, not another child's or the manifest", async ({
    liveApiClient,
  }) => {
    test.setTimeout(SETUP_MARGIN_MS);
    const route = await seededRoute(liveApiClient, E2E_TRANSPORT_ROUTE);
    const own = await enrolledStudentScope(liveApiClient);
    const stranger = await enrolledStudentScope(liveApiClient);
    const ownRide = await assignRide(liveApiClient, own, route);
    const strangerRide = await assignRide(liveApiClient, stranger, route);
    await linkSeededGuardian(liveApiClient, own.studentId);
    const guardian = await sessionFor(E2E_GUARDIAN_EMAIL);

    // Filtered by student: other specs link more children to this guardian.
    const ridesOf = async (studentId: string) =>
      (
        await guardian.get<LiveRide[]>("/student-transport-assignments", {
          query: { student_id: studentId },
        })
      ).data.map((ride) => ride.id);
    expect(await ridesOf(own.studentId)).toEqual([ownRide.id]);
    expect(await ridesOf(stranger.studentId)).toEqual([]);
    const refusedRide = await refusal(
      guardian.get(`/student-transport-assignments/${strangerRide.id}`),
    );
    expect(refusedRide.status).toBe(404);

    // The guardian holds no route key, so this is a missing permission and not a hidden record.
    const refusedManifest = await refusal(manifestOf(guardian, route, own.sessionStart));
    expect(refusedManifest.status).toBe(403);
  });

  test("an export downloads from the report's own route and never through /files", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    test.setTimeout(LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
    const queued = await liveApiClient.post<{ job_id: string }>(
      "/transport-reports/fleet-register:export",
      { format: "csv" },
    );
    expect(queued.status).toBe(202);
    const jobId = queued.data.job_id;
    const { result_file_id: fileId } = await awaitJobResult<{ result_file_id: string }>(
      liveApiClient,
      jobId,
    );

    const link = await liveApiClient.post<{ download_url: string }>(
      `/transport-reports/exports/${jobId}:download`,
    );
    const served = await fetch(link.data.download_url);
    expect(served.ok).toBe(true);
    const csv = await served.text();
    expect(csv).toContain(E2E_TRANSPORT_VEHICLE);
    expect(csv).not.toContain(E2E_TRANSPORT_OTHER_VEHICLE);

    // The owner holds every key, `platform.file.view` among them.
    expect((await refusal(liveApiClient.get(`/files/${fileId}`))).status).toBe(404);
    expect((await refusal(liveApiClient.post(`/files/${fileId}:download`))).status).toBe(404);
    // Proves only that an export is its requester's; it would be refused inside the school too.
    const elsewhere = await refusal(
      liveOtherTenantApiClient.post(`/transport-reports/exports/${jobId}:download`),
    );
    expect(elsewhere.status).toBe(404);
  });
});
