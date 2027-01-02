import { Services, type SchoolSettingsRecord } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";

/** The date at the school in `atTwoInTheMorningInKarachi`; UTC and Jest's New York are a day behind. */
export const SCHOOL_TODAY = "2026-12-21";

/**
 * Stops the clock at 02:00 on `SCHOOL_TODAY` in a Karachi school. The viewer needs
 * `school.settings.view` to read the zone; restore with `jest.useRealTimers()` in `afterEach`.
 */
export function atTwoInTheMorningInKarachi() {
  jest.useFakeTimers({ advanceTimers: true, now: new Date("2026-12-20T21:00:00Z") });
  mocked(Services.schoolSettings.fetchSchoolSettings).mockResolvedValue({
    timezone: "Asia/Karachi",
  } as SchoolSettingsRecord);
}
