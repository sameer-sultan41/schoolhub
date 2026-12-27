import type { AuthenticatedUser } from "@schoolhub/types";
import { act, waitFor } from "@testing-library/react";

import { Services } from "@/services";
import { buildUser, renderHookWithClient } from "@/test-utils";

import { useDashboardOverview } from "../use-dashboard-overview";

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    dashboard: { fetchDashboardOverview: jest.fn() },
  },
}));

const mockUser = jest.mocked(Services.auth.fetchCurrentUser);
const mockOverview = jest.mocked(Services.dashboard.fetchDashboardOverview);

const COUNTS = { students: 1280, staff: 97, classes: 12, sections: 34, subjects: 8, campuses: 3 };

describe("useDashboardOverview", () => {
  beforeEach(() => {
    mockUser.mockReset();
    mockOverview.mockReset().mockResolvedValue(COUNTS);
  });

  it("waits for the viewer, then asks once with their student access", async () => {
    let signIn: (user: AuthenticatedUser) => void = () => undefined;
    mockUser.mockReturnValue(
      new Promise((resolve) => {
        signIn = resolve;
      }),
    );
    const { result } = renderHookWithClient(() => useDashboardOverview());
    expect(mockOverview).not.toHaveBeenCalled();

    act(() => {
      signIn(buildUser(["students.student.view"]));
    });

    await waitFor(() => {
      expect(result.current.overview.data).toEqual(COUNTS);
    });
    expect(result.current.canViewStudents).toBe(true);
    expect(mockOverview.mock.calls).toEqual([[{ includeStudents: true }]]);
  });

  it("does not ask for students for a viewer without the key", async () => {
    mockUser.mockResolvedValue(buildUser([]));
    const { result } = renderHookWithClient(() => useDashboardOverview());

    await waitFor(() => {
      expect(result.current.overview.isSuccess).toBe(true);
    });
    expect(result.current.canViewStudents).toBe(false);
    expect(mockOverview.mock.calls).toEqual([[{ includeStudents: false }]]);
  });

  it("still loads the other counts when the viewer cannot be read", async () => {
    mockUser.mockRejectedValue(new Error("unreachable"));
    const { result } = renderHookWithClient(() => useDashboardOverview());

    await waitFor(() => {
      expect(result.current.overview.isSuccess).toBe(true);
    });
    expect(result.current.canViewStudents).toBe(false);
    expect(mockOverview.mock.calls).toEqual([[{ includeStudents: false }]]);
  });
});
