import { screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../../../../messages/en.json";
import ur from "../../../../../../messages/ur.json";
import { renderWithProviders } from "@/test-utils";
import { Services } from "@/services";
import { effectiveSlotRecord } from "@/services/modules/timetable-slots/__tests__/timetable-slots-fixtures";
import { TeamMeeting } from "../team-meeting";
import { fieldRefusal, SERVER_ERROR_TEXT, serverError } from "./dashboard-test-support";

jest.mock("@/services", () => ({
  Services: { timetableSlots: { fetchMyTimetable: jest.fn() } },
}));

const mockFetchMyTimetable = Services.timetableSlots.fetchMyTimetable as jest.MockedFunction<
  typeof Services.timetableSlots.fetchMyTimetable
>;

/** Wednesday 2026-09-09, 10:20 local. `day_of_week` is Monday-based, so Wednesday is 2. */
const WEDNESDAY_MID_MORNING = new Date(2026, 8, 9, 10, 20);
const WEDNESDAY = 2;

/** `_resolve_session` in `apps/api/apps/timetable/slots/viewset.py`. */
const NO_SESSION_ISSUE = "This school has no current academic session; name one explicitly.";
const noSessionRefusal = () =>
  fieldRefusal("domain_rule_violation", 422, "academic_session_id", NO_SESSION_ISSUE);

describe("TeamMeeting", () => {
  beforeEach(() => {
    mockFetchMyTimetable.mockReset();
    // Fakes only `Date` — leaving setTimeout/microtasks real, since `@testing-library`'s
    // `findBy*`/`waitFor` polling would otherwise hang forever waiting for a fake timer
    // nothing in this test ever advances.
    jest.useFakeTimers({
      doNotFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "queueMicrotask",
        "nextTick",
        "performance",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
      ],
    });
    jest.setSystemTime(WEDNESDAY_MID_MORNING);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("shows a skeleton while the timetable is in flight", () => {
    mockFetchMyTimetable.mockReturnValue(new Promise(() => undefined));
    const { container } = renderWithProviders(<TeamMeeting />);

    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });

  it("shows the soonest slot today that hasn't ended yet", async () => {
    mockFetchMyTimetable.mockResolvedValue([
      effectiveSlotRecord({
        id: "slot-past",
        day_of_week: WEDNESDAY,
        start_time: "08:00:00",
        end_time: "08:45:00",
        section_name: "Grade 4-A",
        subject_name: "Science",
        staff_name: null,
        room_name: null,
      }),
      effectiveSlotRecord({
        id: "slot-next",
        day_of_week: WEDNESDAY,
        start_time: "11:00:00",
        end_time: "11:45:00",
        section_name: "Grade 5-A",
        subject_name: "Mathematics",
        staff_name: "Ayesha Khan",
        room_name: "Room 12",
      }),
      effectiveSlotRecord({
        id: "slot-tomorrow",
        day_of_week: WEDNESDAY + 1,
        start_time: "09:00:00",
        end_time: "09:45:00",
        section_name: "Grade 6-A",
        subject_name: "History",
        staff_name: null,
        room_name: null,
      }),
    ]);

    renderWithProviders(<TeamMeeting />);

    expect(await screen.findByText("Mathematics")).toBeInTheDocument();
    expect(screen.getByText("11:00 - 11:45")).toBeInTheDocument();
    expect(screen.getByText("Room 12")).toBeInTheDocument();
    expect(screen.getByText("Grade 5-A · Ayesha Khan")).toBeInTheDocument();
    // The already-ended slot and tomorrow's slot are both real rows this panel must
    // filter out, not just an empty fixture that happens to pass.
    expect(screen.queryByText("Science")).not.toBeInTheDocument();
    expect(screen.queryByText("History")).not.toBeInTheDocument();
  });

  it("says there's nothing left today when every slot has already ended", async () => {
    mockFetchMyTimetable.mockResolvedValue([
      effectiveSlotRecord({
        id: "slot-past",
        day_of_week: WEDNESDAY,
        start_time: "08:00:00",
        end_time: "08:45:00",
        section_name: "Grade 4-A",
        subject_name: "Science",
        staff_name: null,
        room_name: null,
      }),
    ]);

    renderWithProviders(<TeamMeeting />);

    expect(await screen.findByText("No more classes today")).toBeInTheDocument();
  });

  it("says there's nothing left today for an admin account with no personal timetable", async () => {
    mockFetchMyTimetable.mockResolvedValue([]);

    renderWithProviders(<TeamMeeting />);

    expect(await screen.findByText("No more classes today")).toBeInTheDocument();
  });

  it("shows the API's error rather than an empty state when the timetable fetch fails", async () => {
    mockFetchMyTimetable.mockRejectedValue(serverError());

    renderWithProviders(<TeamMeeting />);

    expect(await screen.findByText(SERVER_ERROR_TEXT)).toBeInTheDocument();
    expect(screen.queryByText("No more classes today")).not.toBeInTheDocument();
  });

  it.each([
    { locale: "en", messages: en },
    { locale: "ur", messages: ur },
  ])("says in $locale that the school has no current session", async ({ locale, messages }) => {
    mockFetchMyTimetable.mockRejectedValue(noSessionRefusal());

    renderWithProviders(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <TeamMeeting />
      </NextIntlClientProvider>,
    );

    expect(
      await screen.findByText(messages.dashboard.teacherLoad.noSessionTitle),
    ).toBeInTheDocument();
    expect(screen.queryByText(NO_SESSION_ISSUE)).not.toBeInTheDocument();
  });

  it("keeps the reason of a refusal about anything else", async () => {
    const issue = "This date is outside the session.";
    mockFetchMyTimetable.mockRejectedValue(
      fieldRefusal("domain_rule_violation", 422, "date", issue),
    );

    renderWithProviders(<TeamMeeting />);

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(screen.queryByText(en.dashboard.teacherLoad.noSessionTitle)).not.toBeInTheDocument();
  });
});
