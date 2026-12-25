import { waitFor } from "@testing-library/react";

import { Services, type SchoolSettingsRecord } from "@/services";
import { buildUser, renderHookWithClient } from "@/test-utils";

import { useSchoolToday } from "../use-school-today";

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    schoolSettings: { fetchSchoolSettings: jest.fn() },
  },
}));

const fetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);
const fetchSchoolSettings = jest.mocked(Services.schoolSettings.fetchSchoolSettings);

describe("useSchoolToday", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-12-31T20:30:00Z"), advanceTimers: true });
    fetchSchoolSettings.mockReset().mockResolvedValue({
      timezone: "Asia/Karachi",
    } as SchoolSettingsRecord);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("is the school's date, a day ahead of UTC's here", async () => {
    fetchCurrentUser.mockResolvedValue(buildUser(["school.settings.view"]));
    const { result } = renderHookWithClient(() => useSchoolToday());

    expect(result.current).toBeUndefined();
    await waitFor(() => {
      expect(result.current).toBe("2027-01-01");
    });
  });

  it("stays unknown, and asks for nothing, without the settings key", async () => {
    fetchCurrentUser.mockResolvedValue(buildUser([]));
    const { result, queryClient } = renderHookWithClient(() => useSchoolToday());
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
    });

    expect(result.current).toBeUndefined();
    expect(fetchSchoolSettings).not.toHaveBeenCalled();
  });
});
