import { screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { addIsoDays } from "@/services/shared/transport";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import {
  assignmentRecord,
  routeRecord,
  routeStop,
  SESSION_ID,
  transportSettings,
} from "@/test-fixtures/transport";

/** What the rider tests share; each file keeps its own `jest.mock` calls (hoisting). */

export const CLOSED_SESSION_ID = "12121212-0000-4000-8000-000000000002";
export const OTHER_ROUTE_ID = "eeeeeeee-0000-4000-8000-000000000002";

export const MANAGER_KEYS = [
  "transport.assignment.view",
  "transport.assignment.assign",
  "transport.route.view",
  "transport.settings.view",
  "students.student.view",
] as const;
/** A school admin: decides requests, with no route key. */
export const APPROVER_KEYS = [
  "transport.assignment.view",
  "transport.assignment.approve",
  "transport.settings.view",
] as const;

/** Ahead of whatever day the tests run on. */
export const SESSION_END = addIsoDays(todayIsoDate(), 90);

/** One rider, two routes ("Johar Town" is full, and its stops have no fee), their stops and the
 * current session. */
export function stubRides({ requireApproval = false } = {}) {
  mocked(Services.transportAssignments.fetchAssignmentPage).mockImplementation((query) =>
    Promise.resolve(numberedPage(query.status === "pending" ? [] : [assignmentRecord()])),
  );
  mocked(Services.transportRoutes.fetchActiveRoutes).mockResolvedValue([
    routeRecord(),
    routeRecord({
      id: OTHER_ROUTE_ID,
      name: "Johar Town",
      rider_count: 40,
      default_fee_amount: null,
    }),
  ]);
  mocked(Services.routeStops.fetchRouteStops).mockImplementation((routeId) =>
    Promise.resolve(
      routeId === OTHER_ROUTE_ID
        ? [routeStop(3, "Doctors Hospital", { route_id: OTHER_ROUTE_ID })]
        : [routeStop(1, "Main Market", { fee_amount: "4200.00" }), routeStop(2, "Liberty")],
    ),
  );
  mocked(Services.schoolOrganization.fetchAcademicSessions).mockResolvedValue([
    {
      id: SESSION_ID,
      name: "2026-27",
      status: "active",
      is_current: true,
      end_date: SESSION_END,
    },
    {
      id: CLOSED_SESSION_ID,
      name: "2025-26",
      status: "closed",
      is_current: false,
      end_date: "2026-03-31",
    },
  ]);
  mocked(Services.transportSettings.fetchTransportSettings).mockResolvedValue(
    transportSettings({ require_approval: requireApproval }),
  );
}

/** Runs `act`, then waits for the riders to be read again because of it. */
export async function expectRidersReread(act: () => Promise<unknown>) {
  const { calls } = mocked(Services.transportAssignments.fetchAssignmentPage).mock;
  const before = calls.length;
  await act();
  await waitFor(() => {
    expect(calls.length).toBeGreaterThan(before);
  });
}

/** Picks `option` in a dialog's select; the options render outside the dialog. */
export async function pickIn(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  label: string,
  option: string,
) {
  await user.click(within(dialog).getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
}

/** A reply held back until `finish`, so both clicks of a double click land while it is pending. */
export function heldReply<T>(reply: T) {
  let finish: () => void = () => undefined;
  const pending = new Promise<T>((resolve) => {
    finish = () => {
      resolve(reply);
    };
  });
  return {
    pending,
    finish: () => {
      finish();
    },
  };
}
