import { interviewRecord } from "@/services/modules/admissions/applications/__tests__/applications-fixtures";

import {
  buildRecordResultInput,
  buildRescheduleInput,
  buildScheduleInput,
  groupInterviewsByDay,
  parseInterviewActions,
  toInterviewQueryParams,
} from "../interviews-helper";

describe("interview helpers", () => {
  it("keeps the actions the client knows and drops the rest", () => {
    expect(parseInterviewActions(["record_result", "cancel", "unheard_of"])).toEqual([
      "recordResult",
      "cancel",
    ]);
    expect(parseInterviewActions([])).toEqual([]);
  });

  it("groups by local day in time order", () => {
    const early = interviewRecord({ id: "a", scheduled_at: "2027-01-20T08:00:00Z" });
    const sameDay = interviewRecord({ id: "b", scheduled_at: "2027-01-20T08:30:00Z" });
    const later = interviewRecord({ id: "c", scheduled_at: "2027-01-23T08:00:00Z" });
    const days = groupInterviewsByDay([later, sameDay, early]);
    expect(days.map((day) => day.items.map((item) => item.id))).toEqual([["a", "b"], ["c"]]);
  });

  it("maps the list filters to the API's query names", () => {
    expect(
      toInterviewQueryParams({ status: "scheduled", applicationId: "app", interviewerId: "i" }),
    ).toMatchObject({ status: "scheduled", application: "app", interviewer: "i" });
  });

  it("builds a schedule input with a numeric duration and a known mode", () => {
    const input = buildScheduleInput({
      application_id: "app",
      interviewer_id: "int",
      scheduled_at: "2027-02-01T10:00",
      duration_minutes: "45",
      mode: "weird",
      location: "Room 2",
    });
    expect(input).toMatchObject({
      application_id: "app",
      interviewer_id: "int",
      duration_minutes: 45,
      mode: "in_person",
      location: "Room 2",
    });
    expect(input.scheduled_at).toMatch(/^2027-02-01T/);
  });

  it("sends the interviewer on a reschedule only when one was picked", () => {
    const base = {
      scheduled_at: "2027-02-01T10:00",
      duration_minutes: "30",
      mode: "online",
      location: "",
    };
    expect(buildRescheduleInput({ ...base, interviewer_id: "" })).not.toHaveProperty(
      "interviewer_id",
    );
    expect(buildRescheduleInput({ ...base, interviewer_id: "int" })).toMatchObject({
      interviewer_id: "int",
      mode: "online",
    });
  });

  it("sends a score and recommendation only for a completed interview", () => {
    const base = { score: "8", recommendation: "recommend", remarks: "Good" };
    expect(buildRecordResultInput({ ...base, status: "completed" })).toEqual({
      status: "completed",
      remarks: "Good",
      score: "8",
      recommendation: "recommend",
    });
    expect(buildRecordResultInput({ ...base, status: "no_show" })).toEqual({
      status: "no_show",
      remarks: "Good",
    });
  });
});
