import type { ReactElement } from "react";
import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { ACTIVE_CAMPUS_ID, CAMPUS_ID, CLOSED_CAMPUS_ID } from "@/test-fixtures/transport";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

/** Shared setup for the transport tests; each file keeps its own `jest.mock` calls (hoisting). */

/** The server's own sentence for a campus-scoped manager's write to a shared record. */
export const SHARED_RECORD_REFUSAL =
  "Only a role covering every campus can change a record shared by all campuses.";
export const NO_PERMISSION = "You do not have permission to do that.";
export const MODULE_OFF = "This feature is not enabled for your school.";
export const NOT_FOUND = "We could not find what you were looking for.";

export const forbidden = (message = "Forbidden") =>
  new ApiError({ code: "permission_denied", message, status: 403, url: "/transport" });
export const moduleDisabled = () =>
  new ApiError({ code: "module_disabled", message: "Disabled", status: 403, url: "/transport" });
export const notFound = () =>
  new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/transport" });
export const conflict = (message: string) =>
  new ApiError({ code: "conflict", message, status: 409, url: "/transport" });
/** A domain rule's 422, naming the field it is about. */
export const refusal = (field: string, issue: string) =>
  new ApiError({
    code: "domain_rule_violation",
    message: issue,
    status: 422,
    url: "/transport",
    details: [{ field, issue }],
  });

export function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

/** The `beforeEach` of every transport test: `url`, one named campus and a user holding `keys`. */
export function stubTransport(url: string, ...keys: PermissionKey[]) {
  jest.clearAllMocks();
  // Only the services: `resetAllMocks` would also drop jest.setup's `matchMedia`.
  for (const domain of Object.values(Services as unknown as Record<string, object>)) {
    for (const fn of Object.values(domain) as jest.Mock[]) fn.mockReset();
  }
  setUrl(url);
  asUser(...keys);
  mocked(Services.dashboard.fetchCampuses).mockResolvedValue([
    { id: CAMPUS_ID, name: "Main campus" },
  ]);
}

/** Three campuses of which only "North campus" is active: "Main campus", the fixtures' own, and
 * "Closed campus" are not. */
export function stubInactiveCampuses() {
  const active = [{ id: ACTIVE_CAMPUS_ID, name: "North campus" }];
  const inactive = [
    { id: CAMPUS_ID, name: "Main campus" },
    { id: CLOSED_CAMPUS_ID, name: "Closed campus" },
  ];
  mocked(Services.dashboard.fetchCampuses).mockImplementation((params) =>
    Promise.resolve(params?.isActive ? active : [...active, ...inactive]),
  );
}

/** Renders `ui` and waits for the signed-in user, so an absent control is not just early. The
 * client is for `refetchAll`. */
export async function renderTransportWithClient(ui: ReactElement) {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      {ui}
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient };
}

/** `renderTransportWithClient` for a test that only needs the user. */
export async function renderTransport(ui: ReactElement) {
  return (await renderTransportWithClient(ui)).user;
}
